import {
  open as openEnvelope,
  signRecipientCard,
  toHex,
  verifyRecipientCard,
} from "@qorechain/qoreseal";
import { fetchKemKey, sealToAddresses } from "@qorechain/qoreseal/network";
import { fetchPqKeyStatus } from "@qorechain/qoresign/network";
import type { Account } from "./accounts.js";
import { NET, SEAL_PURPOSE } from "./config.js";
import type { Opening } from "./commitment.js";

/** What a sealed bid carries. Only the issuer can read it, until close. */
export interface SealedBid {
  v: 1;
  auctionId: string;
  bidder: string;
  price: string;
  qty: string;
  salt: string;
}

export type RecipientCard = ReturnType<typeof signRecipientCard>;

export async function kemStatus(address: string) {
  return fetchKemKey({ rest: NET.rest, address });
}

/** ML-KEM-1024 in the on-chain key registry. */
const ML_KEM_1024 = 2;

/** The message that puts the issuer's ML-KEM-1024 key on chain (signed hybrid). */
export function registerKemMessage(acc: Account) {
  return {
    typeUrl: "/qorechain.pqc.v1.MsgRegisterKEMKey",
    value: { sender: acc.unified.cosmos, algorithmId: ML_KEM_1024, publicKey: acc.sealKeys().mlkemPublicKey },
  };
}

export function isMyKemKey(acc: Account, onChain: Uint8Array): boolean {
  return toHex(onChain) === toHex(acc.sealKeys().mlkemPublicKey);
}

/**
 * The issuer's recipient card: binds the account's encryption keys to the
 * account with both of its signatures. Bidders check it before sealing.
 */
export function makeCard(acc: Account): RecipientCard {
  return signRecipientCard({
    chainId: NET.chainId,
    address: acc.unified.cosmos,
    keys: acc.sealKeys(),
    classicalKey: acc.classical,
    pqKey: acc.pq,
  });
}

/** Throws unless the card matches the keys registered on chain. */
export async function checkCard(address: string, card: RecipientCard): Promise<void> {
  const kem = await fetchKemKey({ rest: NET.rest, address });
  if (!kem.registered || !kem.publicKey) throw new Error(`${address} has no ML-KEM-1024 key on chain`);
  const pq = await fetchPqKeyStatus({ rest: NET.rest, address });
  if (!pq.publicKey) throw new Error(`${address} has no ML-DSA-87 key on chain`);
  verifyRecipientCard({ card, chainId: NET.chainId, address, mlkemPublicKey: kem.publicKey, pqPublicKey: pq.publicKey });
}

/** Seal a bid to the issuer: reads the issuer's key from chain, checks the card. */
export async function sealBid(issuer: string, card: RecipientCard, bid: SealedBid): Promise<Uint8Array> {
  return sealToAddresses({
    rest: NET.rest,
    chainId: NET.chainId,
    purpose: SEAL_PURPOSE,
    recipients: [{ address: issuer, card }],
    plaintext: new TextEncoder().encode(JSON.stringify(bid)),
  });
}

/** The issuer opens an envelope. Returns undefined when it cannot be read. */
export function openBid(acc: Account, envelope: Uint8Array): SealedBid | undefined {
  for (let i = acc.kemIndex; i >= 0; i--) {
    try {
      const pt = openEnvelope({ chainId: NET.chainId, purpose: SEAL_PURPOSE, envelope, keys: acc.sealKeys(i) });
      const bid = JSON.parse(new TextDecoder().decode(pt)) as SealedBid;
      if (bid.v !== 1) return undefined;
      return bid;
    } catch {
      /* try an older key */
    }
  }
  return undefined;
}

export function toOpening(bid: SealedBid): Opening {
  return { price: BigInt(bid.price), qty: BigInt(bid.qty), salt: bid.salt };
}
