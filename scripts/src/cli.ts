/**
 * Sealbook testnet tool (qorechain-diana only).
 *
 *   npm run sb -- help
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toQorAddress } from "@qorechain/evm";
import { fetchPqcStatus } from "@qorechain/sdk";
import type { Hex } from "viem";
import { createAccount, listAccounts, loadAccount } from "./accounts.js";
import { commitment, newSalt, type Opening } from "./commitment.js";
import { BRIDGE, KEY_DIR, NET, txLink } from "./config.js";
import { deploy, ensurePqcKey, openWindow, read, write } from "./evm.js";
import { balance, querySmart, sendNative, wasmExecute, wasmInstantiate, eventAttr } from "./native.js";
import { checkCard, isMyKemKey, kemStatus, makeCard, openBid, registerKemMessage, sealBid, toOpening, type SealedBid } from "./seal.js";
import { loadDeployment, need, record, saveDeployment } from "./state.js";
import { findCodeId, proposalStatus, proposeAllowlist, proposeStore, wasmInfo } from "./gov.js";
import { isTimelocked, timelockOpen, timelockRound, timelockSeal } from "./timelock.js";
import { keysFor, LEGACY_KEYS_ABI, myShare, openWithAuctionKey, pqSignHex, prepareAuctionKey, publishedKey, recoverAuctionKey, sealToAuctionKey, type KeyHolder } from "./keys.js";

const QOR = 1_000_000n;
const fmtQor = (u: bigint) => `${(Number(u) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })} QOR`;

function flags(args: string[]): { pos: string[]; opt: Record<string, string> } {
  const pos: string[] = [];
  const opt: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      opt[k] = v ?? args[++i] ?? "";
    } else pos.push(a);
  }
  return { pos, opt };
}

function arg(pos: string[], i: number, usage: string): string {
  if (pos[i] === undefined) throw new Error(`usage: npm run sb -- ${usage}`);
  return pos[i];
}

// ---------------------------------------------------------------- bid secrets

/** A bidder's own opening, kept so they can self-reveal. Secret until close. */
const bidFile = (name: string, auctionId: string, bidId: string) => path.join(KEY_DIR, "bids", `${name}-a${auctionId}-b${bidId}.json`);

function saveOwnBid(name: string, bid: SealedBid, bidId: string) {
  fs.mkdirSync(path.join(KEY_DIR, "bids"), { recursive: true, mode: 0o700 });
  fs.writeFileSync(bidFile(name, bid.auctionId, bidId), JSON.stringify(bid), { mode: 0o600 });
}

// ------------------------------------------------------------------- commands

