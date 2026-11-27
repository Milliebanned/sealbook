import { test } from "node:test";
import assert from "node:assert/strict";
import { addressFromBytes } from "@qorechain/qoresign";
import { commitment } from "../src/commitment.js";

// The same vector is checked in native/src/conformance.rs.
const VECTOR = "2473846545e7fc8ad8f25f49b8c9ce043fcf9c886484693119a0bb64ea3d7b21";
const ESCROW = "qor14hj2tavq8fpesdwxxcu44rty3hh90vhujrvcmstl4zr3txmfvw9s93uuqt";

test("bidder commitment matches the escrow byte for byte", () => {
  const bidder = addressFromBytes(new Uint8Array(20).fill(0xa1)).bech32;
  const salt = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString("hex");
  assert.equal(commitment(ESCROW, 7n, bidder, { price: 123456789n, qty: 42n, salt }), VECTOR);
});

test("every field changes the commitment", () => {
  const bidder = addressFromBytes(new Uint8Array(20).fill(0xa1)).bech32;
  const other = addressFromBytes(new Uint8Array(20).fill(0xa2)).bech32;
  const salt = "00".repeat(32);
  const base = commitment(ESCROW, 1n, bidder, { price: 100n, qty: 5n, salt });
  assert.notEqual(base, commitment(ESCROW, 2n, bidder, { price: 100n, qty: 5n, salt }));
  assert.notEqual(base, commitment(ESCROW, 1n, other, { price: 100n, qty: 5n, salt }));
  assert.notEqual(base, commitment(ESCROW, 1n, bidder, { price: 101n, qty: 5n, salt }));
  assert.notEqual(base, commitment(ESCROW, 1n, bidder, { price: 100n, qty: 6n, salt }));
  assert.notEqual(base, commitment(ESCROW, 1n, bidder, { price: 100n, qty: 5n, salt: "01".repeat(32) }));
  assert.notEqual(base, commitment(ESCROW + "x", 1n, bidder, { price: 100n, qty: 5n, salt }));
});

test("a short salt is refused", () => {
  const bidder = addressFromBytes(new Uint8Array(20).fill(0xa1)).bech32;
  assert.throws(() => commitment(ESCROW, 1n, bidder, { price: 1n, qty: 1n, salt: "00" }));
});
