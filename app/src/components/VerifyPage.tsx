import { useEffect, useState } from "react";
import { BOND_ABI, HOUSE_ABI, evm, querySmart, rest } from "../lib/chain";
import { DEPLOYMENT, REPO, addrUrl, txUrl } from "../lib/config";
import { selfCheck } from "../lib/commitment";

type Check = { label: string; detail: string; ok: boolean | null; link?: string };

/** Everything a juror needs to confirm, read live from the chain. No wallet. */
export function VerifyPage() {
  const [checks, setChecks] = useState<Check[]>([]);

  useEffect(() => {
    (async () => {
      const out: Check[] = [];
      const add = (c: Check) => {
        out.push(c);
        setChecks([...out]);
      };
      const d = DEPLOYMENT;

      add({ label: "Bid commitment computed in this browser matches the escrow's test vector", detail: "native/src/conformance.rs", ok: selfCheck() });

      if (d.escrowCodeId) {
        const code = await rest<any>(`/cosmwasm/wasm/v1/code/${d.escrowCodeId}`).catch(() => null);
        const hash = code?.code_info?.data_hash?.toLowerCase();
        add({
          label: `Escrow code ${d.escrowCodeId} on chain is the reproducible build of native/`,
          detail: `chain ${hash ?? "?"} vs build ${d.escrowCodeHash}`,
          ok: !!hash && hash === d.escrowCodeHash,
          link: REPO,
        });
      } else {
        add({ label: "Escrow code stored by governance", detail: `awaiting the vote; build sha256 ${d.escrowCodeHash ?? "?"}`, ok: null });
      }

      if (d.escrow) {
        const info = await rest<any>(`/cosmwasm/wasm/v1/contract/${d.escrow}`).catch(() => null);
        add({ label: "Escrow has no admin, so it can never be migrated", detail: `admin: "${info?.contract_info?.admin ?? "?"}"`, ok: info ? !info.contract_info.admin : false, link: addrUrl(d.escrow) });
        const cfg = await querySmart<any>(d.escrow, { config: {} }).catch(() => null);
        add({ label: "Escrow's only controller is SealbookHouse", detail: `controller ${cfg?.controller ?? "?"}`, ok: cfg?.controller === d.houseQor });
        const params = await rest<any>("/qorechain/crossvm/v1/params").catch(() => null);
        const target = `cosmwasm:${d.escrow}`;
        const listed = !!params?.bridge_allowed_targets?.includes(target);
        const pin = params?.bridge_target_pins?.find((p: any) => p.target === target);
        add({
          label: "The CrossVM bridge may call the escrow (governance allowlist)",
          detail: listed ? `listed, pinned to code ${pin?.code_id ?? "?"}` : "not listed yet",
          ok: listed ? (pin ? String(pin.code_id) === d.escrowCodeId : true) : null,
        });
      } else {
        add({ label: "Escrow instantiated", detail: "after the store proposal passes", ok: null });
      }

      if (d.house) {
        const bound = await evm.readContract({ address: d.house, abi: HOUSE_ABI, functionName: "nativeEscrow" }).catch(() => "");
        add({ label: "SealbookHouse is bound to that escrow, once and for all", detail: bound ? bound : "not bound yet", ok: d.escrow ? bound === d.escrow : null, link: addrUrl(d.house) });
      }
      if (d.keys) {
        const keysHouse = await evm.readContract({ address: d.keys, abi: [{ type: "function", name: "house", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] }] as const, functionName: "house" }).catch(() => "");
        add({
          label: "SealbookKeys reads close times from SealbookHouse, so no share can be released before the chain says bidding closed",
          detail: `house ${keysHouse}`,
          ok: !!keysHouse && keysHouse.toLowerCase() === d.house?.toLowerCase(),
          link: addrUrl(d.keys),
        });
      }
      if (d.bond && d.issuerEvm) {
        const issuerOk = await evm.readContract({ address: d.bond, abi: BOND_ABI, functionName: "canHold", args: [d.issuerEvm as `0x${string}`] });
        const randomOk = await evm.readContract({ address: d.bond, abi: BOND_ABI, functionName: "canHold", args: ["0x000000000000000000000000000000000000dEaD"] });
        add({
          label: "QBond can only be held by accounts with an ML-DSA-87 key (live pqcKeyStatus)",
          detail: `issuer: ${issuerOk ? "yes" : "no"} · account without a key: ${randomOk ? "yes" : "no"}`,
          ok: issuerOk && !randomOk,
          link: addrUrl(d.bond),
        });
      }
      if (d.issuer) {
        const kem = await rest<any>(`/qorechain/pqc/v1/kem/${d.issuer}`).catch(() => null);
        add({ label: "The issuer's ML-KEM-1024 key is in the on-chain registry", detail: d.issuer, ok: !!kem, link: addrUrl(d.issuer) });
      }
    })();
  }, []);

  return (
    <div>
      <h2>Verify it yourself</h2>
      <p className="muted">Every line below is read live from qorechain-diana in your browser. No wallet needed.</p>
      <div className="card">
        {checks.map((c) => (
          <div key={c.label} className="check">
            <span className={`dot ${c.ok === null ? "wait" : c.ok ? "yes" : "no"}`}>{c.ok === null ? "…" : c.ok ? "✓" : "✗"}</span>
            <div>
              <div>
                {c.label}
                {c.link && (
                  <>
                    {" "}
                    <a href={c.link} target="_blank" rel="noreferrer">
                      ↗
                    </a>
                  </>
                )}
              </div>
              <div className="muted small mono">{c.detail}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="card">
        <h3>Transactions on record</h3>
        {Object.entries(DEPLOYMENT.evidence).map(([label, hash]) => (
          <div key={hash} className="row between small">
            <span>{label}</span>
            <a className="mono" href={txUrl(hash)} target="_blank" rel="noreferrer">
              {hash.slice(0, 14)}…
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}
