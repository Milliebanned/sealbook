/**
 * Writes app/public/state.json: what the web app needs from the Native lane,
 * read from the REST API (which sends no CORS headers, so browsers cannot
 * read it directly). Every value carries the REST path it came from, so a
 * reader can open the same URL and check it.
 *
 *   npm run snapshot
 */
import fs from "node:fs";
import path from "node:path";
import { NET, REPO } from "./config.js";
import { getJson, querySmart } from "./native.js";
import { loadDeployment } from "./state.js";
import { publicClient, read } from "./evm.js";
import { parseAbiItem, type Hex } from "viem";

const PUBLISHED = "https://raw.githubusercontent.com/Milliebanned/sealbook/state/state.json";

interface TxIndex {
  /** Last EVM block whose SealbookHouse events are in `auctions`. */
  scannedTo: number;
  auctions: Record<string, { created?: string; settled?: string; expired?: string }>;
}

const EVENTS = [
  parseAbiItem("event AuctionCreated(uint256 indexed id, address indexed issuer, address indexed bond, uint128 supply, uint128 minPrice, uint64 closeTime, uint64 deadline, string issuerPayout)"),
  parseAbiItem("event AuctionSettled(uint256 indexed id, uint128 clearingPrice, uint128 sold, uint256 winners)"),
  parseAbiItem("event AuctionExpired(uint256 indexed id)"),
];

/**
 * The transaction behind every auction's creation, settlement or expiry,
 * kept across snapshots: each run scans only the blocks since the last one
 * (the EVM endpoint allows 10,000 blocks per log query).
 */
async function txIndex(house: Hex, previous: TxIndex | undefined, deployTx: string | undefined): Promise<TxIndex> {
  const index: TxIndex = previous ?? { scannedTo: 0, auctions: {} };
  if (!index.scannedTo && deployTx) {
    const r = await publicClient.getTransactionReceipt({ hash: deployTx as Hex });
    index.scannedTo = Number(r.blockNumber) - 1;
  }
  const latest = Number(await publicClient.getBlockNumber());
  for (let i = 0; i < 80 && index.scannedTo < latest; i++) {
    const from = index.scannedTo + 1;
    const to = Math.min(latest, from + 9_999);
    const logs = await publicClient.getLogs({ address: house, events: EVENTS, fromBlock: BigInt(from), toBlock: BigInt(to) });
    for (const l of logs) {
      const id = String((l.args as { id: bigint }).id);
      const e = (index.auctions[id] ??= {});
      if (l.eventName === "AuctionCreated") e.created = l.transactionHash;
      if (l.eventName === "AuctionSettled") e.settled = l.transactionHash;
      if (l.eventName === "AuctionExpired") e.expired = l.transactionHash;
    }
    index.scannedTo = to;
  }
  return index;
}

const OUT = path.join(REPO, "app", "public", "state.json");

async function main() {
  const d = loadDeployment();
  const sources: Record<string, string> = {};
  const src = (k: string, p: string) => {
    sources[k] = `${NET.rest}${p}`;
    return p;
  };

  const params = await getJson<{ bridge_allowed_targets: string[]; bridge_target_pins: { target: string; code_id: string; history_len: string }[] }>(
    src("crossvm", "/qorechain/crossvm/v1/params"),
  );
  const target = d.escrow ? `cosmwasm:${d.escrow}` : "";
  const pin = params?.bridge_target_pins.find((p) => p.target === target);

  const code = d.escrowCodeId ? await getJson<any>(src("code", `/cosmwasm/wasm/v1/code/${d.escrowCodeId}`)) : null;
  const info = d.escrow ? await getJson<any>(src("contract", `/cosmwasm/wasm/v1/contract/${d.escrow}`)) : null;
  const config = d.escrow ? await querySmart<any>(d.escrow, { config: {} }).catch(() => null) : null;
  const kem = d.issuer ? await getJson<any>(src("issuerKem", `/qorechain/pqc/v1/kem/${d.issuer}`)) : null;

  const previous = await fetch(`${PUBLISHED}?t=${Date.now()}`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((j) => j ?? (fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null));
  const txs = d.house ? await txIndex(d.house as Hex, previous?.txs, d.evidence?.["deploy SealbookHouse"]).catch((e) => {
    console.error(`tx index: ${e instanceof Error ? e.message : e}`);
    return previous?.txs ?? null;
  }) : null;

  const auctions: Record<string, { auction: unknown; bids: unknown[] }> = {};
  if (d.escrow && d.house) {
    const count = Number(await read<bigint>("SealbookHouse", d.house as Hex, "auctionCount"));
    for (let id = 1; id <= count; id++) {
      const auction = await querySmart<any>(d.escrow, { auction: { auction_id: id } }).catch(() => null);
      if (!auction) continue;
      const bids: unknown[] = [];
      let after: number | undefined;
      for (;;) {
        const page = await querySmart<{ bids: { id: number }[] }>(d.escrow, { bids: { auction_id: id, start_after: after, limit: 40 } });
        bids.push(...page.bids);
        if (page.bids.length < 40) break;
        after = page.bids[page.bids.length - 1].id;
      }
      auctions[id] = { auction, bids };
    }
  }

  const state = {
    at: new Date().toISOString(),
    chainId: NET.chainId,
    escrow: d.escrow ?? null,
    bridge: { listed: !!params?.bridge_allowed_targets.includes(target), pin: pin ?? null },
    code: code ? { id: d.escrowCodeId, dataHash: String(code.code_info?.data_hash ?? "").toLowerCase() } : null,
    contract: info ? { admin: info.contract_info?.admin ?? "", codeId: info.contract_info?.code_id, label: info.contract_info?.label } : null,
    config,
    issuerKem: kem ? { registered: true } : { registered: false },
    auctions,
    txs,
    sources,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(state, null, 1) + "\n");
  console.log(`state.json: ${Object.keys(auctions).length} auction(s), bridge listed: ${state.bridge.listed}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
