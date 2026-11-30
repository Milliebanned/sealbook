import { createPublicClient, defineChain, http, parseAbi } from "viem";
import { parseAddress } from "@qorechain/qoresign";
import { DEPLOYMENT, NET } from "./config";

export const diana = defineChain({
  id: NET.evmChainId,
  name: "QoreChain Diana",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [NET.evmRpc] } },
});

export const evm = createPublicClient({ chain: diana, transport: http(NET.evmRpc) });

export const HOUSE_ABI = parseAbi([
  "function auctionCount() view returns (uint256)",
  "function nativeEscrow() view returns (string)",
  "function auctions(uint256 id) view returns ((address issuer, address bond, uint128 supply, uint128 minPrice, uint64 closeTime, uint64 deadline, uint8 status, uint128 clearingPrice, uint128 sold, string issuerPayout))",
]);

export const BOND_ABI = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function faceValue() view returns (uint256)",
  "function maturity() view returns (uint64)",
  "function balanceOf(address) view returns (uint256)",
  "function canHold(address) view returns (bool)",
]);

export const KEYS_ABI = parseAbi([
  "function keyOf(uint256 auctionId) view returns (bytes mlkemPublicKey, bytes32 x25519PublicKey, address[3] holders, bytes32[3] shareHashes, bytes[3] released, uint8 releasedCount)",
]);

export interface AuctionKey {
  mlkemPublicKey: Uint8Array;
  x25519PublicKey: Uint8Array;
  holders: readonly string[];
  releasedCount: number;
}

const bytes = (h: string) => Uint8Array.from((h.slice(2).match(/../g) ?? []).map((x) => parseInt(x, 16)));

/** The auction's sealing key, published in SealbookKeys before bidding. */
export async function auctionKey(id: number): Promise<AuctionKey | null> {
  for (const address of [DEPLOYMENT.keys, DEPLOYMENT.keysLegacy]) {
    if (!address) continue;
    const [pk, x, holders, , , n] = await evm.readContract({ address, abi: KEYS_ABI, functionName: "keyOf", args: [BigInt(id)] });
    if (pk !== "0x") return { mlkemPublicKey: bytes(pk), x25519PublicKey: bytes(x), holders, releasedCount: Number(n) };
  }
  return null;
}

export const EVM_STATUS = ["none", "open", "settled", "expired"] as const;

export interface EvmAuction {
  id: number;
  issuer: string;
  bond: string;
  supply: bigint;
  minPrice: bigint;
  closeTime: number;
  deadline: number;
  status: (typeof EVM_STATUS)[number];
  clearingPrice: bigint;
  sold: bigint;
  issuerPayout: string;
}

export type BidStatus = "locked" | "lost" | "invalid" | "reclaimed" | { won: { qty: string; paid: string } };

export interface NativeBid {
  id: number;
  bidder: string;
  evm_address: string;
  commitment: string;
  envelope: string;
  locked: string;
  self_opening: { price: string; qty: string; salt: string } | null;
  opening: { price: string; qty: string; salt: string } | null;
  status: BidStatus;
  height: number;
}

export interface NativeAuction {
  id: number;
  issuer_payout: string;
  supply: string;
  min_price: string;
  close_time: number;
  finalize_deadline: number;
  status: "open" | "settled";
  bid_count: number;
  clearing_price: string;
  sold: string;
  paid_to_issuer: string;
}

