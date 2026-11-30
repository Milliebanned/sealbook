import { createHash } from "node:crypto";
import { combine, split } from "shamir-secret-sharing";
import { generateSealKeys, open as openEnvelope, seal, sealKeysFromSeed, toHex, type SealKeyPair } from "@qorechain/qoreseal";
import { pqSign } from "@qorechain/qoresign";
import { parseAbi, parseAbiItem, toHex as viemHex, type Hex } from "viem";
import type { Account } from "./accounts.js";
import { NET, SEAL_PURPOSE } from "./config.js";
import type { Deployment } from "./state.js";
import { publicClient, read } from "./evm.js";
import { sealBid as sealToIssuer, openBid as openWithIssuer, checkCard, type RecipientCard, type SealedBid } from "./seal.js";
import { sealToAddresses } from "@qorechain/qoreseal/network";

/** Bound into every sealed share, so a share envelope cannot be read as anything else. */
const SHARE_PURPOSE = "sealbook-share-v1";

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest();
const hex = (b: Uint8Array) => `0x${Buffer.from(b).toString("hex")}` as Hex;

/** Ties an envelope to one auction of one escrow: it cannot be replayed into another. */
export function bidAad(escrow: string, auctionId: bigint | string): Uint8Array {
  return new TextEncoder().encode(`sealbook:${escrow}:${auctionId}`);
}

export interface KeyHolder {
  name: string;
  address: string;
  evm: Hex;
  card: RecipientCard;
}

/**
 * Make a fresh auction key, split its seed 2-of-3, seal each share to a
 * holder's registered ML-KEM-1024 key, and return what goes on chain. The
 * seed only ever exists in this function's memory.
 */
export async function prepareAuctionKey(auctionId: bigint, holders: KeyHolder[]) {
  if (holders.length !== 3) throw new Error("exactly three key holders");
  for (const h of holders) await checkCard(h.address, h.card);
  const keys = generateSealKeys();
  const shares = await split(keys.seed, 3, 2);
  const sealedShares: Hex[] = [];
  for (let i = 0; i < 3; i++) {
    const env = await sealToAddresses({
      rest: NET.rest,
      chainId: NET.chainId,
      purpose: SHARE_PURPOSE,
      recipients: [{ address: holders[i].address, card: holders[i].card }],
      plaintext: shares[i],
      aad: new TextEncoder().encode(`auction:${auctionId}:share:${i}`),
    });
    sealedShares.push(hex(env));
  }
  const out = {
    mlkemPublicKey: hex(keys.mlkemPublicKey),
    x25519PublicKey: hex(keys.x25519PublicKey),
    holders: holders.map((h) => h.evm) as [Hex, Hex, Hex],
    shareHashes: shares.map((s) => hex(sha256(s))) as [Hex, Hex, Hex],
    sealedShares: sealedShares as [Hex, Hex, Hex],
  };
  keys.seed.fill(0);
  keys.mlkemSecretKey.fill(0);
  keys.x25519SecretKey.fill(0);
  return out;
}

export interface PublishedKey {
  mlkemPublicKey: Uint8Array;
  x25519PublicKey: Uint8Array;
  holders: string[];
  shareHashes: string[];
  released: Uint8Array[];
  releasedCount: number;
}

export async function publishedKey(keysContract: Hex, auctionId: bigint): Promise<PublishedKey | undefined> {
  const [pk, x, holders, hashes, released, count] = await read<[Hex, Hex, string[], string[], Hex[], number]>("SealbookKeys", keysContract, "keyOf", [auctionId]);
  if (pk === "0x") return undefined;
  const b = (h: Hex) => Uint8Array.from(Buffer.from(h.slice(2), "hex"));
  return { mlkemPublicKey: b(pk), x25519PublicKey: b(x), holders, shareHashes: hashes, released: released.map(b), releasedCount: Number(count) };
}

/**
 * Which SealbookKeys holds this auction's key. New keys always go to the
 * current contract; auctions published before it stay on the first one.
 */
export async function keysFor(d: Deployment, auctionId: bigint | string): Promise<{ address: Hex; legacy: boolean } | undefined> {
  if (!d.keys) return undefined;
  const current = { address: d.keys as Hex, legacy: false };
  if (!d.keysLegacy || (await publishedKey(current.address, BigInt(auctionId)))) return current;
  const old = { address: d.keysLegacy as Hex, legacy: true };
  return (await publishedKey(old.address, BigInt(auctionId))) ? old : current;
}

