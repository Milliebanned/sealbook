import { sha256 } from "@noble/hashes/sha2.js";
import { parseAddress } from "@qorechain/qoresign";

export interface Opening {
  price: bigint;
  qty: bigint;
  /** 32 bytes as hex, no 0x. */
  salt: string;
}

const enc = new TextEncoder();

function be(v: bigint, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  for (let i = bytes - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  if (v !== 0n) throw new Error("value too large");
  return out;
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

/**
 * Same bytes as `commitment` in native/src/logic.rs and scripts/src/commitment.ts:
 * sha256(domain | len(escrow) u16 | escrow | auction_id u64 | bidder 20 bytes | price u128 | qty u128 | salt)
 */
export function commitment(escrow: string, auctionId: bigint, bidder: string, o: Opening): string {
  const salt = fromHex(o.salt);
  if (salt.length !== 32) throw new Error("salt must be 32 bytes");
  const escrowBytes = enc.encode(escrow);
  const parts = [
    enc.encode("sealbook.bid.v1"),
    be(BigInt(escrowBytes.length), 2),
    escrowBytes,
    be(auctionId, 8),
    parseAddress(bidder).bytes,
    be(o.price, 16),
    be(o.qty, 16),
    salt,
  ];
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    all.set(p, off);
    off += p.length;
  }
  return toHex(sha256(all));
}

export function newSalt(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * The shared vector from native/src/conformance.rs. The app refuses to place
 * bids if this browser does not compute it, so a bid can never be locked with
 * a commitment the escrow would reject.
 */
export function selfCheck(): boolean {
  const bidder = "qor15xs6rgdp5xs6rgdp5xs6rgdp5xs6rgdphelrxd";
  const salt = toHex(Uint8Array.from({ length: 32 }, (_, i) => i));
  try {
    const bytes = parseAddress(bidder).bytes;
    if (!bytes.every((b) => b === 0xa1)) return false;
    return (
      commitment("qor14hj2tavq8fpesdwxxcu44rty3hh90vhujrvcmstl4zr3txmfvw9s93uuqt", 7n, bidder, { price: 123456789n, qty: 42n, salt }) ===
      "2473846545e7fc8ad8f25f49b8c9ce043fcf9c886484693119a0bb64ea3d7b21"
    );
  } catch {
    return false;
  }
}
