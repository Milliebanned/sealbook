import { useEffect, useState } from "react";
import { AuctionPage } from "./components/AuctionPage";
import { VerifyPage } from "./components/VerifyPage";
import { GetStarted, MyPage } from "./components/MyPage";
import { DrillPage } from "./components/DrillPage";
import { Landing } from "./landing/Landing";
import "./landing/landing.css";
import { evmAuctions, type EvmAuction } from "./lib/chain";
import { DEPLOYMENT, REPO, fmtQor, short } from "./lib/config";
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

function Home() {
  const [auctions, setAuctions] = useState<EvmAuction[] | null>(null);
  useEffect(() => {
    evmAuctions().then(setAuctions).catch(() => setAuctions([]));
  }, []);
  const now = Date.now() / 1000;
  return (
    <div>
      <section className="hero">
        <h1>Bonds sold by sealed bid, settled across two VMs in one transaction.</h1>
        <p>
          Sealbook is a sealed-bid issuance desk on QoreChain. The bond lives on the EVM lane, the cash on the Native lane, and one
          atomic transaction through the CrossVM bridge settles both. Built so that a stolen classical key moves nothing, even after Q-Day.
        </p>
        <div className="pillars">
          <div className="card">
            <b>Sealed with ML-KEM-1024</b>
            <p className="muted small">Bids are sealed in your browser to the issuer's registered key. A copy recorded today stays unreadable after Q-Day.</p>
          </div>
          <div className="card">
            <b>Cash under ML-DSA-87</b>
            <p className="muted small">Bid cash sits in a Native escrow that only moves with hybrid secp256k1 + ML-DSA-87 transactions.</p>
          </div>
          <div className="card">
            <b>One transaction, two lanes</b>
            <p className="muted small">Bonds are delivered on EVM while the escrow pays the issuer and refunds the rest. Either both happen or neither does.</p>
          </div>
        </div>
      </section>

      <GetStarted />

      <h2>Auctions</h2>
      {auctions === null && <p className="muted">Loading from the EVM lane…</p>}
      {auctions?.length === 0 && <p className="muted">No auctions yet.</p>}
      <div className="list">
        {auctions?.map((a) => (
          <a key={a.id} className="card auction" href={`#/a/${a.id}`}>
            <div className="row between">
              <b>Auction {a.id}</b>
              <span className={`pill ${a.status}`}>{a.status === "open" ? (now < a.closeTime ? "bidding open" : "closed") : a.status}</span>
            </div>
            <div className="muted small">
              {a.supply.toString()} bonds · min {fmtQor(a.minPrice)} · {a.status === "settled" ? `cleared at ${fmtQor(a.clearingPrice)}, ${a.sold} sold` : `closes ${new Date(a.closeTime * 1000).toLocaleString()}`}
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  const route = useRoute();
  const [wallet, setWallet] = useState<Connected | null>(null);
  const [err, setErr] = useState("");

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

  return (
    <>
      <header>
        <a href="#/" className="brand">
          Sealbook
        </a>
        <nav>
          <a href="#/app">Auctions</a>
          <a href="#/me">My bonds</a>
          <a href="#/drill">Q-Day drill</a>
          <a href="#/verify">Verify</a>
          <a href={REPO} target="_blank" rel="noreferrer">
            Code
          </a>
        </nav>
        <div>
          {wallet ? (
            <span className={`pill ${wallet.pqRegistered ? "settled" : "expired"}`} title={wallet.address}>
              {short(wallet.address, 6)} · {wallet.pqRegistered ? "ML-DSA-87 ✓" : "no PQ key"}
            </span>
          ) : (
            <button onClick={onConnect} title={qorexAvailable() ? "" : "QoreX not detected"}>
              Connect QoreX
            </button>
          )}
        </div>
      </header>
      {err && <p className="error banner">{err}</p>}
      {!DEPLOYMENT.escrow && (
        <p className="banner">
          Testnet status: the EVM contracts are live; the Native escrow is going through governance (proposal 51), so bidding opens once it is
          stored and allowlisted.
        </p>
      )}
      <main>{route.startsWith("#/verify") ? <VerifyPage /> : route.startsWith("#/me") ? <MyPage wallet={wallet} /> : route.startsWith("#/drill") ? <DrillPage /> : auctionId ? <AuctionPage id={Number(auctionId)} wallet={wallet} /> : <Home />}</main>
      <footer className="muted small">
        Sealbook · qorechain-diana testnet only · test tokens have no value · <a href={REPO}>source (MIT)</a>
      </footer>
    </>
  );
}