export async function rest<T = any>(path: string): Promise<T | null> {
  const r = await fetch(`${NET.rest}${path}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

export async function querySmart<T = any>(contract: string, msg: unknown): Promise<T> {
  const q = btoa(JSON.stringify(msg));
  const r = await rest<{ data: T }>(`/cosmwasm/wasm/v1/contract/${contract}/smart/${encodeURIComponent(q)}`);
  if (!r) throw new Error(`contract ${contract} not found`);
  return r.data;
}

export async function evmAuctions(): Promise<EvmAuction[]> {
  if (!DEPLOYMENT.house) return [];
  const n = Number(await evm.readContract({ address: DEPLOYMENT.house, abi: HOUSE_ABI, functionName: "auctionCount" }));
  const out: EvmAuction[] = [];
  for (let id = n; id >= 1; id--) out.push(await evmAuction(id));
  return out;
}

export async function evmAuction(id: number): Promise<EvmAuction> {
  const a = await evm.readContract({ address: DEPLOYMENT.house!, abi: HOUSE_ABI, functionName: "auctions", args: [BigInt(id)] });
  return {
    id,
    issuer: a.issuer,
    bond: a.bond,
    supply: a.supply,
    minPrice: a.minPrice,
    closeTime: Number(a.closeTime),
    deadline: Number(a.deadline),
    status: EVM_STATUS[a.status] ?? "none",
    clearingPrice: a.clearingPrice,
    sold: a.sold,
    issuerPayout: a.issuerPayout,
  };
}

/**
 * QoreChain's REST API sends no CORS headers, so a page cannot read the Native
 * lane directly. The keeper publishes state.json with the site every 15
 * minutes; each value names the REST URL it came from.
 */
export interface Snapshot {
  at: string;
  escrow: string | null;
  bridge: { listed: boolean; pin: { code_id: string; history_len: string } | null };
  code: { id: string; dataHash: string } | null;
  contract: { admin: string; codeId: string; label: string } | null;
  config: { controller: string; denom: string } | null;
  issuerKem: { registered: boolean };
  auctions: Record<string, { auction: NativeAuction; bids: NativeBid[] }>;
  sources: Record<string, string>;
}

let snap: Promise<Snapshot | null> | null = null;
export function snapshot(): Promise<Snapshot | null> {
  // The keeper republishes the snapshot every 10 minutes on the `state`
  // branch; the copy built into the site is the fallback.
  const get = (u: string) => fetch(u, { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<Snapshot>) : null));
  snap ??= get(`https://raw.githubusercontent.com/Milliebanned/sealbook/state/state.json?t=${Math.floor(Date.now() / 60000)}`)
    .catch(() => null)
    .then((s) => s ?? get(`./state.json?t=${Math.floor(Date.now() / 60000)}`))
    .catch(() => null);
  return snap;
}

export async function nativeAuction(id: number): Promise<NativeAuction | null> {
  return (await snapshot())?.auctions[id]?.auction ?? null;
}

export async function nativeBids(id: number): Promise<NativeBid[]> {
  return (await snapshot())?.auctions[id]?.bids ?? [];
}

/** QOR balance, read on the EVM lane (same account, 18 decimals there, 6 natively). */
export async function balance(address: string): Promise<bigint> {
  const wei = await evm.getBalance({ address: parseAddress(address).hex as `0x${string}` });
  return wei / 1_000_000_000_000n;
}

const KEY_STATUS_ABI = parseAbi(["function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)"]);

/** The account's ML-DSA-87 key status, from the pqcKeyStatus precompile. */
export async function pqKeyStatus(address: string): Promise<{ registered: boolean; proven: boolean }> {
  try {
    const [registered, , , proven] = await evm.readContract({
      address: "0x0000000000000000000000000000000000000a02",
      abi: KEY_STATUS_ABI,
      functionName: "pqcKeyStatus",
      args: [parseAddress(address).hex as `0x${string}`],
    });
    return { registered, proven };
  } catch {
    return { registered: false, proven: false };
  }
}

export async function bondInfo(bond: `0x${string}`) {
  const [name, symbol, faceValue, maturity] = await Promise.all([
    evm.readContract({ address: bond, abi: BOND_ABI, functionName: "name" }),
    evm.readContract({ address: bond, abi: BOND_ABI, functionName: "symbol" }),
    evm.readContract({ address: bond, abi: BOND_ABI, functionName: "faceValue" }),
    evm.readContract({ address: bond, abi: BOND_ABI, functionName: "maturity" }),
  ]);
  return { name, symbol, faceValue, maturity: Number(maturity) };
}

export function statusLabel(s: BidStatus): string {
  if (typeof s === "string") return s;
  return `won ${s.won.qty}`;
}