export const commands: Record<string, (args: string[]) => Promise<void>> = {
  async help() {
    console.log(`Sealbook on ${NET.chainId}. Commands:

  account new <name>                 create a test account (keys stay in ${KEY_DIR})
  account list                       addresses, balances, key status
  fund <from> <to> <QOR>             send test QOR between accounts (hybrid-signed)
  register <name> [--issuer|--kem]   register the ML-DSA-87 key; --issuer also registers
                                     the ML-KEM-1024 key and publishes the recipient card
  deploy evm --operator <n> --issuer <n> [--supply 1000 --face 100]
                                     deploy SealbookHouse and the issuer's QBond
  deploy native --operator <n> --code-id <id>
                                     instantiate the escrow (controller = SealbookHouse)
                                     and bind it on the EVM lane
  auction create [--issuer <n>] --supply <n> --min <uqor> --close-in <min> [--settle-window <min>]
  keys deploy [--as <n>]             deploy SealbookKeys (older auctions keep their keys on the old one)
  keys publish <auction> [--holders a,b,c]
                                     fresh auction key, seed split 2-of-3 to the holders
  keys release <holder> <auction>    a holder releases their share (only after close)
  bid <name> <auction> <price uqor> <qty> [--lock <uqor>]
                                     seal a bid to the issuer and lock cash on the Native lane
  reveal <name> <auction> <bid>      publish your own opening after close
  settle <auction> [--issuer <n>] [--as <n>]
                                     open every envelope and settle both lanes in one EVM tx
  peek <auction>                     try to read every bid now (fails before close, even for us)
  reclaim <name> <auction> <bid>     get your cash back after a missed deadline
  status <auction>                   the auction on both lanes

  gov store --as <n> [--expedited]   proposal A: store the escrow code (10 QOR deposit, 50 expedited)
  gov allowlist --as <n> [--expedited]
                                     proposal B: add the deployed escrow to the bridge allowlist
  gov status <proposal id>           voting status
  gov code                           checksum of our build and its code id once stored`);
  },

  async account(args) {
    const { pos } = flags(args);
    if (pos[0] === "new") {
      const name = arg(pos, 1, "account new <name>");
      const acc = await createAccount(name);
      console.log(`${name}: ${acc.unified.cosmos}  (${acc.unified.evm})`);
      console.log(`Fund it from the faucet (testnet), then: npm run sb -- register ${name}`);
      return;
    }
    for (const n of listAccounts()) {
      const acc = await loadAccount(n);
      const pq = await fetchPqcStatus({ rest: NET.rest, address: acc.unified.cosmos }).catch(() => ({ registered: false }));
      const kem = await kemStatus(acc.unified.cosmos).catch(() => ({ registered: false }));
      console.log(
        `${n.padEnd(10)} ${acc.unified.cosmos}  ${acc.unified.evm}  ${fmtQor(await balance(acc.unified.cosmos)).padStart(14)}  ML-DSA-87: ${pq.registered ? "yes" : "no "}  ML-KEM-1024: ${kem.registered ? "yes" : "no"}`,
      );
    }
  },

  async fund(args) {
    const { pos } = flags(args);
    const usage = "fund <from> <to name or qor1> <QOR>";
    const from = await loadAccount(arg(pos, 0, usage));
    const toArg = arg(pos, 1, usage);
    const to = toArg.startsWith("qor1") ? toArg : (await loadAccount(toArg)).unified.cosmos;
    const amount = BigInt(Math.round(Number(arg(pos, 2, usage)) * 1e6));
    const tx = await sendNative(from, [
      { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: from.unified.cosmos, toAddress: to, amount: [{ denom: NET.denom, amount: amount.toString() }] } },
    ], { gas: 400_000 });
    console.log(`sent ${fmtQor(amount)} to ${to}: ${txLink(tx.hash)}`);
  },

  async register(args) {
    const { pos, opt } = flags(args);
    const acc = await loadAccount(arg(pos, 0, "register <name> [--issuer]"));
    const r = await ensurePqcKey(acc);
    console.log(r === "already" ? "ML-DSA-87 key: already registered" : `ML-DSA-87 key registered (classical-only, the one allowed): ${txLink(r.hash)}`);
    if (!("issuer" in opt) && !("kem" in opt)) return;
    const kem = await kemStatus(acc.unified.cosmos);
    if (kem.registered && kem.publicKey && isMyKemKey(acc, kem.publicKey)) {
      console.log("ML-KEM-1024 key: already registered");
    } else {
      const t = await sendNative(acc, [registerKemMessage(acc)]);
      console.log(`ML-KEM-1024 key registered (hybrid-signed): ${txLink(t.hash)}`);
    }
    const d = loadDeployment();
    const card = makeCard(acc);
    if ("issuer" in opt) {
      d.issuer = acc.unified.cosmos;
      d.issuerEvm = acc.unified.evm;
      d.issuerCard = card;
    }
    d.holders = { ...(d.holders ?? {}), [acc.name]: { address: acc.unified.cosmos, evm: acc.unified.evm, card } };
    saveDeployment(d);
    await checkCard(acc.unified.cosmos, card);
    console.log("Recipient card signed with both keys, checked against the chain and saved to deployments/diana.json");
  },

  async deploy(args) {
    const { pos, opt } = flags(args);
    const d = loadDeployment();
    if (pos[0] === "evm") {
      const operator = await loadAccount(opt.operator ?? "operator");
      const issuer = await loadAccount(opt.issuer ?? "issuer");
      for (const a of [operator, issuer]) await ensurePqcKey(a);

      await openWindow(operator, { txs: 1, gas: 5_000_000n, blocks: 200 });
      const house = await deploy(operator, "SealbookHouse");
      d.house = house.address;
      d.houseQor = toQorAddress(house.address);
      record(d, "deploy SealbookHouse", house.hash);
      console.log(`SealbookHouse ${house.address}  (${d.houseQor})`);

      const supply = BigInt(opt.supply ?? "1000");
      const face = BigInt(opt.face ?? "100") * QOR;
      const maturity = BigInt(Math.floor(Date.now() / 1000) + 365 * 24 * 3600);
      await openWindow(issuer, { txs: 1, gas: 5_000_000n, blocks: 200 });
      const bond = await deploy(issuer, "QBond", ["Sealbook Demo Bond 2027", "SBD27", supply, face, maturity, [house.address]]);
      d.bond = bond.address;
      record(d, "deploy QBond", bond.hash);
      await openWindow(issuer, { txs: 1, gas: 200_000n, blocks: 200, targets: [bond.address] });
      const approve = await write(issuer, "QBond", bond.address, "approve", [house.address, 2n ** 256n - 1n], 200_000n);
      record(d, "issuer approves SealbookHouse", approve);
      console.log(`QBond ${bond.address}: ${supply} bonds of ${fmtQor(face)} face value, held only by post-quantum accounts`);
      return;
    }
    if (pos[0] === "bond") {
      // A bond whose holders are decided by the QoreChain Asset Kit's hybrid-holder guard.
      const issuer = await loadAccount(opt.issuer ?? "issuer");
      const house = need(d, "house", "run  deploy evm  first") as Hex;
      await openWindow(issuer, { txs: 1, gas: 3_000_000n, blocks: 200 });
      const guard = await deploy(issuer, "QoreChainHybridHolderGuard", [issuer.unified.evm]);
      record(d, "deploy Asset Kit QoreChainHybridHolderGuard", guard.hash);
      await openWindow(issuer, { txs: 1, gas: 300_000n, blocks: 200, targets: [guard.address] });
      const ex = await write(issuer, "QoreChainHybridHolderGuard", guard.address, "setExempt", [house, true, "SealbookHouse holds bonds during auctions"], 300_000n);
      record(d, "guard exempts SealbookHouse (recorded reason)", ex);
      const supply = BigInt(opt.supply ?? "1000");
      const face = BigInt(opt.face ?? "1") * QOR;
      const maturity = BigInt(Math.floor(Date.now() / 1000) + 365 * 24 * 3600);
      await openWindow(issuer, { txs: 1, gas: 5_000_000n, blocks: 200 });
      const bond = await deploy(issuer, "QBond", ["Sealbook Demo Bond 2027", "SBD27", supply, face, maturity, guard.address]);
      record(d, "deploy QBond (Asset Kit guard)", bond.hash);
      await openWindow(issuer, { txs: 1, gas: 200_000n, blocks: 200, targets: [bond.address] });
      record(d, "issuer approves SealbookHouse (QBond v2)", await write(issuer, "QBond", bond.address, "approve", [house, 2n ** 256n - 1n], 200_000n));
      d.bond = bond.address;
      (d as any).guard = guard.address;
      saveDeployment(d);
      console.log(`guard ${guard.address}, QBond ${bond.address}: ${supply} bonds, holders decided by the Asset Kit guard`);
      return;
    }
    if (pos[0] === "native") {
      const operator = await loadAccount(opt.operator ?? "operator");
      const codeId = BigInt(arg([opt["code-id"]], 0, "deploy native --code-id <id>"));
      const houseQor = need(d, "houseQor", "run  deploy evm  first");
      const tx = await sendNative(operator, [wasmInstantiate(operator.unified.cosmos, codeId, "sealbook-escrow", { controller: houseQor })], { gas: 2_000_000 });
      const escrow = eventAttr(tx, "instantiate", "_contract_address");
      if (!escrow) throw new Error(`no contract address in ${tx.hash}`);
      d.escrowCodeId = codeId.toString();
      d.escrow = escrow;
      record(d, "instantiate sealbook-escrow (no admin)", tx.hash);
      console.log(`sealbook-escrow ${escrow}, controlled only by SealbookHouse ${houseQor}`);
      await openWindow(operator, { txs: 1, gas: 300_000n, blocks: 200, targets: [need(d, "house", "")] });
      const bind = await write(operator, "SealbookHouse", d.house as Hex, "bindNativeEscrow", [escrow], 300_000n);
      record(d, "bind escrow on SealbookHouse (one-time)", bind);
      console.log("Bound. Next: the allowlist proposal, so the bridge may call the escrow.");
      return;
    }
    throw new Error("usage: npm run sb -- deploy evm|native ...");
  },

  async auction(args) {
    const { pos, opt } = flags(args);
    if (pos[0] !== "create") throw new Error("usage: npm run sb -- auction create ...");
    const d = loadDeployment();
    const issuer = await loadAccount(opt.issuer ?? "issuer");
    const house = need(d, "house", "run  deploy evm  first") as Hex;
    const now = BigInt(Math.floor(Date.now() / 1000));
    const close = now + BigInt(Number(opt["close-in"] ?? "15") * 60);
    const deadline = close + BigInt(Number(opt["settle-window"] ?? "60") * 60);
    const supply = BigInt(arg([opt.supply], 0, "auction create --supply <n> --min <uqor>"));
    const min = BigInt(arg([opt.min], 0, "auction create --supply <n> --min <uqor>"));
    // The window admits only calls to SealbookHouse and the bridge.
    await openWindow(issuer, { txs: 1, gas: 2_000_000n, blocks: 200, targets: [house, BRIDGE] });
    const hash = await write(issuer, "SealbookHouse", house, "createAuction", [d.bond, supply, min, close, deadline, issuer.unified.cosmos], 2_000_000n);
    const id = await read<bigint>("SealbookHouse", house, "auctionCount");
    record(d, `create auction ${id} (EVM + Native in one tx)`, hash);
    console.log(`auction ${id}: ${supply} bonds, min ${fmtQor(min)} per bond, bids close ${new Date(Number(close) * 1000).toISOString()}`);
    console.log(`one EVM transaction locked the bonds and opened the auction in the Native escrow: ${txLink(hash)}`);
  },

  async bid(args) {
    const { pos, opt } = flags(args);
    const usage = "bid <name> <auction> <price uqor> <qty> [--lock <uqor>]";
    const acc = await loadAccount(arg(pos, 0, usage));
    const auctionId = arg(pos, 1, usage);
    const price = BigInt(arg(pos, 2, usage));
    const qty = BigInt(arg(pos, 3, usage));
    const d = loadDeployment();
    const escrow = need(d, "escrow", "the escrow is not deployed yet");
    const issuer = need(d, "issuer", "the issuer has not registered");
    const card = need(d, "issuerCard", "the issuer has not published a card");
    await ensurePqcKey(acc);
    await checkCard(issuer, card);

    const sealed: SealedBid = { v: 1, auctionId, bidder: acc.unified.cosmos, price: price.toString(), qty: qty.toString(), salt: newSalt() };
    const kcb = await keysFor(d, auctionId);
    const auctionKey = kcb ? await publishedKey(kcb.address, BigInt(auctionId)) : undefined;
    const inner = auctionKey ? sealToAuctionKey(auctionKey, escrow, sealed) : await sealBid(issuer, card, sealed);
    // Outer layer: a drand time-lock to the round after close, so nobody
    // (key holders included) can open the envelope while bidding is open.
    const house = await read<any>("SealbookHouse", need(d, "house", "") as Hex, "auctions", [BigInt(auctionId)]);
    const envelope = await timelockSeal(Number(house.closeTime), inner);
    if (auctionKey) console.log("sealed to the auction key (2-of-3 holders) and time-locked to the drand round after close");
    const c = commitment(escrow, BigInt(auctionId), acc.unified.cosmos, toOpening(sealed));
    // Lock more than price * qty to hide the size of the bid.
    const lock = BigInt(opt.lock ?? (price * qty).toString());
    if (lock < price * qty) throw new Error(`the lock (${lock}) must cover price * qty (${price * qty})`);
    const tx = await sendNative(
      acc,
      [wasmExecute(acc.unified.cosmos, escrow, { lock_bid: { auction_id: Number(auctionId), commitment: c, envelope: Buffer.from(envelope).toString("base64") } }, [{ denom: NET.denom, amount: lock.toString() }])],
      { gas: 1_500_000 },
    );
    const bidId = eventAttr(tx, "wasm", "bid_id") ?? "?";
    saveOwnBid(acc.name, sealed, bidId);
    console.log(`bid ${bidId} on auction ${auctionId}: ${envelope.length}-byte envelope (ML-KEM-1024 inside a drand time-lock), ${fmtQor(lock)} locked on the Native lane`);
    console.log(`hybrid-signed (secp256k1 + ML-DSA-87): ${txLink(tx.hash)}`);
  },

  async reveal(args) {
    const { pos } = flags(args);
    const usage = "reveal <name> <auction> <bid>";
    const [name, auctionId, bidId] = [arg(pos, 0, usage), arg(pos, 1, usage), arg(pos, 2, usage)];
    const acc = await loadAccount(name);
    const bid = JSON.parse(fs.readFileSync(bidFile(name, auctionId, bidId), "utf8")) as SealedBid;
    const escrow = need(loadDeployment(), "escrow", "");
    const tx = await sendNative(acc, [
      wasmExecute(acc.unified.cosmos, escrow, {
        self_reveal: { auction_id: Number(auctionId), bid_id: Number(bidId), opening: { price: bid.price, qty: bid.qty, salt: bid.salt } },
      }),
    ]);
    console.log(`bid ${bidId} revealed by its bidder; the issuer can no longer drop it: ${txLink(tx.hash)}`);
  },

  async settle(args) {
    const { pos, opt } = flags(args);
    const auctionId = arg(pos, 0, "settle <auction> [--issuer <n>] [--as <n>]");
    const d = loadDeployment();
    const escrow = need(d, "escrow", "");
    const house = need(d, "house", "") as Hex;
    const issuer = await loadAccount(opt.issuer ?? "issuer");
    const caller = opt.as ? await loadAccount(opt.as) : issuer;

    const { bids } = await querySmart<{ bids: Array<{ id: number; bidder: string; envelope: string; commitment: string; self_opening?: unknown }> }>(escrow, {
      bids: { auction_id: Number(auctionId), limit: 40 },
    });
    const kcs = await keysFor(d, auctionId);
    const auctionKey = kcs ? await publishedKey(kcs.address, BigInt(auctionId)) : undefined;
    const rebuilt = auctionKey ? await recoverAuctionKey(auctionKey) : undefined;
    if (rebuilt) console.log(`rebuilt the auction key from ${auctionKey!.releasedCount} released shares; anyone can do this now`);
    let peeled = 0;
    const openings = [];
    for (const b of bids) {
      let env: Uint8Array = Buffer.from(b.envelope, "base64");
      if (isTimelocked(env)) {
        // The drand round after close is public now: anyone can peel this layer.
        env = await timelockOpen(env).catch(() => new Uint8Array());
        peeled++;
      }
      const sealed = env.length === 0 ? undefined : rebuilt ? openWithAuctionKey(rebuilt, escrow, auctionId, env) : openBid(issuer, env);
      const fine = sealed && sealed.auctionId === auctionId && sealed.bidder === b.bidder;
      let o: Opening | undefined = fine ? toOpening(sealed) : undefined;
      // Never submit an opening that does not match: it would fail the whole settlement.
      if (o) {
        if (commitment(escrow, BigInt(auctionId), b.bidder, o) !== b.commitment) o = undefined;
      }
      console.log(`  bid ${b.id} from ${b.bidder}: ${o ? `${o.qty} @ ${fmtQor(o.price)}` : "could not be opened (refunded unless self-revealed)"}`);
      openings.push({ bidId: BigInt(b.id), opened: !!o, price: o?.price ?? 0n, qty: o?.qty ?? 0n, salt: (`0x${o?.salt ?? "0".repeat(64)}`) as Hex });
    }
    if (peeled) console.log(`peeled the drand time-lock of ${peeled} bid(s) with the public round after close`);

    if ("tamper" in opt) {
      // Demonstration only: lower the price of a bid its bidder has not revealed.
      // The escrow must refuse it (OpeningMismatch), and the whole transaction,
      // EVM side included, reverts. A self-revealed bid would be no test: the
      // escrow ignores the settler's opening for it and uses the bidder's own.
      const first = openings.find((o, i) => o.opened && !bids[i].self_opening);
      if (!first) throw new Error("no unrevealed opened bid to tamper with");
      first.price -= 1n;
      console.log(`tampering with bid ${first.bidId}: price lowered by 1 uqor`);
    }
    await openWindow(caller, { txs: 1, gas: 12_000_000n, blocks: 200, targets: [house, BRIDGE] });
    if ("tamper" in opt) {
      const { artifact, walletFor, publicClient } = await import("./evm.js");
      const hash = await walletFor(caller).writeContract({ address: house, abi: artifact("SealbookHouse").abi, functionName: "finalize", args: [BigInt(auctionId), openings], gas: 12_000_000n });
      const r = await publicClient.waitForTransactionReceipt({ hash });
      if (r.status !== "reverted") throw new Error(`the tampered settlement was NOT refused (status ${r.status}): ${txLink(hash)}`);
      record(d, `auction ${auctionId}: tampered settlement refused, both lanes rolled back`, hash);
      console.log(`tampered settlement: status ${r.status} (reverted means nothing moved on either lane): ${txLink(hash)}`);
      return;
    }
    const hash = await write(caller, "SealbookHouse", house, "finalize", [BigInt(auctionId), openings], 12_000_000n);
    record(d, `settle auction ${auctionId} (both lanes, one tx)`, hash);
    const a = await read<any>("SealbookHouse", house, "auctions", [BigInt(auctionId)]);
    console.log(`settled: ${a.sold} bonds at ${fmtQor(a.clearingPrice)} each, in one transaction across both lanes: ${txLink(hash)}`);
  },

  /**
   * Try to read every bid of an auction right now, as a dishonest operator
   * would. Before close the drand round does not exist, so this fails at the
   * time-lock even for us; after close it succeeds for anyone.
   */
  async peek(args) {
    const { pos } = flags(args);
    const auctionId = arg(pos, 0, "peek <auction>");
    const escrow = need(loadDeployment(), "escrow", "");
    const { bids } = await querySmart<{ bids: Array<{ id: number; envelope: string }> }>(escrow, { bids: { auction_id: Number(auctionId), limit: 40 } });
    for (const b of bids) {
      const env = Buffer.from(b.envelope, "base64");
      if (!isTimelocked(env)) {
        console.log(`  bid ${b.id}: not time-locked (placed before the time-lock layer)`);
        continue;
      }
      const round = timelockRound(env);
      const r = await timelockOpen(env).then(
        (inner) => `outer layer open (${inner.length}-byte ML-KEM envelope inside; the key shares open that)`,
        (e) => `refused: ${e instanceof Error ? e.message : e}`,
      );
      console.log(`  bid ${b.id}: time-locked to drand round ${round}: ${r}`);
    }
  },

  async reclaim(args) {
    const { pos } = flags(args);
    const usage = "reclaim <name> <auction> <bid>";
    const acc = await loadAccount(arg(pos, 0, usage));
    const escrow = need(loadDeployment(), "escrow", "");
    const tx = await sendNative(acc, [wasmExecute(acc.unified.cosmos, escrow, { reclaim: { auction_id: Number(arg(pos, 1, usage)), bid_id: Number(arg(pos, 2, usage)) } })]);
    console.log(`cash returned to ${acc.unified.cosmos}: ${txLink(tx.hash)}`);
  },

  async keys(args) {
    const { pos, opt } = flags(args);
    const d = loadDeployment();
    if (pos[0] === "deploy") {
      const acc = await loadAccount(opt.as ?? "operator");
      await openWindow(acc, { txs: 1, gas: 5_000_000n, blocks: 200 });
      const k = await deploy(acc, "SealbookKeys", [need(d, "house", "")]);
      if (d.keys && !d.keysLegacy) d.keysLegacy = d.keys;
      d.keys = k.address;
      record(d, "deploy SealbookKeys v2 (2-of-3 release; ML-DSA-87 checked on chain by pqcVerify)", k.hash);
      console.log(`SealbookKeys ${k.address}`);
      return;
    }
    if (pos[0] === "publish") {
      const auctionId = BigInt(arg(pos, 1, "keys publish <auction> [--issuer <n>] [--holders a,b,c]"));
      const issuer = await loadAccount(opt.issuer ?? "issuer");
      const names = (opt.holders ?? "issuer,operator,warden").split(",");
      const holders: KeyHolder[] = names.map((n) => {
        const h = d.holders?.[n];
        if (!h) throw new Error(`${n} has no published card: run  register ${n} --kem`);
        return { name: n, address: h.address, evm: h.evm as Hex, card: h.card };
      });
      const k = await prepareAuctionKey(auctionId, holders);
      const keysAddr = need(d, "keys", "run  keys deploy  first") as Hex;
      const fields = [auctionId, k.mlkemPublicKey, k.x25519PublicKey, k.holders, k.shareHashes, k.sealedShares] as const;
      const message = await read<Hex>("SealbookKeys", keysAddr, "publishMessage", [...fields]);
      if ("forged" in opt) {
        // Q-Day drill: the thief has the issuer's classical key (so the EVM lane
        // accepts the tx as the issuer) but not their ML-DSA-87 key.
        const { generatePqcKeypair } = await import("@qorechain/sdk");
        const { pqSign } = await import("@qorechain/qoresign");
        const forged = `0x${Buffer.from(pqSign(generatePqcKeypair().secretKey, Buffer.from(message.slice(2), "hex"))).toString("hex")}` as Hex;
        await openWindow(issuer, { txs: 1, gas: 6_000_000n, blocks: 200, targets: [keysAddr] });
        const { artifact, walletFor, publicClient } = await import("./evm.js");
        const hash = await walletFor(issuer).writeContract({ address: keysAddr, abi: artifact("SealbookKeys").abi, functionName: "publish", args: [...fields, forged], gas: 6_000_000n });
        const r = await publicClient.waitForTransactionReceipt({ hash });
        if (r.status !== "reverted") throw new Error(`a key signed by the wrong ML-DSA-87 key was ACCEPTED: ${txLink(hash)}`);
        record(d, `auction ${auctionId}: stolen classical key tries to publish its own auction key, refused by pqcVerify`, hash);
        console.log(`refused on chain: the issuer's classical key alone cannot publish a key (reverted): ${txLink(hash)}`);
        return;
      }
      const signature = pqSignHex(issuer, message);
      await openWindow(issuer, { txs: 1, gas: 6_000_000n, blocks: 200, targets: [keysAddr] });
      const hash = await write(issuer, "SealbookKeys", keysAddr, "publish", [...fields, signature], 6_000_000n);
      record(d, `publish auction ${auctionId} key (2-of-3: ${names.join(", ")}; issuer ML-DSA-87 signature checked on chain)`, hash);
      console.log(`auction ${auctionId}: bids now seal to a fresh key whose seed is split 2-of-3 between ${names.join(", ")}; the seed was never stored.`);
      console.log(`the contract checked the issuer's ML-DSA-87 signature with pqcVerify: ${txLink(hash)}`);
      return;
    }
    if (pos[0] === "release") {
      const usage = "keys release <holder> <auction>";
      const holder = await loadAccount(arg(pos, 1, usage));
      const auctionId = BigInt(arg(pos, 2, usage));
      const kc = await keysFor(d, auctionId);
      if (!kc) throw new Error("no SealbookKeys deployed");
      const keysAddr = kc.address;
      const { index, share } = await myShare(keysAddr, auctionId, holder);
      const shareHex = `0x${Buffer.from(share).toString("hex")}` as Hex;
      let hash: Hex;
      if (kc.legacy) {
        await openWindow(holder, { txs: 1, gas: 500_000n, blocks: 200, targets: [keysAddr] });
        const { walletFor, publicClient } = await import("./evm.js");
        hash = await walletFor(holder).writeContract({ address: keysAddr, abi: LEGACY_KEYS_ABI, functionName: "release", args: [auctionId, index, shareHex], gas: 500_000n });
        const r = await publicClient.waitForTransactionReceipt({ hash });
        if (r.status !== "success") throw new Error(`release reverted: ${hash}`);
      } else {
        const [, , , hashes] = await read<[Hex, Hex, Hex[], Hex[]]>("SealbookKeys", keysAddr, "keyOf", [auctionId]);
        const message = await read<Hex>("SealbookKeys", keysAddr, "releaseMessage", [auctionId, index, hashes[index]]);
        await openWindow(holder, { txs: 1, gas: 2_000_000n, blocks: 200, targets: [keysAddr] });
        hash = await write(holder, "SealbookKeys", keysAddr, "release", [auctionId, index, shareHex, pqSignHex(holder, message)], 2_000_000n);
      }
      record(d, `${holder.name} releases share ${index} of auction ${auctionId}`, hash);
      console.log(`share ${index} released by ${holder.name} (the contract only accepts it after close, and only if it matches its commitment): ${txLink(hash)}`);
      return;
    }
    throw new Error("usage: npm run sb -- keys deploy|publish|release ...");
  },

  async gov(args) {
    const { pos, opt } = flags(args);
    const expedited = "expedited" in opt;
    const d = loadDeployment();
    if (pos[0] === "store") {
      const acc = await loadAccount(opt.as ?? "operator");
      const tx = await proposeStore(acc, expedited);
      const id = eventAttr(tx, "submit_proposal", "proposal_id");
      record(d, `governance proposal ${id}: store sealbook-escrow`, tx.hash);
      console.log(`proposal ${id} submitted: ${txLink(tx.hash)}`);
      console.log("Ask the validators in #builders to vote; then: npm run sb -- gov code");
      return;
    }
    if (pos[0] === "allowlist") {
      const acc = await loadAccount(opt.as ?? "operator");
      const escrow = need(d, "escrow", "run  deploy native  first");
      const codeId = BigInt(need(d, "escrowCodeId", "run  deploy native  first"));
      const tx = await proposeAllowlist(acc, escrow, codeId, expedited);
      const id = eventAttr(tx, "submit_proposal", "proposal_id");
      record(d, `governance proposal ${id}: allowlist the escrow on the bridge`, tx.hash);
      console.log(`proposal ${id} submitted: ${txLink(tx.hash)}`);
      return;
    }
    if (pos[0] === "status") {
      const p = await proposalStatus(arg(pos, 1, "gov status <id>"));
      console.log(`${p.status}, voting ends ${p.voting_end_time}${p.failed_reason ? `, failed: ${p.failed_reason}` : ""}`);
      console.log(`tally: ${JSON.stringify(p.final_tally_result)}`);
      return;
    }
    if (pos[0] === "code") {
      const { bytes, sha256 } = wasmInfo();
      const id = await findCodeId(sha256);
      console.log(`sealbook-escrow.wasm  ${bytes.length} bytes  sha256 ${sha256}`);
      console.log(id ? `stored on chain as code ${id}` : "not stored on chain yet");
      if (id) {
        d.escrowCodeId = id;
        d.escrowCodeHash = sha256;
        saveDeployment(d);
      }
      return;
    }
    throw new Error("usage: npm run sb -- gov store|allowlist|status|code");
  },

  async status(args) {
    const { pos } = flags(args);
    const auctionId = arg(pos, 0, "status <auction>");
    const d = loadDeployment();
    const evm = await read<any>("SealbookHouse", need(d, "house", "") as Hex, "auctions", [BigInt(auctionId)]);
    const status = ["none", "open", "settled", "expired"][Number(evm.status)];
    console.log(`EVM lane    SealbookHouse ${d.house}: ${status}, supply ${evm.supply}, sold ${evm.sold}, clearing ${fmtQor(evm.clearingPrice)}`);
    if (!d.escrow) return;
    const n = await querySmart<any>(d.escrow, { auction: { auction_id: Number(auctionId) } });
    console.log(`Native lane sealbook-escrow ${d.escrow}: ${n.status}, ${n.bid_count} bids, paid to issuer ${fmtQor(BigInt(n.paid_to_issuer))}`);
    const { bids } = await querySmart<any>(d.escrow, { bids: { auction_id: Number(auctionId), limit: 40 } });
    for (const b of bids) {
      const st = typeof b.status === "string" ? b.status : Object.keys(b.status)[0];
      console.log(`  bid ${b.id}  ${b.bidder}  locked ${fmtQor(BigInt(b.locked))}  ${st}${b.status.won ? ` ${b.status.won.qty} bonds for ${fmtQor(BigInt(b.status.won.paid))}` : ""}`);
    }
  },
};

// Run as a command only when started directly (the keeper imports the commands).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd = "help", ...rest] = process.argv.slice(2);
  const run = commands[cmd];
  if (!run) {
    console.error(`unknown command "${cmd}"; try: npm run sb -- help`);
    process.exit(1);
  }
  run(rest).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}

