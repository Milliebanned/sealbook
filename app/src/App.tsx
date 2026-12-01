import { useEffect, useState } from "react";
import { AuctionPage } from "./components/AuctionPage";
import { VerifyPage } from "./components/VerifyPage";
import { MyPage } from "./components/MyPage";
import { DrillPage } from "./components/DrillPage";
import { IssueForm } from "./components/IssueForm";
import { Landing } from "./landing/Landing";
import { Seal } from "./landing/Seal";
import "./landing/landing.css";
import { bondInfo, evmAuctions, snapshot, type EvmAuction, type Snapshot } from "./lib/chain";
import { DEPLOYMENT, fmtQor, short } from "./lib/config";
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

type Filter = "all" | "live" | "settled";

function Home() {
  const now = useNow();
  const [auctions, setAuctions] = useState<EvmAuction[] | null>(null);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [bond, setBond] = useState<{ name: string; symbol: string; faceValue: bigint; maturity: number } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  useEffect(() => {
    evmAuctions().then(setAuctions).catch(() => setAuctions([]));
    snapshot().then(setSnap).catch(() => {});
    if (DEPLOYMENT.bond) bondInfo(DEPLOYMENT.bond).then(setBond).catch(() => {});
  }, []);

  const phase = (a: EvmAuction) =>
    a.status === "open" && now < a.closeTime
      ? "bidding"
      : a.status === "open" && now < a.deadline
        ? "settling"
        : a.status === "settled"
          ? "settled"
          : "refunded";
  const shown = (auctions ?? []).filter((a) => filter === "all" || (filter === "live" ? ["bidding", "settling"].includes(phase(a)) : phase(a) === "settled"));
  const settled = (auctions ?? []).filter((a) => a.status === "settled");
  const delivered = settled.reduce((n, a) => n + a.sold, 0n);

  return (
    <div className="page">
      <div className="page-head">
        <span className="eyebrow">Auctions</span>
        <h1>
          Open for sealed bids.
          <br />
          <span className="accent">Settled in one transaction.</span>
        </h1>
        <p className="quiet lede">
          Every auction sells the same test bond, {bond ? <b>{bond.name}</b> : "the Sealbook demo bond"}
          {bond ? ` (${bond.symbol}, face ${fmtQor(bond.faceValue)}, matures ${new Date(bond.maturity * 1000).toISOString().slice(0, 10)})` : ""}. Prices
          are per bond, in test QOR. {settled.length} auctions settled so far, {delivered.toString()} bonds delivered.
        </p>
      </div>

      <IssueForm />

      <div className="viewer filters">
        {(["all", "live", "settled"] as Filter[]).map((f) => (
          <button key={f} className={`chip ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)}>
            {f === "all" ? "All" : f === "live" ? "Live now" : "Settled"}
          </button>
        ))}
      </div>

      {auctions === null && <p className="quiet">Reading the EVM lane…</p>}

      {auctions?.length === 0 && (
        <div className="empty">
          <Seal size={64} spin />
          <h2>The first auction opens soon.</h2>
          <p>A keeper opens a demo bond auction every few hours, and settles each one on chain, in one transaction across both lanes.</p>
        </div>
      )}

      {!!shown.length && (
        <ol className="ledger">
          {shown.map((a) => {
            const p = phase(a);
            const nat = snap?.auctions[a.id]?.auction;
            const tx = snap?.txs?.auctions[a.id];
            return (
              <li key={a.id}>
                <a href={`#/a/${a.id}`}>
                  <span className="no">No. {String(a.id).padStart(2, "0")}</span>
                  <span className="what">
                    <b>Series {a.id}</b>
                    <span>
                      {a.supply.toString()} bonds · min {fmtQor(a.minPrice)} · {nat ? `${nat.bid_count} sealed bid${nat.bid_count === 1 ? "" : "s"}` : "bids on the Native lane"}
                    </span>
                  </span>
                  <span className={`state ${p === "bidding" ? "live" : p === "refunded" ? "quietstate" : p}`}>
                    {p === "bidding" ? "Bidding open" : p === "settling" ? "Closed · settling" : p === "settled" ? "Settled" : "Not settled in time · all refunded"}
                  </span>
                  <span className="figure">
                    {p === "bidding" ? countdown(a.closeTime - now) : p === "settled" ? fmtQor(a.clearingPrice) : "—"}
                    <small>
                      {p === "bidding"
                        ? "to close"
                        : p === "settled"
                          ? `per bond · ${a.sold} of ${a.supply} sold${tx?.settled ? " · 1 tx" : ""}`
                          : p === "settling"
                            ? "opening the bids"
                            : "bonds and cash returned"}
                    </small>
                  </span>
                </a>
              </li>
            );
          })}
        </ol>
      )}
      {auctions && !!auctions.length && !shown.length && <p className="quiet">Nothing here right now. The keeper opens a new auction when none is taking bids.</p>}
      {(auctions ?? []).some((a) => phase(a) === "refunded") && (
        <p className="quiet small note">
          "Not settled in time" auctions are part of the design, not failures of it: when nobody settles before the deadline, the issuer takes the
          bonds back and every bidder reclaims their cash. Auctions 1 and 2 went that way while we were setting up the keeper; auction 4 was
          left to expire on purpose, to prove the refund path.
        </p>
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
  // Plain anchors (#faq, #how) belong to the landing page; app routes start with "#/".
  const isLanding = route === "#/" || route === "#" || route === "" || !route.startsWith("#/");

  useEffect(() => {
    document.body.classList.toggle("on-landing", isLanding);
    if (isLanding && route.length > 1 && !route.startsWith("#/")) {
      setTimeout(() => document.getElementById(route.slice(1))?.scrollIntoView(), 300);
    } else if (!route.startsWith("#/a/")) scrollTo({ top: 0 });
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
