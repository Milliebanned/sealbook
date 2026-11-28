import { lazy, Suspense } from "react";
import { REPO, short } from "../lib/config";
import type { Connected } from "../lib/wallet";
import { LiquidCanvas } from "./LiquidCanvas";
import { Seal } from "./Seal";

// The 3D story pulls in three.js; load it after the hero is on screen.
const ScrollStory = lazy(() => import("./ScrollStory").then((m) => ({ default: m.ScrollStory })));

export function Landing({ wallet, onConnect, connectError }: { wallet: Connected | null; onConnect: () => void; connectError: string }) {
  return (
    <div className={`landing ${new URLSearchParams(location.search).has("story") ? "story-pinned" : ""}`}>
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
        </div>
        <div className="scroll-cue" aria-hidden="true">
          <span>scroll</span>
          <i />
        </div>
      </header>

      <Suspense fallback={<div className="story" />}>
        <ScrollStory />
      </Suspense>

      <footer className="l-foot">
        <span>
          <Seal size={14} /> Sealbook · qorechain-diana testnet · test tokens have no value
        </span>
        <span>
          <a href="#/verify">Verify</a> · <a href="#/drill">Q-Day drill</a> · <a href={REPO}>Source</a>
        </span>
      </footer>
    </div>
  );
}
