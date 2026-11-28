import { test } from "node:test";
import assert from "node:assert/strict";
import { combine, split } from "shamir-secret-sharing";
import { generateSealKeys, sealKeysFromSeed, toHex } from "@qorechain/qoreseal";
import { openWithAuctionKey, recoverAuctionKey, sealToAuctionKey, type PublishedKey } from "../src/keys.js";

const ESCROW = "qor1ju47mu5g9dqv6f0l69u63m6ent8cev5xhaeza2zg3zhqc98jz60q33snch";
const bid = { v: 1 as const, auctionId: "4", bidder: "qor1lz3m6g5ffe7hrdjtyvaxlht3p97q8e7zca0cyk", price: "1500000", qty: "10", salt: "ab".repeat(32) };

async function published() {
  const keys = generateSealKeys();
  const shares = await split(keys.seed, 3, 2);
  const key: PublishedKey = { mlkemPublicKey: keys.mlkemPublicKey, x25519PublicKey: keys.x25519PublicKey, holders: [], shareHashes: [], released: [new Uint8Array(), new Uint8Array(), new Uint8Array()], releasedCount: 0 };
  return { key, shares };
}

test("any two of the three shares rebuild the auction key", async () => {
  const { key, shares } = await published();
  for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
    key.released = [new Uint8Array(), new Uint8Array(), new Uint8Array()];
    key.released[a] = shares[a];
    key.released[b] = shares[b];
    const k = await recoverAuctionKey(key);
    assert.equal(toHex(k.mlkemPublicKey), toHex(key.mlkemPublicKey));
  }
});

test("one share is not enough", async () => {
  const { key, shares } = await published();
  key.released[0] = shares[0];
  await assert.rejects(recoverAuctionKey(key), /two are needed/);
});

test("shares of another key are caught before use", async () => {
  const { key } = await published();
  const other = await split(generateSealKeys().seed, 3, 2);
  key.released[0] = other[0];
  key.released[1] = other[1];
  await assert.rejects(recoverAuctionKey(key), /do not rebuild/);
});

test("a bid sealed to the auction key opens only with it, only for that auction", async () => {
  const { key, shares } = await published();
  const env = sealToAuctionKey(key, ESCROW, bid);
  key.released[1] = shares[1];
  key.released[2] = shares[2];
  const k = await recoverAuctionKey(key);
  assert.deepEqual(openWithAuctionKey(k, ESCROW, "4", env), bid);
  assert.equal(openWithAuctionKey(k, ESCROW, "5", env), undefined, "replayed into another auction");
  assert.equal(openWithAuctionKey(generateSealKeys(), ESCROW, "4", env), undefined, "wrong key");
  const seed = await combine([shares[0], shares[2]]);
  assert.equal(toHex(sealKeysFromSeed(seed).mlkemPublicKey), toHex(key.mlkemPublicKey));
});
