import { useEffect, useState } from "react";
import drillLog from "../../../drill/log.json";
import { DEPLOYMENT, REPO, short } from "../lib/config";
import type { Connected } from "../lib/wallet";
import { Flow } from "./Flow";
import { HeroPreview } from "./HeroPreview";
import { LiquidCanvas } from "./LiquidCanvas";
import { Seal } from "./Seal";

interface DrillEntry {
  attempts: { attack: string; stolen: boolean }[];
}

export function Landing({ wallet, onConnect, connectError }: { wallet: Connected | null; onConnect: () => void; connectError: string }) {
  const [log, setLog] = useState<DrillEntry[]>(drillLog as DrillEntry[]);
  useEffect(() => {
    fetch("https://raw.githubusercontent.com/Milliebanned/sealbook/main/drill/log.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setLog(j))
      .catch(() => {});
  }, []);
  const attacks = log.reduce((n, e) => n + e.attempts.length, 0);
  const wins = log.reduce((n, e) => n + e.attempts.filter((a) => a.stolen).length, 0);
  const last = log[0]?.attempts ?? [];

  useEffect(() => {
    const els = document.querySelectorAll(".reveal");
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), { threshold: 0.15 });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <div className="landing">
      <nav className="l-nav">
        <a href="#/" className="l-brand">
          <Seal size={20} /> Sealbook
        </a>
        <div className="l-links">
          <a href="#how" onClick={(e) => (e.preventDefault(), document.getElementById("how")?.scrollIntoView({ behavior: "smooth" }))}>
            How it works
          </a>
          <a href="#/drill">Q-Day drill</a>
          <a href="#/verify">Verify</a>
          <a href={REPO} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
        <a className="pill-btn dark sm" href="#/app">
          Launch app
        </a>
      </nav>

      <header className="hero">
        <LiquidCanvas />
        <div className="hero-inner">
          <div className="badge reveal">
            <span>Sealbook</span>
            <Seal size={14} />
            <span className="muted">live on QoreChain testnet</span>
          </div>
          <h1 className="reveal">
            Sealed bids. One settlement.
            <br />
            <span className="accent">Safe after Q-Day.</span>
          </h1>
          <p className="sub reveal">
            Issue bonds by sealed bid. The bond lives on the EVM lane, the cash on the Native lane, and a single transaction settles both.
          </p>
          <div className="hero-actions reveal">
            <a className="pill-btn dark" href="#/app">
              Launch app <span aria-hidden="true">→</span>
            </a>
            {wallet ? (
              <span className="pill-btn ghost connected" title={wallet.address}>
                <i className="dot-live" /> {short(wallet.address, 5)} · {wallet.pqRegistered ? "ML-DSA-87 ✓" : "no PQ key yet"}
              </span>
            ) : (
              <button className="pill-btn ghost" onClick={onConnect}>
                Connect QoreX
              </button>
            )}
          </div>
          {connectError && <p className="hero-error">{connectError}</p>}
          <div className="hero-links reveal">
            <a href="#/verify">Verify on chain</a>
            <span>·</span>
            <a href="#/drill">Q-Day drill</a>
            <span>·</span>
            <a href={REPO} target="_blank" rel="noreferrer">
              Source
            </a>
          </div>
        </div>
        <div className="reveal hero-preview">
          <HeroPreview />
        </div>
      </header>

      <section className="strip reveal">
        <div>
          <b>ML-KEM-1024</b>
          <span>bids sealed in the browser</span>
        </div>
        <div>
          <b>ML-DSA-87</b>
          <span>every cash movement</span>
        </div>
        <div>
          <b>2 of 3</b>
          <span>holders to open, after close</span>
        </div>
        <div>
          <b>1 tx</b>
          <span>across EVM and Native</span>
        </div>
      </section>

      <Flow />

      <section className="drill-sec reveal">
        <div className="section-head">
          <span className="eyebrow">Q-Day drill</span>
          <h2>
            We published a private key.
            <br />
            <span className="accent">Nothing moved.</span>
          </h2>
          <p className="sub">
            On Q-Day a quantum computer recovers classical keys. So we gave one away: the secp256k1 key of a funded account. A bot attacks it with
            everything that key can do, every six hours.
          </p>
        </div>
        <div className="drill-grid">
          <div className="score">
            <div className="big">
              {wins}
              <small>/{attacks}</small>
            </div>
            <span>attacks succeeded</span>
            <a href="#/drill" className="pill-btn ghost sm">
              Read the log
            </a>
          </div>
          <div className="terminal">
            <div className="t-bar">
              <i />
              <i />
              <i />
              <span>attacker@q-day</span>
            </div>
            {last.map((a, i) => (
              <div className="t-line" key={a.attack} style={{ animationDelay: `${i * 0.25}s` }}>
                <span className="t-cmd">$ {a.attack.toLowerCase()}</span>
                <span className={a.stolen ? "t-bad" : "t-ok"}>{a.stolen ? "accepted" : "refused by the chain"}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="verify-sec reveal">
        <div className="section-head">
          <span className="eyebrow">Verify, don't trust</span>
          <h2>
            Every claim is on chain.
            <br />
            <span className="accent">Check it without a wallet.</span>
          </h2>
        </div>
        <div className="cards">
          <a className="card3d" href="#/verify">
            <span className="k">Governance</span>
            <b>Code 867 is our build</b>
            <p>The Native escrow was stored by proposal 51. Its on-chain checksum equals a reproducible build of the repo.</p>
          </a>
          <a className="card3d" href="#/verify">
            <span className="k">No admin</span>
            <b>Nobody can change it</b>
            <p>The escrow has no admin and one controller: SealbookHouse. Cash only goes to the issuer payout or back to the bidder.</p>
          </a>
          <a className="card3d" href="#/verify">
            <span className="k">2 of 3</span>
            <b>Bids stay sealed until close</b>
            <p>SealbookKeys only accepts a key share after the chain's clock passes the close, and only if it matches its commitment.</p>
          </a>
          <a className="card3d" href="#/verify">
            <span className="k">Asset Kit</span>
            <b>Only post-quantum holders</b>
            <p>QBond asks QoreChain's hybrid-holder guard: ML-DSA-87 key with proof of possession, or no bonds. It fails closed.</p>
          </a>
        </div>
      </section>

      <section className="final reveal">
        <Seal size={56} spin />
        <h2>
          Bid before Q-Day.
          <br />
          <span className="accent">Settle after it.</span>
        </h2>
        <div className="hero-actions">
          <a className="pill-btn dark" href="#/app">
            Launch app <span aria-hidden="true">→</span>
          </a>
          <a className="pill-btn ghost" href={REPO} target="_blank" rel="noreferrer">
            Read the code
          </a>
        </div>
      </section>

      <footer className="l-foot">
        <span>
          <Seal size={14} /> Sealbook · qorechain-diana testnet · test tokens have no value
        </span>
        <span className="mono">{DEPLOYMENT.escrow ? short(DEPLOYMENT.escrow, 8) : ""}</span>
      </footer>
    </div>
  );
}
