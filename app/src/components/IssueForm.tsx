import { useEffect, useState } from "react";
import { txUrl } from "../lib/config";
import { relayInfo, relayIssue, type RelayInfo } from "../lib/relay";

/**
 * The issuer's side, without a wallet: a test-only demo issuer ("desk")
 * opens a real auction on both lanes and publishes its sealing key, signed
 * with its ML-DSA-87 key and checked on chain. QoreX cannot send EVM
 * transactions from a page yet, so this is the browser path to issuing.
 */
export function IssueForm() {
  const [relay, setRelay] = useState<RelayInfo | null | undefined>(undefined);
  const [supply, setSupply] = useState("20");
  const [min, setMin] = useState("0.1");
  const [closeIn, setCloseIn] = useState("5");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ id: number; tx: string } | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    relayInfo().then(setRelay);
  }, []);
  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    const t = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(t);
  }, [busy]);

  if (relay === undefined) return null;
  if (relay === null)
    return (
      <p className="quiet small relay-down">
        The no-wallet demo relay did not answer. Reload in a minute; meanwhile auctions still open every few hours, and you can bid with QoreX.
      </p>
    );

  async function issue() {
    setError("");
    setDone(null);
    setBusy(true);
    try {
      const r = await relayIssue(Number(supply), Math.round(Number(min) * 1e6), Number(closeIn));
      setDone({ id: r.auctionId, tx: r.createTx });
      setTimeout(() => (location.hash = `#/a/${r.auctionId}`), 1800);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="issue">
      <div>
        <b>Issue a demo series</b>
        <p className="quiet small">
          Be the issuer: a demo issuer account opens a real auction on both lanes for you and publishes its sealing key, signed with ML-DSA-87.
          Then bid on it, without a wallet, and watch it settle a few minutes after close.
        </p>
      </div>
      <div className="issue-fields">
        <label>
          Bonds
          <input inputMode="numeric" value={supply} onChange={(e) => setSupply(e.target.value)} />
        </label>
        <label>
          Minimum (QOR)
          <input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} />
        </label>
        <label>
          Bidding closes in (min)
          <input inputMode="numeric" value={closeIn} onChange={(e) => setCloseIn(e.target.value)} />
        </label>
        <button className="primary" onClick={issue} disabled={busy}>
          {busy ? `Opening on both lanes… ${elapsed}s` : "Issue"}
        </button>
      </div>
      {busy && <p className="quiet small">About 35 seconds: one EVM transaction opens the auction on both lanes, then the sealing key is published.</p>}
      {error && <p className="error">{error}</p>}
      {done && (
        <p className="ok">
          Auction {done.id} is open:{" "}
          <a href={txUrl(done.tx)} target="_blank" rel="noreferrer">
            one transaction, both lanes ↗
          </a>
          . Taking you there…
        </p>
      )}
    </section>
  );
}
