import { useCallback, useEffect, useState } from "react";
import {
  auctionKey,
  type AuctionKey,
  bondInfo,
  evmAuction,
  nativeAuction,
  nativeBids,
  statusLabel,
  type EvmAuction,
  type NativeAuction,
  type NativeBid,
} from "../lib/chain";
import { DEPLOYMENT, addrUrl, fmtQor, short } from "../lib/config";
import { myBids } from "../lib/mybids";
import { executeEscrow, type Connected } from "../lib/wallet";
import { BidForm } from "./BidForm";
import { Seal } from "../landing/Seal";

const when = (t: number) => new Date(t * 1000).toLocaleString();

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function countdown(s: number) {
  if (s <= 0) return "0s";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}

export function AuctionPage({ id, wallet }: { id: number; wallet: Connected | null }) {
  const now = useNow();
  const [evm, setEvm] = useState<EvmAuction | null>(null);
  const [nat, setNat] = useState<NativeAuction | null>(null);
  const [bids, setBids] = useState<NativeBid[]>([]);
  const [bond, setBond] = useState<{ name: string; symbol: string; faceValue: bigint } | null>(null);
  const [msg, setMsg] = useState("");
  const [key, setKey] = useState<AuctionKey | null>(null);

  const load = useCallback(async () => {
    const e = await evmAuction(id);
    setEvm(e);
    if (e.bond && e.status !== "none") bondInfo(e.bond as `0x${string}`).then(setBond).catch(() => {});
    setNat(await nativeAuction(id));
    setBids(await nativeBids(id).catch(() => []));
    setKey(await auctionKey(id).catch(() => null));
  }, [id]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  if (!evm) return <p className="quiet page">Reading auction {id} from the EVM lane…</p>;
  if (evm.status === "none") return <p className="quiet page">Auction {id} does not exist.</p>;

  const open = evm.status === "open";
  const bidding = open && now < evm.closeTime;
  const settling = open && now >= evm.closeTime && now < evm.deadline;
  const expired = open && now >= evm.deadline;
  const mine = wallet ? myBids(wallet.address, String(id)) : [];

  async function act(label: string, msg: unknown) {
    setMsg("");
    try {
      const r = await executeEscrow(wallet!.address, DEPLOYMENT.escrow!, msg);
      setMsg(`${label}: ${r.txHash.slice(0, 12)}… (QoreX shield: ${r.shield})`);
      load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  const locked = bids.reduce((t, b) => t + (b.status === "locked" ? BigInt(b.locked) : 0n), 0n);
  const state = bidding ? "Bidding open" : settling ? "Closed · awaiting settlement" : expired ? "Missed deadline" : evm.status === "settled" ? "Settled" : evm.status;

  return (
    <div className="page lot">
      <a href="#/app" className="back">
        ← All auctions
      </a>
      <div className="lot-head">
        <span className="eyebrow">No. {String(id).padStart(2, "0")}</span>
        <h1>{bond ? bond.name : "Sealbook bond"}</h1>
        <div className="lot-state">
          <span className={`state ${bidding ? "live" : evm.status}`}>{state}</span>
          {bidding && <span>closes in {countdown(evm.closeTime - now)}</span>}
          {settling && <span>settle by {countdown(evm.deadline - now)}</span>}
        </div>
      </div>

      <div className="figures">
        <div>
          <b>{evm.supply.toString()}</b>
          <span>bonds offered</span>
        </div>
        <div>
          <b>{fmtQor(evm.minPrice)}</b>
          <span>minimum per bond</span>
        </div>
        <div>
          <b>{nat ? nat.bid_count : "—"}</b>
          <span>sealed bids</span>
        </div>
        <div>
          <b>{evm.status === "settled" ? fmtQor(evm.clearingPrice) : fmtQor(locked)}</b>
          <span>{evm.status === "settled" ? `clearing price · ${evm.sold} sold` : "cash locked, ML-DSA-87"}</span>
        </div>
      </div>

      <div className="split">
        <div className="side evm">
          <span className="tag">EVM lane</span>
          <h3>SealbookHouse</h3>
          <p>Holds the bonds until settlement, then delivers them to each winner's own account.</p>
          <dl>
            <dt>Bond</dt>
            <dd>{bond ? `${bond.symbol} · face ${fmtQor(bond.faceValue)}` : "—"}</dd>
            <dt>Bidding closes</dt>
            <dd>{when(evm.closeTime)}</dd>
            <dt>Settle by</dt>
            <dd>{when(evm.deadline)}</dd>
          </dl>
        </div>
        <div className="spine">
          <i />
          <Seal size={34} spin />
          <small>one transaction</small>
          <i />
        </div>
        <div className="side native">
          <span className="tag">Native lane</span>
          <h3>sealbook-escrow</h3>
          <p>Holds every bid's cash. Only hybrid ML-DSA-87 transactions move it, to the issuer or back to the bidder.</p>
          <dl>
            <dt>Status</dt>
            <dd>{nat ? nat.status : "awaiting the bridge"}</dd>
            <dt>Issuer payout</dt>
            <dd>
              {nat ? (
                <a href={addrUrl(nat.issuer_payout)} target="_blank" rel="noreferrer">
                  {short(nat.issuer_payout)}
                </a>
              ) : (
                "—"
              )}
            </dd>
            <dt>Sealing key</dt>
            <dd>{key ? `${key.releasedCount} of 3 shares out` : "issuer key"}</dd>
          </dl>
        </div>
      </div>

      {bidding && <BidForm auction={evm} wallet={wallet} onDone={load} />}

      {mine.length > 0 && (
        <section className="block">
          <h2>Your bids</h2>
          <p className="quiet">Kept in this browser, and as the file you downloaded. They stay secret until close.</p>
          <ol className="rows">
            {mine.map((b) => {
              const onChain = bids.find((x) => x.commitment === b.commitment || x.id === b.bidId);
              return (
                <li key={b.salt}>
                  <span>
                    <b>{b.qty} bonds</b> at {fmtQor(b.price)}
                  </span>
                  <span className="quiet">locked {fmtQor(b.lockedUqor)}</span>
                  <span>{onChain ? statusLabel(onChain.status) : "locked · on the book within 15 min"}</span>
                  <span>
                    {settling && onChain && !onChain.self_opening && (
                      <button
                        className="pill-btn ghost sm"
                        onClick={() =>
                          act("Revealed", { self_reveal: { auction_id: id, bid_id: onChain.id, opening: { price: b.price, qty: b.qty, salt: b.salt } } })
                        }
                      >
                        Reveal my bid
                      </button>
                    )}
                    {expired && onChain?.status === "locked" && (
                      <button className="pill-btn ghost sm" onClick={() => act("Reclaimed", { reclaim: { auction_id: id, bid_id: onChain.id } })}>
                        Reclaim my cash
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
          {msg && <p className="quiet">{msg}</p>}
        </section>
      )}

      <section className="block">
        <h2>The sealed book</h2>
        {bids.length === 0 ? (
          <p className="quiet">No bids yet. Each one appears here as a commitment and an envelope only its auction key can open.</p>
        ) : (
          <ol className="rows book">
            {bids.map((b) => {
              const o = b.opening ?? b.self_opening;
              return (
                <li key={b.id}>
                  <span className="mono">#{b.id}</span>
                  <a className="mono" href={addrUrl(b.bidder)} target="_blank" rel="noreferrer">
                    {short(b.bidder)}
                  </a>
                  <span>{fmtQor(b.locked)}</span>
                  <span className={o ? "" : "sealed"}>{o ? `${o.qty} @ ${fmtQor(o.price)}` : `sealed · ${b.commitment.slice(0, 14)}…`}</span>
                  <span className="st">{statusLabel(b.status)}</span>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
