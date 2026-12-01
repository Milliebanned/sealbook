/**
 * The relay behind "try it without a wallet". It holds two test-only
 * accounts and nothing else:
 *
 *   desk   a demo issuer with a stock of demo bonds: opens short auctions
 *   guest  a demo bidder: submits bids a visitor sealed in their browser
 *
 * The relay never sees a bid. The browser seals {price, qty, salt} to the
 * auction key, time-locks it to the drand round after close, and computes
 * the commitment; the relay only checks the shape and broadcasts. Limits
 * keep abuse to burning test tokens.
 */
import { decodeEventLog, type Hex } from "viem";
import { loadAccount, type Account } from "./accounts.js";
import { BRIDGE, NET } from "./config.js";
import { openWindow, publicClient, read, write, artifact } from "./evm.js";
import { pqSignHex, prepareAuctionKey, type KeyHolder } from "./keys.js";
import { balance, sendNative, wasmExecute } from "./native.js";
import { isTimelocked } from "./timelock.js";
import { loadDeployment, need } from "./state.js";

export const LIMITS = {
  supply: [5, 50],
  minPriceUqor: [10_000, 1_000_000],
  closeInMinutes: [3, 30],
  settleWindowMinutes: 60,
  openDeskAuctions: 3,
  lockUqor: 5_000_000,
  envelopeBytes: 8 * 1024,
} as const;

export class RelayError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const inRange = (v: number, [lo, hi]: readonly [number, number]) => Number.isFinite(v) && v >= lo && v <= hi;

/** Broadcasts from one account can race each other; retry a stale sequence. */
async function withSequenceRetry<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (i >= 3 || !/sequence|nonce/i.test(m)) throw e;
      await new Promise((r) => setTimeout(r, 1500 + i * 1500));
    }
  }
}

export async function relayInfo() {
  const [desk, guest] = await Promise.all([loadAccount("desk"), loadAccount("guest")]);
  const d = loadDeployment();
  // Balances are for display only: a slow chain read must not make the relay look down.
  const soft = <T>(p: Promise<T>) => p.catch(() => null);
  const [deskQor, guestQor, deskBonds] = await Promise.all([
    soft(balance(desk.unified.cosmos)),
    soft(balance(guest.unified.cosmos)),
    soft(read<bigint>("QBond", d.bond as Hex, "balanceOf", [desk.unified.evm])),
  ]);
  return {
    desk: { address: desk.unified.cosmos, evm: desk.unified.evm, qor: deskQor?.toString() ?? null, bonds: deskBonds?.toString() ?? null },
    guest: { address: guest.unified.cosmos, evm: guest.unified.evm, qor: guestQor?.toString() ?? null },
    limits: LIMITS,
  };
}

async function openDeskAuctions(desk: Account): Promise<number> {
  const d = loadDeployment();
  const house = d.house as Hex;
  const count = Number(await read<bigint>("SealbookHouse", house, "auctionCount"));
  const now = Math.floor(Date.now() / 1000);
  let open = 0;
  for (let id = count; id >= Math.max(1, count - 15); id--) {
    const a = await read<any>("SealbookHouse", house, "auctions", [BigInt(id)]);
    if (a.issuer.toLowerCase() === desk.unified.evm.toLowerCase() && Number(a.status) === 1 && Number(a.closeTime) > now) open++;
  }
  return open;
}