/** The first SealbookKeys took no ML-DSA-87 signature on release. */
export const LEGACY_KEYS_ABI = parseAbi(["function release(uint256 auctionId, uint8 index, bytes share)"]);

/**
 * Sign with the account's ML-DSA-87 key the exact bytes the contract will
 * check. The contract builds them itself (publishMessage / releaseMessage),
 * so the client cannot sign something different from what is verified.
 */
export function pqSignHex(acc: Account, message: Hex): Hex {
  return viemHex(pqSign(acc.pq.secretKey, Uint8Array.from(Buffer.from(message.slice(2), "hex"))));
}

/** A bidder seals to the auction key (not to any person). */
export function sealToAuctionKey(key: PublishedKey, escrow: string, bid: SealedBid): Uint8Array {
  return seal({
    chainId: NET.chainId,
    purpose: SEAL_PURPOSE,
    recipients: [{ mlkemPublicKey: key.mlkemPublicKey, x25519PublicKey: key.x25519PublicKey }],
    plaintext: new TextEncoder().encode(JSON.stringify(bid)),
    aad: bidAad(escrow, bid.auctionId),
  });
}

/** A holder finds and opens their own sealed share from the publish event. */
export async function myShare(keysContract: Hex, auctionId: bigint, holder: Account): Promise<{ index: number; share: Uint8Array }> {
  // The EVM endpoint caps a log query at 10,000 blocks: walk back from the
  // latest block in windows of that size until the publish event turns up.
  const event = parseAbiItem("event AuctionKeyPublished(uint256 indexed auctionId, address[3] holders, bytes32[3] shareHashes, bytes[3] sealedShares)");
  const STEP = 9_999n;
  let to = await publicClient.getBlockNumber();
  let logs: Awaited<ReturnType<typeof publicClient.getLogs<typeof event>>> = [];
  for (let i = 0; i < 120 && to > 0n && logs.length === 0; i++) {
    const from = to > STEP ? to - STEP : 0n;
    logs = await publicClient.getLogs({ address: keysContract, event, args: { auctionId }, fromBlock: from, toBlock: to });
    to = from - 1n;
  }
  const log = logs[0];
  if (!log?.args.holders || !log.args.sealedShares || !log.args.shareHashes) throw new Error(`no key published for auction ${auctionId}`);
  const index = log.args.holders.findIndex((h) => h.toLowerCase() === holder.unified.evm.toLowerCase());
  if (index < 0) throw new Error(`${holder.name} is not a key holder of auction ${auctionId}`);
  const env = Uint8Array.from(Buffer.from(log.args.sealedShares[index].slice(2), "hex"));
  const share = openEnvelope({
    chainId: NET.chainId,
    purpose: SHARE_PURPOSE,
    envelope: env,
    keys: holder.sealKeys(),
    aad: new TextEncoder().encode(`auction:${auctionId}:share:${index}`),
  });
  if (hex(sha256(share)) !== log.args.shareHashes[index]) throw new Error("the share does not match its on-chain commitment");
  return { index, share };
}

/**
 * Rebuild the auction key from the released shares, and prove it is the
 * published one before using it.
 */
export async function recoverAuctionKey(key: PublishedKey): Promise<SealKeyPair> {
  const out = key.released.filter((s) => s.length > 0);
  if (out.length < 2) throw new Error(`only ${out.length} share(s) released; two are needed`);
  const seed = await combine(out.slice(0, 2));
  const keys = sealKeysFromSeed(seed);
  if (toHex(keys.mlkemPublicKey) !== toHex(key.mlkemPublicKey) || toHex(keys.x25519PublicKey) !== toHex(key.x25519PublicKey)) {
    throw new Error("the released shares do not rebuild the published key");
  }
  return keys;
}

/** Open a bid envelope with the rebuilt auction key. */
export function openWithAuctionKey(keys: SealKeyPair, escrow: string, auctionId: string, envelope: Uint8Array): SealedBid | undefined {
  try {
    const pt = openEnvelope({ chainId: NET.chainId, purpose: SEAL_PURPOSE, envelope, keys, aad: bidAad(escrow, auctionId) });
    const bid = JSON.parse(new TextDecoder().decode(pt)) as SealedBid;
    return bid.v === 1 ? bid : undefined;
  } catch {
    return undefined;
  }
}

export { sealToIssuer, openWithIssuer };
