/**
 * End-to-end: a real browser bids through the real site on the live testnet.
 *
 *   npm run e2e [-- --account carol] [--auction <id>]
 *
 * Everything is real except the QoreX popup: a stand-in provider with the
 * same `window.qorex.native` interface hands each signAndBroadcast request
 * to this script, which signs it with the test account's own secp256k1 +
 * ML-DSA-87 keys (exactly what QoreX does) and broadcasts it. The site
 * reads the chain, seals the bid with ML-KEM-1024, computes the commitment
 * and builds the transaction itself; the test then checks on chain that the
 * escrow holds that bid, that its commitment is the one the browser saved,
 * and that the sealed envelope opens with the auction key only after close.
 */
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { loadAccount } from "../src/accounts.js";
import { read } from "../src/evm.js";
import { publishedKey, keysFor } from "../src/keys.js";
import { querySmart, sendNative } from "../src/native.js";
import { loadDeployment } from "../src/state.js";
import { NET } from "../src/config.js";
import { isTimelocked, timelockOpen, timelockRound } from "../src/timelock.js";
import type { Hex } from "viem";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "../../app");
const argv = process.argv.slice(2);
const opt = (k: string) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

function check(cond: unknown, what: string): asserts cond {
  if (!cond) throw new Error(`FAILED: ${what}`);
  console.log(`  ok  ${what}`);
}

async function openAuction(): Promise<number> {
  if (opt("auction")) return Number(opt("auction"));
  const d = loadDeployment();
  const count = Number(await read<bigint>("SealbookHouse", d.house as Hex, "auctionCount"));
  const now = Math.floor(Date.now() / 1000);
  for (let id = count; id >= Math.max(1, count - 5); id--) {
    const a = await read<any>("SealbookHouse", d.house as Hex, "auctions", [BigInt(id)]);
    const kc = await keysFor(d, BigInt(id));
    if (Number(a.status) === 1 && Number(a.closeTime) > now + 120 && kc && (await publishedKey(kc.address, BigInt(id)))) return id;
  }
  throw new Error("no auction is open for bidding with a published key; create one with  sb auction create  and  sb keys publish");
}

async function preview(): Promise<{ url: string; proc: ChildProcess }> {
  const port = 4317;
  const proc = spawn("npx", ["vite", "preview", "--port", String(port), "--strictPort"], { cwd: appDir, stdio: "pipe" });
  const url = `http://localhost:${port}/`;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      if ((await fetch(url)).ok) return { url, proc };
    } catch {
      /* not up yet */
    }
  }
  proc.kill();
  throw new Error("vite preview did not start (run  npm run build  in app/ first)");
}

