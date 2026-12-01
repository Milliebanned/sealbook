/**
 * End-to-end, no wallet: a visitor issues a demo series and bids on it
 * through the relay, in a real browser, on the live testnet.
 *
 *   npm run e2e:guest        (build the app first; it serves app/dist)
 *
 * Checks on chain that the auction exists on both lanes, that the escrow
 * holds the visitor's bid under the demo account, that its commitment is the
 * one this browser saved, and that the envelope is time-locked.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import type { Hex } from "viem";
import { read } from "../src/evm.js";
import { querySmart } from "../src/native.js";
import { loadDeployment } from "../src/state.js";
import { isTimelocked, timelockRound } from "../src/timelock.js";

const here = path.dirname(fileURLToPath(import.meta.url));
function check(cond: unknown, what: string): asserts cond {
  if (!cond) throw new Error(`FAILED: ${what}`);
  console.log(`  ok  ${what}`);
}

// E2E_SITE=https://milliebanned.github.io/sealbook/ tests the published site instead of the local build.
const port = 4317;
const site = process.env.E2E_SITE?.replace(/\/?$/, "/") ?? `http://localhost:${port}/`;
const proc = process.env.E2E_SITE ? null : spawn("npx", ["vite", "preview", "--port", String(port), "--strictPort"], { cwd: path.resolve(here, "../../app"), stdio: "pipe" });
if (proc) await new Promise((r) => setTimeout(r, 4000));
const b = await chromium.launch();
try {
  const d = loadDeployment();
  const p = await b.newPage();
  p.on("pageerror", (e) => console.log("  page error:", e.message));
  await p.goto(`${site}#/app`);
  await p.getByText("Issue a demo series").waitFor({ timeout: 30_000 });
  await p.getByLabel("Bonds", { exact: true }).fill("10");
  await p.getByLabel("Minimum (QOR)").fill("0.1");
  await p.getByLabel("Bidding closes in (min)").fill("4");
  await p.getByRole("button", { name: "Issue", exact: true }).click();
  await p.waitForURL(/#\/a\/\d+$/, { timeout: 90_000 });
  const id = Number(p.url().split("/").pop());
  const a = await read<any>("SealbookHouse", d.house as Hex, "auctions", [BigInt(id)]);
  check(Number(a.status) === 1 && a.issuer.toLowerCase() === d.relay!.deskEvm.toLowerCase(), `auction ${id} is open on the EVM lane, issued by the demo issuer`);
  const nat = await querySmart<any>(d.escrow!, { auction: { auction_id: id } });
  check(nat.status === "open", "and open on the Native lane, from the same transaction");

  await p.getByText("Try it: place a sealed bid, no wallet needed").waitFor({ timeout: 30_000 });
  await p.getByLabel("Price per bond (QOR)").fill("0.14");
  await p.getByLabel("Bonds", { exact: true }).fill("5");
  await p.getByRole("button", { name: "Seal and bid with the demo account" }).click();
  await p.locator("p.ok").waitFor({ timeout: 90_000 }).catch(async () => {
    throw new Error(`no success message: ${await p.locator("p.error").textContent().catch(() => "(none)")}`);
  });
  check(true, "the page sealed the bid and the relay broadcast it");
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("sealbook:my-bids:v1") ?? "[]"));
  const mine = saved.find((x: any) => x.auctionId === String(id));
  check(mine && mine.bidder === d.relay!.guest, "the browser kept the opening, under the demo bidder");
  const { bids } = await querySmart<{ bids: { id: number; bidder: string; commitment: string; envelope: string }[] }>(d.escrow!, { bids: { auction_id: id, limit: 40 } });
  const onChain = bids.find((x) => x.commitment === mine.commitment);
  check(onChain && onChain.bidder === d.relay!.guest, "the escrow holds the bid, with the commitment this browser computed");
  const env = Buffer.from(onChain!.envelope, "base64");
  check(isTimelocked(env), `its envelope is time-locked to drand round ${timelockRound(env)}`);
  await p.getByText("Your bids").waitFor({ timeout: 20_000 });
  check(true, "the auction page lists it as this visitor's bid");
  console.log(`\nPASS: no-wallet issue + bid, auction ${id}. The keeper settles it a few minutes after close.`);
} finally {
  await b.close();
  proc?.kill();
}