/** Open a short demo auction from the desk, with its time-locked sealing key. */
export async function relayIssue(input: { supply: number; minPriceUqor: number; closeInMinutes: number }) {
  const supply = Math.floor(Number(input.supply));
  const min = Math.floor(Number(input.minPriceUqor));
  const closeIn = Math.floor(Number(input.closeInMinutes));
  if (!inRange(supply, LIMITS.supply)) throw new RelayError(`supply must be ${LIMITS.supply.join(" to ")} bonds`);
  if (!inRange(min, LIMITS.minPriceUqor)) throw new RelayError(`the minimum price must be 0.01 to 1 QOR`);
  if (!inRange(closeIn, LIMITS.closeInMinutes)) throw new RelayError(`bidding must close in ${LIMITS.closeInMinutes.join(" to ")} minutes`);

  const d = loadDeployment();
  const desk = await loadAccount("desk");
  if ((await openDeskAuctions(desk)) >= LIMITS.openDeskAuctions) {
    throw new RelayError(`${LIMITS.openDeskAuctions} demo auctions are already taking bids; bid on one of those`, 429);
  }
  const house = need(d, "house", "") as Hex;
  const keysAddr = need(d, "keys", "") as Hex;
  const now = Math.floor(Date.now() / 1000);
  const close = BigInt(now + closeIn * 60);
  const deadline = close + BigInt(LIMITS.settleWindowMinutes * 60);

  // One window for both calls: create (house, bridge) and publish (keys).
  await withSequenceRetry(() => openWindow(desk, { txs: 2, gas: 6_000_000n, blocks: 200, targets: [house, BRIDGE, keysAddr] }));
  const createTx = await write(desk, "SealbookHouse", house, "createAuction", [d.bond, BigInt(supply), BigInt(min), close, deadline, desk.unified.cosmos], 2_000_000n);
  const receipt = await publicClient.getTransactionReceipt({ hash: createTx });
  let id: bigint | undefined;
  for (const l of receipt.logs) {
    try {
      const ev = decodeEventLog({ abi: artifact("SealbookHouse").abi, data: l.data, topics: l.topics });
      if (ev.eventName === "AuctionCreated") id = (ev.args as unknown as { id: bigint }).id;
    } catch {
      /* another contract's log */
    }
  }
  if (id === undefined) throw new RelayError("the auction was created but its id was not found in the receipt", 500);

  const holders: KeyHolder[] = ["issuer", "operator", "warden"].map((n) => {
    const h = d.holders?.[n];
    if (!h) throw new RelayError(`key holder ${n} has no published card`, 500);
    return { name: n, address: h.address, evm: h.evm as Hex, card: h.card };
  });
  const k = await prepareAuctionKey(id, holders);
  const fields = [id, k.mlkemPublicKey, k.x25519PublicKey, k.holders, k.shareHashes, k.sealedShares] as const;
  const message = await read<Hex>("SealbookKeys", keysAddr, "publishMessage", [...fields]);
  const publishTx = await write(desk, "SealbookKeys", keysAddr, "publish", [...fields, pqSignHex(desk, message)], 6_000_000n);
  return { auctionId: Number(id), closeTime: Number(close), deadline: Number(deadline), createTx, publishTx };
}

/** Submit a bid that the visitor sealed, time-locked and committed to in their browser. */
export async function relayBid(input: { auctionId: number; commitment: string; envelope: string; lockUqor: string }) {
  const auctionId = Math.floor(Number(input.auctionId));
  if (!Number.isSafeInteger(auctionId) || auctionId < 1) throw new RelayError("bad auction id");
  if (!/^[0-9a-f]{64}$/.test(String(input.commitment))) throw new RelayError("the commitment must be 64 hex characters");
  let lock: bigint;
  try {
    lock = BigInt(String(input.lockUqor));
  } catch {
    throw new RelayError("bad lock amount");
  }
  if (lock <= 0n || lock > BigInt(LIMITS.lockUqor)) throw new RelayError(`the demo account locks at most ${LIMITS.lockUqor / 1e6} QOR per bid`);
  const envelope = Buffer.from(String(input.envelope), "base64");
  if (envelope.length === 0 || envelope.length > LIMITS.envelopeBytes) throw new RelayError("bad envelope size");
  if (!isTimelocked(envelope)) throw new RelayError("the envelope must be time-locked to the round after close");

  const d = loadDeployment();
  const a = await read<any>("SealbookHouse", d.house as Hex, "auctions", [BigInt(auctionId)]);
  const now = Math.floor(Date.now() / 1000);
  if (Number(a.status) !== 1 || now >= Number(a.closeTime)) throw new RelayError("this auction is not taking bids", 409);

  const guest = await loadAccount("guest");
  const escrow = need(d, "escrow", "");
  const tx = await withSequenceRetry(() =>
    sendNative(
      guest,
      [wasmExecute(guest.unified.cosmos, escrow, { lock_bid: { auction_id: auctionId, commitment: input.commitment, envelope: envelope.toString("base64") } }, [{ denom: NET.denom, amount: lock.toString() }])],
      { gas: 1_500_000 },
    ),
  );
  return { txHash: tx.hash, bidder: guest.unified.cosmos };
}
