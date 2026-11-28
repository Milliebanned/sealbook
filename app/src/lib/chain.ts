import { createPublicClient, defineChain, http, parseAbi } from "viem";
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
  if (!DEPLOYMENT.keys) return null;
  const [pk, x, holders, , , n] = await evm.readContract({ address: DEPLOYMENT.keys, abi: KEYS_ABI, functionName: "keyOf", args: [BigInt(id)] });
  if (pk === "0x") return null;
  return { mlkemPublicKey: bytes(pk), x25519PublicKey: bytes(x), holders, releasedCount: Number(n) };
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

export async function nativeAuction(id: number): Promise<NativeAuction | null> {
  if (!DEPLOYMENT.escrow) return null;
  try {
    return await querySmart<NativeAuction>(DEPLOYMENT.escrow, { auction: { auction_id: id } });
  } catch {
    return null;
  }
}

export async function nativeBids(id: number): Promise<NativeBid[]> {
  if (!DEPLOYMENT.escrow) return [];
  const r = await querySmart<{ bids: NativeBid[] }>(DEPLOYMENT.escrow, { bids: { auction_id: id, limit: 40 } });
  return r.bids;
}

export async function balance(address: string): Promise<bigint> {
  const b = await rest<{ balance?: { amount: string } }>(`/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${NET.denom}`);
  return BigInt(b?.balance?.amount ?? "0");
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
