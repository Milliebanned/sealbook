import { useEffect, useState } from "react";
import { BOND_ABI, HOUSE_ABI, evm, snapshot } from "../lib/chain";
import { DEPLOYMENT, addrUrl, txUrl } from "../lib/config";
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

      const snap = await snapshot();
      const age = snap ? Math.max(0, Math.round((Date.now() - Date.parse(snap.at)) / 60000)) : null;
      const asOf = age === null ? "" : ` · Native lane read ${age} min ago`;
      if (!snap) {
        add({ label: "Native lane facts", detail: "the snapshot could not be loaded", ok: null });
      } else {
        add({
          label: `Escrow code ${snap.code?.id ?? "?"} on chain is the reproducible build of native/`,
          detail: `chain ${snap.code?.dataHash ?? "?"} = build ${d.escrowCodeHash}${asOf}`,
          ok: !!snap.code && snap.code.dataHash === d.escrowCodeHash,
          link: snap.sources.code,
        });
        add({ label: "Escrow has no admin, so it can never be migrated", detail: `admin: "${snap.contract?.admin ?? "?"}"${asOf}`, ok: snap.contract ? snap.contract.admin === "" : false, link: snap.sources.contract });
        add({ label: "Escrow's only controller is SealbookHouse", detail: `controller ${snap.config?.controller ?? "?"}${asOf}`, ok: snap.config?.controller === d.houseQor, link: snap.sources.contract });
        add({
          label: "The CrossVM bridge may call the escrow (governance allowlist)",
          detail: snap.bridge.listed ? `listed, pinned to code ${snap.bridge.pin?.code_id ?? "?"}${asOf}` : `not listed yet: proposal 53 is in voting${asOf}`,
          ok: snap.bridge.listed ? (snap.bridge.pin ? snap.bridge.pin.code_id === d.escrowCodeId : true) : null,
          link: snap.sources.crossvm,
        });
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
      const forged = Object.entries(d.evidence ?? {}).find(([k]) => k.includes("refused by pqcVerify"));
      if (d.keys && forged) {
        const r = await evm.getTransactionReceipt({ hash: forged[1] as `0x${string}` }).catch(() => null);
        add({
          label: "Publishing an auction key needs the issuer's ML-DSA-87 signature, checked on chain by pqcVerify: a stolen classical key alone was refused",
          detail: r ? `forged publish ${r.status === "reverted" ? "reverted" : r.status} in block ${r.blockNumber}` : "receipt not found",
          ok: r ? r.status === "reverted" : null,
          link: txUrl(forged[1]),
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
      if (d.issuer && snap) {
        add({ label: "The issuer's ML-KEM-1024 key is in the on-chain registry", detail: d.issuer, ok: snap.issuerKem.registered, link: snap.sources.issuerKem });
      }
    })();
  }, []);

  return (
    <div>
      <h2>Verify it yourself</h2>
      <p className="quiet">EVM-lane lines are read live in your browser. QoreChain&rsquo;s Native REST API does not accept browser requests yet, so Native-lane lines come from a snapshot the keeper takes every 15 minutes; each links to the exact URL it was read from. No wallet needed.</p>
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
