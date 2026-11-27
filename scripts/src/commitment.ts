import { createHash, randomBytes } from "node:crypto";
import { parseAddress } from "@qorechain/qoresign";

export interface Opening {
  price: bigint;
  qty: bigint;
  /** 32 bytes, hex without 0x. */
  salt: string;
}

const DOMAIN = Buffer.from("sealbook.bid.v1");

function u64(v: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(v);
  return b;
}

function u128(v: bigint): Buffer {
  if (v < 0n || v >= 1n << 128n) throw new Error("value out of u128 range");
  const b = Buffer.alloc(16);
  b.writeBigUInt64BE(v >> 64n, 0);
  b.writeBigUInt64BE(v & ((1n << 64n) - 1n), 8);
  return b;
}

/**
 * The commitment the escrow checks, byte for byte the same as `commitment`
 * in native/src/logic.rs:
 * sha256(domain | len(escrow) u16 | escrow | auction_id u64 | bidder 20 bytes
 *        | price u128 | qty u128 | salt 32 bytes)
 */
export function commitment(escrow: string, auctionId: bigint, bidder: string, o: Opening): string {
  const salt = Buffer.from(o.salt, "hex");
  if (salt.length !== 32) throw new Error("salt must be 32 bytes");
  const bidder20 = Buffer.from(parseAddress(bidder).bytes);
  const escrowBytes = Buffer.from(escrow, "utf8");
  const len = Buffer.alloc(2);
  len.writeUInt16BE(escrowBytes.length);
  return createHash("sha256")
    .update(DOMAIN)
    .update(len)
    .update(escrowBytes)
    .update(u64(auctionId))
    .update(bidder20)
    .update(u128(o.price))
    .update(u128(o.qty))
    .update(salt)
    .digest("hex");
}

export function newSalt(): string {
  return randomBytes(32).toString("hex");
}
