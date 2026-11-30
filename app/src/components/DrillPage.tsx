import { useEffect, useState } from "react";
import bundled from "../../../drill/log.json";
import { REPO, addrUrl, fmtQor } from "../lib/config";

interface Entry {
  at: string;
  victim: string;
  balanceBefore: string;
  balanceAfter: string;
  stolen: boolean;
  attempts: { attack: string; stolen: boolean; why?: string; answer: string }[];
}

/** The keeper runs the drill every three hours and publishes the log here. */
const RAW = "https://raw.githubusercontent.com/Milliebanned/sealbook/state/drill.json";

/** Plain reasons for runs logged before the log carried them. */
const WHY: Record<string, string> = {
  "Send QOR with only the classical signature": "The account has an ML-DSA-87 key on chain, so every transaction must also carry an ML-DSA-87 signature. The attacker has none.",
  "Send QOR with a forged ML-DSA-87 signature (attacker's own key)": "The ML-DSA-87 signature is checked against the key registered on chain; the attacker's own key does not match it.",
  "Open an EVM window to unlock the EVM lane": "Opening an EVM window is itself a Native transaction, so it needs the ML-DSA-87 signature too.",
  "Replace the registered ML-DSA-87 key with the attacker's": "Changing the post-quantum key of an account that has one needs a signature from the current post-quantum key.",
  "Pull locked bid cash out of the Sealbook escrow": "Every call to the escrow is a Native transaction from the account, so it needs the ML-DSA-87 signature.",
  "Send QOR on the EVM lane with the classical key": "The EVM lane refuses the account: it has no open EVM window, and only the ML-DSA-87 key can open one.",
  "Move the victim's bonds (QBond.transfer) on the EVM lane": "The EVM lane refuses the account: it has no open EVM window, and only the ML-DSA-87 key can open one.",
};

function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/** The attacker holds the victim's classical key. The log shows what it achieved. */
export function DrillPage() {
  const [log, setLog] = useState<Entry[]>(bundled as Entry[]);
  useEffect(() => {
    fetch(`${RAW}?t=${Math.floor(Date.now() / 60000)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setLog(j as Entry[]))
      .catch(() => {});
  }, []);
  const last = log[0];
  const runs = log.length;
  const attacks = log.reduce((n, e) => n + e.attempts.length, 0);
  const wins = log.reduce((n, e) => n + e.attempts.filter((a) => a.stolen).length, 0);

  return (
    <div>
      <h2>Q-Day drill: a stolen classical key moves nothing</h2>
      <p className="muted">
        On Q-Day a quantum computer recovers classical private keys from public keys. We published the classical key of a funded Sealbook
        account on purpose (<a href={`${REPO}/blob/main/drill/VICTIM.md`}>drill/VICTIM.md</a>) and an attacker bot tries everything that key
        alone can do. The chain's answers are below, unedited.
      </p>
      {last && (
        <div className="pillars">
          <div className="card">
            <b>{wins === 0 ? "0" : wins} successful attacks</b>
            <p className="muted small">
              out of {attacks} attempts in {runs} run{runs === 1 ? "" : "s"}
            </p>
          </div>
          <div className="card">
            <b>{fmtQor(last.balanceAfter)}</b>
            <p className="muted small">
              victim balance after the last run (before: {fmtQor(last.balanceBefore)})
            </p>
          </div>
          <div className="card">
            <b>
              <a href={addrUrl(last.victim)} target="_blank" rel="noreferrer">
                victim account ↗
              </a>
            </b>
            <p className="muted small">
              last run {ago(last.at)} · {new Date(last.at).toISOString().slice(0, 16).replace("T", " ")} UTC · runs every 3 hours
            </p>
          </div>
        </div>
      )}
      {last && (
        <div className="card">
          <h3>Last run</h3>
          {last.attempts.map((a) => (
            <div key={a.attack} className="check">
              <span className={`dot ${a.stolen ? "no" : "yes"}`}>{a.stolen ? "✗" : "✓"}</span>
              <div>
                <div>{a.attack}</div>
                <div className="small">{a.stolen ? "NOT STOPPED" : a.why ?? WHY[a.attack] ?? "Refused by the chain."}</div>
                <div className="muted small mono">chain's answer: {a.answer.replace(/Request body: .*/, "").replace(/^refused: /, "")}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
