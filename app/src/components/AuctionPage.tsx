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

  if (!evm) return <p className="muted">Loading auction {id}…</p>;
  if (evm.status === "none") return <p>Auction {id} does not exist.</p>;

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

  return (
    <div>
      <a href="#/app" className="muted">
        ← All auctions
      </a>
      <h2>
        Auction {id} · {bond ? `${bond.name} (${bond.symbol})` : "bond"}
      </h2>
      <div className="row">
        <span className={`pill ${evm.status}`}>{bidding ? "bidding open" : settling ? "closed, awaiting settlement" : expired ? "missed deadline" : evm.status}</span>
        {bidding && <span className="muted">closes in {countdown(evm.closeTime - now)}</span>}
        {settling && <span className="muted">settlement deadline in {countdown(evm.deadline - now)}</span>}
      </div>

      <div className="lanes">
        <div className="card lane">
          <div className="lane-tag">EVM lane</div>
          <h4>SealbookHouse</h4>
          <dl>
            <dt>Bonds offered</dt>
            <dd>{evm.supply.toString()}</dd>
            <dt>Minimum price</dt>
            <dd>{fmtQor(evm.minPrice)} per bond</dd>
            {bond && (
              <>
                <dt>Face value</dt>
                <dd>{fmtQor(bond.faceValue)}</dd>
              </>
            )}
            <dt>Bidding closes</dt>
            <dd>{when(evm.closeTime)}</dd>
            <dt>Settle by</dt>
            <dd>{when(evm.deadline)}</dd>
            {evm.status === "settled" && (
              <>
                <dt>Clearing price</dt>
                <dd>
                  <b>{fmtQor(evm.clearingPrice)}</b>
                </dd>
                <dt>Sold</dt>
                <dd>{evm.sold.toString()} bonds</dd>
              </>
            )}
          </dl>
        </div>
        <div className="bridge">
          <span>⇄</span>
          <small>CrossVM bridge 0x…0901, one atomic transaction</small>
        </div>
        <div className="card lane">
          <div className="lane-tag native">Native lane</div>
          <h4>sealbook-escrow</h4>
          {nat ? (
            <dl>
              <dt>Status</dt>
              <dd>{nat.status}</dd>
              <dt>Sealed bids</dt>
              <dd>{nat.bid_count}</dd>
              <dt>Cash locked</dt>
              <dd>{fmtQor(bids.reduce((s, b) => s + (b.status === "locked" ? BigInt(b.locked) : 0n), 0n))}</dd>
              <dt>Issuer payout</dt>
              <dd>
                <a href={addrUrl(nat.issuer_payout)} target="_blank" rel="noreferrer">
                  {short(nat.issuer_payout)}
                </a>
              </dd>
              {nat.status === "settled" && (
                <>
                  <dt>Paid to issuer</dt>
                  <dd>{fmtQor(nat.paid_to_issuer)}</dd>
                </>
              )}
            </dl>
          ) : (
            <p className="muted">The escrow is not live yet (awaiting governance).</p>
          )}
        </div>
      </div>

      <div className="card row between">
        <span>
          <b>Sealing key</b>{" "}
          <span className="muted small">
            {key
              ? `fresh ML-KEM-1024 key for this auction; its secret is split between 3 holders, 2 needed, released only after close`
              : "no auction key published: bids seal to the issuer's registered key"}
          </span>
        </span>
        {key && <span className={`pill ${key.releasedCount >= 2 ? "settled" : "open"}`}>{key.releasedCount} of 3 shares released</span>}
      </div>

      {bidding && <BidForm auction={evm} wallet={wallet} onDone={load} />}

      {mine.length > 0 && (
        <div className="card">
          <h3>Your bids (kept in this browser)</h3>
          {mine.map((b) => {
            const onChain = bids.find((x) => x.id === b.bidId);
            return (
              <div key={b.salt} className="row between">
                <span>
                  {b.qty} bonds at {fmtQor(b.price)} · locked {fmtQor(b.lockedUqor)} · {onChain ? statusLabel(onChain.status) : "pending"}
                </span>
                <span>
                  {settling && b.bidId && !onChain?.self_opening && (
                    <button
                      onClick={() =>
                        act("Revealed", { self_reveal: { auction_id: id, bid_id: b.bidId, opening: { price: b.price, qty: b.qty, salt: b.salt } } })
                      }
                    >
                      Reveal my bid
                    </button>
                  )}
                  {expired && b.bidId && onChain?.status === "locked" && (
                    <button onClick={() => act("Reclaimed", { reclaim: { auction_id: id, bid_id: b.bidId } })}>Reclaim my cash</button>
                  )}
                </span>
              </div>
            );
          })}
          {settling && <p className="muted small">Revealing your own bid means the issuer can no longer drop it as unreadable.</p>}
          {msg && <p className="muted">{msg}</p>}
        </div>
      )}

      <div className="card">
        <h3>Sealed bids on the Native lane</h3>
        {bids.length === 0 ? (
          <p className="muted">No bids yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Bidder</th>
                <th>Locked</th>
                <th>Bid</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {bids.map((b) => {
                const o = b.opening ?? b.self_opening;
                return (
                  <tr key={b.id}>
                    <td>{b.id}</td>
                    <td>
                      <a href={addrUrl(b.bidder)} target="_blank" rel="noreferrer">
                        {short(b.bidder)}
                      </a>
                    </td>
                    <td>{fmtQor(b.locked)}</td>
                    <td>{o ? `${o.qty} @ ${fmtQor(o.price)}` : <span className="muted">sealed ({Math.round((b.envelope.length * 3) / 4)} B)</span>}</td>
                    <td>{statusLabel(b.status)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
