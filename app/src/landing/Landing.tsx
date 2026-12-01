import { lazy, Suspense, useEffect, useState } from "react";
import { evmAuctions, type EvmAuction } from "../lib/chain";
import { REPO, short } from "../lib/config";
import type { Connected } from "../lib/wallet";
import { LiquidCanvas } from "./LiquidCanvas";
import { Seal } from "./Seal";
import { ProofStrip } from "./ProofStrip";
import { Faq } from "./Faq";
import { qorexAvailable } from "../lib/wallet";
import { QOREX_DOWNLOAD_URLS } from "@qorechain/qorex-types";

// The 3D story pulls in three.js; load it after the hero is on screen.
const ScrollStory = lazy(() => import("./ScrollStory").then((m) => ({ default: m.ScrollStory })));

/** The auction taking bids right now, if any, for the hero badge. */
function useLiveAuction() {
  const [a, setA] = useState<EvmAuction | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    evmAuctions()
      .then((list) => setA(list.find((x) => x.status === "open" && x.closeTime > Date.now() / 1000) ?? null))
      .catch(() => {});
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return a && a.closeTime > now ? { id: a.id, left: a.closeTime - now } : null;
}

const left = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`);

export function Landing({ wallet, onConnect, connectError }: { wallet: Connected | null; onConnect: () => void; connectError: string }) {
  const live = useLiveAuction();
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
          {live ? (
            <a className="badge reveal live" href={`#/a/${live.id}`}>
              <i className="dot-live" />
              <span className="wide">Auction {live.id} is taking sealed bids</span>
              <span className="narrow">Auction {live.id} · bidding</span>
              <Seal size={14} />
              <span className="muted">
                <span className="wide">closes in </span>
                {left(live.left)} →
              </span>
            </a>
          ) : (
            <div className="badge reveal">
              <span>Sealbook</span>
              <Seal size={14} />
              <span className="muted">live on QoreChain testnet</span>
            </div>
          )}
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
            ) : qorexAvailable() ? (
              <button className="pill-btn ghost" onClick={onConnect}>
                Connect QoreX
              </button>
            ) : (
              <a className="pill-btn ghost" href="#/verify">
                Verify it yourself
              </a>
            )}
          </div>
          {connectError && <p className="hero-error">{connectError}</p>}
          {!wallet && !qorexAvailable() && (
            <p className="hero-note">
              Looking needs no wallet. To bid, get{" "}
              <a href={QOREX_DOWNLOAD_URLS.chrome} target="_blank" rel="noreferrer">
                QoreX
              </a>{" "}
              and switch it to Testnet.
            </p>
          )}
        </div>
        <ProofStrip />
      </header>

      <Suspense fallback={<div className="story" />}>
        <ScrollStory />
      </Suspense>

      <Faq />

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
