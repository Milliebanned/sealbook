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
import { read } from "./evm.js";
import type { Hex } from "viem";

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
