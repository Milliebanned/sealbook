import { useEffect, useState } from "react";
import bundled from "../../../drill/log.json";
import { REPO, addrUrl, fmtQor } from "../lib/config";

interface Entry {
  at: string;
  victim: string;
  balanceBefore: string;
  balanceAfter: string;
  stolen: boolean;
  attempts: { attack: string; stolen: boolean; answer: string }[];
}

const RAW = "https://raw.githubusercontent.com/Milliebanned/sealbook/main/drill/log.json";

/** The attacker holds the victim's classical key. The log shows what it achieved. */
export function DrillPage() {
  const [log, setLog] = useState<Entry[]>(bundled as Entry[]);
  useEffect(() => {
    fetch(RAW, { cache: "no-store" })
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
            <p className="muted small">last run {new Date(last.at).toLocaleString()}</p>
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
                <div className="muted small mono">{a.answer.replace(/Request body: .*/, "")}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
