/**
 * Sealbook keeper: one pass over every auction, meant to run on a schedule
 * (GitHub Actions). It never holds anyone's cash and has no special power:
 * settlement is open to anyone, shares are released by their holders, and
 * the chain enforces every timing rule.
 *
 *   npm run keeper            one pass
 *   KEEPER_DRY=1 npm run keeper   show what it would do
 */
import type { Hex } from "viem";
import { hasAccount, loadAccount } from "./accounts.js";
import { commands } from "./cli.js";
import { openWindow, read, write } from "./evm.js";
import { keysFor, publishedKey } from "./keys.js";
import { getJson, querySmart } from "./native.js";
import { loadDeployment } from "./state.js";

const DRY = !!process.env.KEEPER_DRY;
/** A fresh demo auction stays open for bids this long. */
const BIDDING_MINUTES = Number(process.env.KEEPER_BIDDING_MINUTES ?? 360);
// GitHub runs scheduled jobs late and irregularly: leave a full day to settle.
const SETTLE_MINUTES = Number(process.env.KEEPER_SETTLE_MINUTES ?? 1440);
const DEMO_SUPPLY = process.env.KEEPER_SUPPLY ?? "20";
const DEMO_MIN_PRICE = process.env.KEEPER_MIN_PRICE ?? "100000"; // 0.1 QOR per bond, so demo bids fit test balances
const HOLDERS = (process.env.KEEPER_HOLDERS ?? "issuer,operator,warden").split(",");
/** Demo bidders that seed each new book, clearly labelled as such in the README. */
const DEMO_BIDDERS = (process.env.KEEPER_DEMO_BIDDERS ?? "alice,bob").split(",").filter(Boolean);

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

async function step(label: string, fn: () => Promise<void>) {
  log(DRY ? `[dry] ${label}` : label);
  if (DRY) return;
  try {
    await fn();
  } catch (e) {
    // One failing step must not stop the others; the next pass retries.
    log(`  failed: ${e instanceof Error ? e.message : e}`);
  }
}

async function main() {
  const d = loadDeployment();
  // Until governance lists the escrow, every bridge call would be refused: do nothing.
  const params = await getJson<{ bridge_allowed_targets: string[] }>("/qorechain/crossvm/v1/params");
  if (!d.escrow || !params?.bridge_allowed_targets.includes(`cosmwasm:${d.escrow}`)) {
    log("the escrow is not on the bridge allowlist yet; nothing to do");
    return;
  }
  const house = d.house as Hex;
  const now = Math.floor(Date.now() / 1000);
  const count = Number(await read<bigint>("SealbookHouse", house, "auctionCount"));
  let biddingOpen = false;

  for (let id = 1; id <= count; id++) {
    const a = await read<any>("SealbookHouse", house, "auctions", [BigInt(id)]);
    if (Number(a.status) !== 1) continue; // settled or expired
    const close = Number(a.closeTime);
    const deadline = Number(a.deadline);
    if (now < close) {
      biddingOpen = true;
      continue;
    }
    if (now >= deadline) {
      await step(`auction ${id}: deadline passed, returning the bonds to the issuer`, async () => {
        const issuer = await loadAccount("issuer");
        await openWindow(issuer, { txs: 1, gas: 400_000n, blocks: 200, targets: [house] });
        await write(issuer, "SealbookHouse", house, "reclaimBonds", [BigInt(id)], 400_000n);
      });
      continue;
    }
    // Closed, inside the settlement window.
    const kc = await keysFor(d, BigInt(id));
    const key = kc ? await publishedKey(kc.address, BigInt(id)) : undefined;
    if (key && key.releasedCount < 2) {
      for (let i = 0; i < 3 && key.releasedCount < 2; i++) {
        if (key.released[i].length > 0) continue;
        const name = HOLDERS.find((n) => d.holders?.[n]?.evm.toLowerCase() === key.holders[i].toLowerCase());
        if (!name || !hasAccount(name)) continue;
        await step(`auction ${id}: ${name} releases share ${i}`, () => commands.keys(["release", name, String(id)]));
        key.releasedCount += 1;
      }
    }
    const bids = d.escrow ? (await querySmart<any>(d.escrow, { auction: { auction_id: id } })).bid_count : 0;
    await step(`auction ${id}: settling ${bids} bid(s) across both lanes`, () => commands.settle([String(id)]));
  }

  // Keep the no-wallet relay's two accounts able to issue and bid.
  if (d.relay && hasAccount("operator")) {
    const { balance } = await import("./native.js");
    for (const [name, addr] of [["desk", d.relay.desk], ["guest", d.relay.guest]] as const) {
      const qor = await balance(addr).catch(() => -1n);
      if (qor >= 0n && qor < 100_000_000n) await step(`top up the relay's ${name} account`, () => commands.fund(["operator", addr, "150"]));
    }
    const bonds = await read<bigint>("QBond", d.bond as Hex, "balanceOf", [d.relay.deskEvm]).catch(() => -1n);
    if (bonds >= 0n && bonds < 60n) {
      await step("top up the relay desk's demo bonds", async () => {
        const issuer = await loadAccount("issuer");
        await openWindow(issuer, { txs: 1, gas: 300_000n, blocks: 200, targets: [d.bond as Hex] });
        await write(issuer, "QBond", d.bond as Hex, "transfer", [d.relay!.deskEvm, 200n], 300_000n);
      });
    }
  }

  if (!biddingOpen) {
    await step(`no auction is open for bids: opening a new demo auction`, async () => {
      await commands.auction(["create", "--supply", DEMO_SUPPLY, "--min", DEMO_MIN_PRICE, "--close-in", String(BIDDING_MINUTES), "--settle-window", String(SETTLE_MINUTES)]);
      const id = String(await read<bigint>("SealbookHouse", house, "auctionCount"));
      if (loadDeployment().keys) await commands.keys(["publish", id, "--holders", HOLDERS.join(",")]);
      // Seed the book so every visitor sees a real settlement, not an empty one.
      const prices = ["130000", "120000", "110000"];
      for (const [i, name] of DEMO_BIDDERS.entries()) {
        if (!hasAccount(name)) continue;
        // Each bid on its own: one bidder short of funds must not stop the others.
        await step(`  demo bid from ${name}`, () => commands.bid([name, id, prices[i % prices.length], String(4 + 2 * i)]));
      }
    });
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