async function main() {
  const d = loadDeployment();
  const bidder = await loadAccount(opt("account") ?? "carol");
  const auctionId = await openAuction();
  console.log(`auction ${auctionId}, bidder ${bidder.name} ${bidder.unified.cosmos}`);
  const before = await querySmart<{ bids: Array<{ id: number; bidder: string; commitment: string }> }>(d.escrow!, { bids: { auction_id: auctionId, limit: 40 } });

  const { url, proc } = await preview();
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ acceptDownloads: true });
    page.on("pageerror", (e) => console.log("  page error:", e.message));

    const sent: { typeUrl: string; msg: MsgExecuteContract }[] = [];
    await page.exposeFunction("__qorexSignAndBroadcast", async (req: { chainId: string; messages: { typeUrl: string; value: number[] }[] }) => {
      if (req.chainId !== NET.chainId) throw new Error(`wrong chain ${req.chainId}`);
      const msgs = req.messages.map((m) => {
        if (m.typeUrl !== "/cosmwasm.wasm.v1.MsgExecuteContract") throw new Error(`unexpected ${m.typeUrl}`);
        const msg = MsgExecuteContract.decode(Uint8Array.from(m.value));
        sent.push({ typeUrl: m.typeUrl, msg });
        return { typeUrl: m.typeUrl, value: msg };
      });
      const tx = await sendNative(bidder, msgs, { gas: 1_500_000 });
      return { txHash: tx.hash, code: 0, height: tx.height, shield: "shielded" };
    });
    const key = {
      name: "QoreX",
      algo: "secp256k1",
      pubKey: Array.from(bidder.classical.publicKey),
      address: [],
      bech32Address: bidder.unified.cosmos,
      isNanoLedger: false,
    };
    // A string, not a function: the TS runner would inject helpers the page lacks.
    await page.addInitScript(`
      window.qorex = {
        native: {
          capabilities: ["signAndBroadcast"],
          enable: async () => null,
          getKey: async () => (${JSON.stringify(key)}),
          signDirect: async () => { throw new Error("not used"); },
          signAndBroadcast: async (req) => window.__qorexSignAndBroadcast({
            chainId: req.chainId,
            messages: req.messages.map((m) => ({ typeUrl: m.typeUrl, value: Array.from(m.value) })),
          }),
        },
      };
    `);

    await page.goto(`${url}#/a/${auctionId}`);
    await page.getByRole("button", { name: "Connect QoreX" }).click();
    await page.getByText("ML-DSA-87", { exact: true }).first().waitFor({ timeout: 30_000 });
    check(true, "the site connected the wallet and read its ML-DSA-87 key status from the chain");

    const price = "0.17";
    const qty = "3";
    await page.getByLabel("Price per bond (QOR)").fill(price);
    await page.getByLabel("Bonds").fill(qty);
    await page.getByRole("button", { name: "Seal and lock with QoreX" }).click();
    await page.locator("p.ok").waitFor({ timeout: 120_000 }).catch(async () => {
      throw new Error(`no success message: ${await page.locator("p.error").textContent().catch(() => "(none)")}`);
    });
    check(true, "the site sealed the bid, QoreX signed, the chain accepted it");

    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("sealbook:my-bids:v1") ?? "[]"));
    const mine = saved.find((b: any) => b.auctionId === String(auctionId) && b.bidder === bidder.unified.cosmos && b.txHash);
    check(mine, "the browser kept the opening (price, qty, salt) for self-reveal");
    check(mine.price === "170000" && mine.qty === qty, "the saved opening is the bid that was typed");

    check(sent.length === 1, "exactly one transaction was asked of the wallet");
    const m = sent[0].msg;
    check(m.sender === bidder.unified.cosmos && m.contract === d.escrow, "it calls the Sealbook escrow, from the bidder");
    const body = JSON.parse(new TextDecoder().decode(m.msg));
    check(body.lock_bid?.auction_id === auctionId, "it locks a bid in this auction");
    check(body.lock_bid.commitment === mine.commitment, "the commitment sent is the one the browser saved");
    check(!new TextDecoder().decode(m.msg).includes("170000"), "the price is not visible in the transaction");
    check(m.funds[0]?.denom === NET.denom && BigInt(m.funds[0].amount) >= 170000n * 3n, "it locks at least price x qty");

    const after = await querySmart<{ bids: Array<{ id: number; bidder: string; commitment: string; envelope: string }> }>(d.escrow!, { bids: { auction_id: auctionId, limit: 40 } });
    const onChain = after.bids.find((b) => b.commitment === mine.commitment);
    check(after.bids.length === before.bids.length + 1 && onChain && onChain.bidder === bidder.unified.cosmos, "the escrow now holds the bid, under the bidder's address");
    const env = Buffer.from(onChain!.envelope, "base64");
    check(isTimelocked(env), `the envelope is time-locked to drand round ${timelockRound(env)}, after close`);
    const early = await timelockOpen(env).then(() => "opened", (e) => String(e));
    check(early.includes("too early"), "nobody, us included, can open it before that round");
    console.log(`\nPASS: browser bid ${onChain!.id} on auction ${auctionId}, tx ${mine.txHash}`);
    console.log("After close, settle the auction: the envelope opens only with the released key shares.");
  } finally {
    await browser?.close();
    proc.kill();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
