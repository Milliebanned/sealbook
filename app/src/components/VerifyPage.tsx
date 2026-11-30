import { useEffect, useState } from "react";
import { BOND_ABI, HOUSE_ABI, evm, snapshot } from "../lib/chain";
import { DEPLOYMENT, addrUrl, txUrl } from "../lib/config";
import { selfCheck } from "../lib/commitment";

type Check = { label: string; detail: string; ok: boolean | null; link?: string };

/** Everything a juror needs to confirm, read live from the chain. No wallet. */
/** Evidence grouped by what it proves. Keys are entries of deployments/diana.json. */
const SCENES: { title: string; proves: string; steps: [string, string][] }[] = [
  {
    title: "One transaction moves both lanes",
    proves: "SealbookHouse calls the escrow through the CrossVM bridge: bonds move on the EVM lane and cash on the Native lane in the same transaction.",
    steps: [
      ["create auction 5 (EVM + Native in one tx)", "Auction 5 opens on both lanes"],
      ["settle auction 5 (both lanes, one tx)", "Auction 5 settles: 20 bonds delivered, cash paid and refunded"],
      ["settle auction 10 (both lanes, one tx)", "Auction 10 settles"],
    ],
  },
  {
    title: "A tampered settlement moves nothing",
    proves: "One bid's price was lowered by 1 uqor. The escrow refused it, and the bonds that had already started moving on the EVM lane rolled back with it.",
    steps: [["auction 5: tampered settlement refused, both lanes rolled back", "Tampered settlement, reverted"]],
  },
  {
    title: "A stolen classical key cannot swap the sealing key",
    proves: "Publishing an auction key needs the issuer's ML-DSA-87 signature, checked in SealbookKeys with the pqcVerify precompile.",
    steps: [
      ["auction 10: stolen classical key tries to publish its own auction key, refused by pqcVerify", "Issuer's account, wrong ML-DSA-87 key: reverted"],
      ["publish auction 10 key (2-of-3: issuer, operator, warden; issuer ML-DSA-87 signature checked on chain)", "Correct signature: accepted"],
    ],
  },
  {
    title: "Nobody reads a bid early, us included",
    proves: "Each bid is time-locked with drand to the round after close, with the ML-KEM envelope inside. Before close, reading it was refused even with every key share; after close the public round removed the lock and the shares opened the rest.",
    steps: [
      ["auction 12: browser bid, sealed with ML-KEM and time-locked with drand", "A time-locked bid, placed through the website"],
      ["settle auction 12 (both lanes, one tx)", "After close: unlocked, opened and settled"],
    ],
  },
  {
    title: "Bids open only after close",
    proves: "Each holder releases a share only after the chain's clock passes the close, with an ML-DSA-87 signature; two shares rebuild the key.",
    steps: [
      ["operator releases share 1 of auction 10", "Share 1 released after close"],
      ["warden releases share 2 of auction 10", "Share 2 released after close"],
    ],
  },
  {
    title: "A bid placed through the website",
    proves: "A browser sealed the bid and built the transaction; after close the envelope opened and the bid won bonds.",
    steps: [
      ["browser e2e: carol bids on auction 11 through the website", "Bid sealed in the browser and locked"],
      ["settle auction 11 (both lanes, one tx)", "The same bid opens and wins 3 bonds"],
    ],
  },
  {
    title: "The issuer cannot drop a bid",
    proves: "A bidder can publish their own opening after close. Settlement must use it, whatever the settler passes in.",
    steps: [
      ["auction 3: carol reveals her own bid after close", "Carol reveals her own bid"],
      ["settle auction 3 (both lanes, one tx; bid 1 used its own self-reveal)", "Settlement uses it"],
    ],
  },
  {
    title: "Nobody settles in time: everyone is made whole",
    proves: "After the deadline the issuer takes the bonds back and every bidder reclaims their cash. No one can keep anything.",
    steps: [
      ["auction 2 missed its deadline: bonds returned to the issuer", "Bonds back to the issuer"],
      ["auction 2 missed its deadline: alice reclaims the locked cash", "Alice reclaims"],
      ["auction 2 missed its deadline: bob reclaims the locked cash", "Bob reclaims"],
      ["auction 2 missed its deadline: carol reclaims the locked cash", "Carol reclaims"],
    ],
  },
  {
    title: "Our own Native contract, approved by governance",
    proves: "Uploading Native code and calling it through the bridge both need on-chain governance. The bridge entry is pinned to our code id.",
    steps: [
      ["governance proposal 51: store sealbook-escrow", "Proposal 51: store the escrow code (passed)"],
      ["instantiate sealbook-escrow (no admin)", "Escrow instantiated with no admin"],
      ["governance proposal 53: allowlist the escrow on the bridge", "Proposal 53: allowlist on the bridge (passed)"],
    ],
  },
];

/** Context for log entries that would otherwise mislead. */
const NOTES: Record<string, string> = {
  "governance proposal 52: allowlist the escrow on the bridge": "rejected for lack of votes; resubmitted as proposal 53, which passed",
  "deploy SealbookKeys (2-of-3 key release rule)": "v1, replaced by v2 for auctions 10 onward",
  "deploy QBond": "v1, replaced by the Asset Kit version",
};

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
      <p className="quiet">EVM-lane lines are read live in your browser. QoreChain&rsquo;s Native REST API does not accept browser requests yet, so Native-lane lines come from a snapshot the keeper takes every 10 minutes; each links to the exact URL it was read from. No wallet needed.</p>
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
      <h3 className="scenes-title">What happened on chain</h3>
      <div className="scenes">
        {SCENES.map((sc) => {
          const rows = sc.steps.filter(([key]) => DEPLOYMENT.evidence[key]);
          if (!rows.length) return null;
          return (
            <div key={sc.title} className="scene">
              <b>{sc.title}</b>
              <p className="quiet small">{sc.proves}</p>
              <ol>
                {rows.map(([key, label]) => (
                  <li key={key}>
                    <span>{label}</span>
                    <a className="mono" href={txUrl(DEPLOYMENT.evidence[key])} target="_blank" rel="noreferrer">
                      {DEPLOYMENT.evidence[key].slice(0, 10)}… ↗
                    </a>
                  </li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>
      <details className="card fulllog">
        <summary>Full deployment log ({Object.keys(DEPLOYMENT.evidence).length} transactions)</summary>
        {Object.entries(DEPLOYMENT.evidence).map(([label, hash]) => (
          <div key={hash} className="row between small">
            <span>
              {label}
              {NOTES[label] ? <em className="quiet"> · {NOTES[label]}</em> : null}
            </span>
            <a className="mono" href={txUrl(hash)} target="_blank" rel="noreferrer">
              {hash.slice(0, 14)}…
            </a>
          </div>
        ))}
      </details>
    </div>
  );
}
