import { useEffect, useState } from "react";
import { AuctionPage } from "./components/AuctionPage";
import { VerifyPage } from "./components/VerifyPage";
import { MyPage } from "./components/MyPage";
import { DrillPage } from "./components/DrillPage";
import { Landing } from "./landing/Landing";
import { Seal } from "./landing/Seal";
import "./landing/landing.css";
import { evmAuctions, snapshot, type EvmAuction } from "./lib/chain";
import { fmtQor, short } from "./lib/config";
import { connect, qorexAvailable, type Connected } from "./lib/wallet";

function useRoute() {
  const [hash, setHash] = useState(location.hash || "#/");
  useEffect(() => {
    const f = () => setHash(location.hash || "#/");
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return hash;
}

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function countdown(s: number) {
  if (s <= 0) return "0s";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

/** Whether governance has listed the escrow on the CrossVM bridge yet. */
function useBridgeLive() {
  const [live, setLive] = useState<boolean | null>(null);
  useEffect(() => {
    snapshot()
      .then((s) => setLive(s ? s.bridge.listed : null))
      .catch(() => setLive(null));
  }, []);
  return live;
}

function Home() {
  const now = useNow();
  const [auctions, setAuctions] = useState<EvmAuction[] | null>(null);
  useEffect(() => {
    evmAuctions().then(setAuctions).catch(() => setAuctions([]));
  }, []);

  return (
    <div className="page">
      <div className="page-head">
        <span className="eyebrow">Auctions</span>
        <h1>
          Open for sealed bids.
          <br />
          <span className="accent">Settled in one transaction.</span>
        </h1>
      </div>

      {auctions === null && <p className="quiet">Reading the EVM lane…</p>}

      {auctions?.length === 0 && (
        <div className="empty">
          <Seal size={64} spin />
          <h2>The first auction opens soon.</h2>
          <p>
            Once governance lists the escrow on the CrossVM bridge, a keeper opens a demo bond auction every few hours. Every one of them is
            settled on chain, in one transaction across both lanes.
          </p>
        </div>
      )}

      {!!auctions?.length && (
        <ol className="ledger">
          {auctions.map((a) => {
            const bidding = a.status === "open" && now < a.closeTime;
            const settling = a.status === "open" && now >= a.closeTime && now < a.deadline;
            return (
              <li key={a.id}>
                <a href={`#/a/${a.id}`}>
                  <span className="no">No. {String(a.id).padStart(2, "0")}</span>
                  <span className="what">
                    <b>Sealbook Demo Bond 2027</b>
                    <span>
                      {a.supply.toString()} bonds · from {fmtQor(a.minPrice)}
                    </span>
                  </span>
                  <span className={`state ${bidding ? "live" : a.status}`}>
                    {bidding ? "Bidding open" : settling ? "Settling" : a.status === "settled" ? "Settled" : a.status === "expired" ? "Expired" : "Closed"}
                  </span>
                  <span className="figure">
                    {bidding ? countdown(a.closeTime - now) : a.status === "settled" ? fmtQor(a.clearingPrice) : "—"}
                    <small>{bidding ? "to close" : a.status === "settled" ? `${a.sold} sold` : ""}</small>
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
      )}

      <section className="howto">
        <div>
          <span>01</span>
          <p>
            Install <b>QoreX</b> and switch it to Testnet.
          </p>
        </div>
        <div>
          <span>02</span>
          <p>
            Take free test QOR from the{" "}
            <a href="https://dashboard.qorechain.io/faucet" target="_blank" rel="noreferrer">
              faucet
            </a>
            .
          </p>
        </div>
        <div>
          <span>03</span>
          <p>
            Register your <b>ML-DSA-87</b> key in QoreX, once.
          </p>
        </div>
        <div>
          <span>04</span>
          <p>Open an auction, seal a bid, and come back after close.</p>
        </div>
      </section>
    </div>
  );
}

export default function App() {
  const route = useRoute();
  const [wallet, setWallet] = useState<Connected | null>(null);
  const [err, setErr] = useState("");
  const bridgeLive = useBridgeLive();

  async function onConnect() {
    setErr("");
    try {
      setWallet(await connect());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  const auctionId = route.match(/^#\/a\/(\d+)/)?.[1];
  const isLanding = route === "#/" || route === "#" || route === "";

  useEffect(() => {
    document.body.classList.toggle("on-landing", isLanding);
    if (!route.startsWith("#/a/")) scrollTo({ top: 0 });
  }, [isLanding, route]);

  if (isLanding) return <Landing wallet={wallet} onConnect={onConnect} connectError={err} />;

  const tab = (h: string) => (route.startsWith(h) ? "on" : "");

  return (
    <div className="app">
      <nav className="l-nav app-nav">
        <a href="#/" className="l-brand">
          <Seal size={20} /> Sealbook
        </a>
        <div className="l-links">
          <a href="#/app" className={tab("#/app") || (auctionId ? "on" : "")}>
            Auctions
          </a>
          <a href="#/me" className={tab("#/me")}>
            My bonds
          </a>
          <a href="#/drill" className={tab("#/drill")}>
            Q-Day drill
          </a>
          <a href="#/verify" className={tab("#/verify")}>
            Verify
          </a>
        </div>
        {wallet ? (
          <span className="pill-btn ghost sm connected" title={wallet.address}>
            <i className="dot-live" /> {short(wallet.address, 5)}
            <span className={wallet.pqRegistered ? "pq ok" : "pq"}>{wallet.pqRegistered ? "ML-DSA-87" : "no PQ key"}</span>
          </span>
        ) : (
          <button className="pill-btn dark sm" onClick={onConnect} title={qorexAvailable() ? "" : "QoreX not detected"}>
            Connect QoreX
          </button>
        )}
      </nav>
      {(err || bridgeLive === false) && (
        <div className="notice">
          {err ? <span className="bad">{err}</span> : <span>Settlement opens once governance lists the escrow on the CrossVM bridge (proposal 53).</span>}
        </div>
      )}
      <main className="app-main">
        {route.startsWith("#/verify") ? (
          <VerifyPage />
        ) : route.startsWith("#/me") ? (
          <MyPage wallet={wallet} />
        ) : route.startsWith("#/drill") ? (
          <DrillPage />
        ) : auctionId ? (
          <AuctionPage id={Number(auctionId)} wallet={wallet} />
        ) : (
          <Home />
        )}
      </main>
      <footer className="l-foot">
        <span>
          <Seal size={14} /> Sealbook · qorechain-diana testnet · test tokens have no value
        </span>
        <span>
          <a href="https://github.com/Milliebanned/sealbook" target="_blank" rel="noreferrer">
            Source (MIT)
          </a>
        </span>
      </footer>
    </div>
  );
}
