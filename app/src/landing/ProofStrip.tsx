import { useEffect, useState } from "react";
import { evmAuctions, snapshot } from "../lib/chain";
import { DEPLOYMENT, short, txUrl } from "../lib/config";

interface Proof {
  settled: number;
  bonds: bigint;
  bids: number;
  attacks: number;
  refused: number;
  lastSettle?: { id: number; tx: string };
}

const DRILL = "https://raw.githubusercontent.com/Milliebanned/sealbook/state/drill.json";
const TAMPER = "auction 5: tampered settlement refused, both lanes rolled back";
const FORGED = "auction 10: stolen classical key tries to publish its own auction key, refused by pqcVerify";

/** Live numbers from the chain, and the transactions that prove the claims, under the hero. */
export function ProofStrip() {
  const [p, setP] = useState<Proof | null>(null);
  useEffect(() => {
    (async () => {
      const [auctions, snap, drill] = await Promise.all([
        evmAuctions().catch(() => []),
        snapshot().catch(() => null),
        fetch(`${DRILL}?t=${Math.floor(Date.now() / 60000)}`, { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => []),
      ]);
      const settled = auctions.filter((a) => a.status === "settled");
      // The newest settlement already in the Native-lane copy (it can lag a few minutes).
      const latest = settled.find((a) => snap?.txs?.auctions[a.id]?.settled);
      const tx = latest ? snap?.txs?.auctions[latest.id]?.settled : undefined;
      const runs = drill as { attempts: { stolen: boolean }[] }[];
      setP({
        settled: settled.length,
        bonds: settled.reduce((n, a) => n + a.sold, 0n),
        bids: Object.values(snap?.auctions ?? {}).reduce((n, a) => n + a.auction.bid_count, 0),
        attacks: runs.reduce((n, r) => n + r.attempts.length, 0),
        refused: runs.reduce((n, r) => n + r.attempts.filter((a) => !a.stolen).length, 0),
        lastSettle: latest && tx ? { id: latest.id, tx } : undefined,
      });
    })();
  }, []);

  const n = (v: number | bigint | undefined) => (p ? String(v) : "…");
  const ev = DEPLOYMENT.evidence;
  return (
    <section className="proof" aria-label="Live on the QoreChain testnet">
      <div className="proof-figures">
        <div>
          <b>{n(p?.settled)}</b>
          <span>auctions settled, each in one transaction</span>
        </div>
        <div>
          <b>{n(p?.bonds)}</b>
          <span>bonds delivered on the EVM lane</span>
        </div>
        <div>
          <b>{n(p?.bids)}</b>
          <span>bids sealed, cash locked on the Native lane</span>
        </div>
        <div>
          <b>{p ? `${p.refused} / ${p.attacks}` : "…"}</b>
          <span>stolen-key attacks refused</span>
        </div>
      </div>
      <div className="proof-links">
        {p?.lastSettle && (
          <a href={txUrl(p.lastSettle.tx)} target="_blank" rel="noreferrer">
            <i className="ok" /> Latest settlement, auction {p.lastSettle.id}: both lanes, one tx <span className="mono">{short(p.lastSettle.tx, 6)} ↗</span>
          </a>
        )}
        {ev[TAMPER] && (
          <a href={txUrl(ev[TAMPER])} target="_blank" rel="noreferrer">
            <i className="no" /> A settlement with one bid altered by 1 uqor: refused, nothing moved <span className="mono">{short(ev[TAMPER], 6)} ↗</span>
          </a>
        )}
        {ev[FORGED] && (
          <a href={txUrl(ev[FORGED])} target="_blank" rel="noreferrer">
            <i className="no" /> A stolen classical key swapping the sealing key: refused by pqcVerify <span className="mono">{short(ev[FORGED], 6)} ↗</span>
          </a>
        )}
        <a href="#/verify">
          <i className="ok" /> Check everything yourself, no wallet needed →
        </a>
      </div>
    </section>
  );
}
