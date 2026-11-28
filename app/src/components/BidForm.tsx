import { useState } from "react";
import { commitment, newSalt, selfCheck } from "../lib/commitment";
import { DEPLOYMENT, NET, fmtQor, txUrl } from "../lib/config";
import { attachBidId, downloadBackup, rememberBid, type MyBid } from "../lib/mybids";
import { checkIssuerCard, sealBid, sealToAuctionKey, toBase64, type SealedBid } from "../lib/seal";
import { executeEscrow, type Connected } from "../lib/wallet";
import { auctionKey, type EvmAuction } from "../lib/chain";

type Step = { label: string; state: "todo" | "doing" | "done" | "error" };

export function BidForm({ auction, wallet, onDone }: { auction: EvmAuction; wallet: Connected | null; onDone: () => void }) {
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState("");
  const [cover, setCover] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ hash: string; shield: string; envelope: number } | null>(null);

  const priceU = price ? BigInt(Math.round(Number(price) * 1e6)) : 0n;
  const qtyN = qty ? BigInt(Math.floor(Number(qty))) : 0n;
  const cost = priceU * qtyN;
  const coverU = cover ? BigInt(Math.round(Number(cover) * 1e6)) : 0n;
  const lock = cost + coverU;
  const belowMin = priceU > 0n && priceU < auction.minPrice;

  const set = (i: number, state: Step["state"]) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, state } : x)));

  async function submit() {
    setError("");
    setResult(null);
    if (!wallet) return setError("Connect QoreX first.");
    if (!wallet.pqRegistered) return setError("Your account has no ML-DSA-87 key on chain yet. Register it in QoreX first.");
    if (!DEPLOYMENT.escrow || !DEPLOYMENT.issuer || !DEPLOYMENT.issuerCard) return setError("The escrow is not live yet.");
    if (!selfCheck()) return setError("This browser computed the commitment test vector wrongly; bidding is disabled to protect your funds.");
    if (priceU <= 0n || qtyN <= 0n) return setError("Enter a price and a quantity.");
    if (belowMin) return setError(`The minimum price is ${fmtQor(auction.minPrice)} per bond.`);

    setSteps([
      { label: "Read this auction's sealing key from the chain", state: "todo" },
      { label: "Seal your bid with ML-KEM-1024 in this browser", state: "todo" },
      { label: "Save your opening here (and as a file) for self-reveal", state: "todo" },
      { label: "Lock cash on the Native lane, signed by QoreX with ML-DSA-87", state: "todo" },
    ]);
    try {
      set(0, "doing");
      const key = await auctionKey(auction.id);
      if (!key) await checkIssuerCard(DEPLOYMENT.issuer, DEPLOYMENT.issuerCard);
      set(0, "done");

      set(1, "doing");
      const sealed: SealedBid = { v: 1, auctionId: String(auction.id), bidder: wallet.address, price: priceU.toString(), qty: qtyN.toString(), salt: newSalt() };
      const envelope = key ? sealToAuctionKey(key, DEPLOYMENT.escrow, sealed) : await sealBid(DEPLOYMENT.issuer, DEPLOYMENT.issuerCard, sealed);
      const c = commitment(DEPLOYMENT.escrow, BigInt(auction.id), wallet.address, { price: priceU, qty: qtyN, salt: sealed.salt });
      set(1, "done");

      set(2, "doing");
      const mine: MyBid = { ...sealed, lockedUqor: lock.toString(), savedAt: Date.now() };
      rememberBid(mine);
      downloadBackup(mine);
      set(2, "done");

      set(3, "doing");
      const res = await executeEscrow(
        wallet.address,
        DEPLOYMENT.escrow,
        { lock_bid: { auction_id: auction.id, commitment: c, envelope: toBase64(envelope) } },
        [{ denom: NET.denom, amount: lock.toString() }],
      );
      set(3, "done");
      // The bid id is in the transaction events; read it back.
      const tx = await fetch(`${NET.rest}/cosmos/tx/v1beta1/txs/${res.txHash}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const attr = tx?.tx_response?.events
        ?.flatMap((e: any) => (e.type === "wasm" ? e.attributes : []))
        .find((a: any) => a.key === "bid_id");
      if (attr) attachBidId(sealed.salt, Number(attr.value), res.txHash);
      setResult({ hash: res.txHash, shield: res.shield, envelope: envelope.length });
      onDone();
    } catch (e) {
      setSteps((s) => s.map((x) => (x.state === "doing" ? { ...x, state: "error" } : x)));
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="card">
      <h3>Place a sealed bid</h3>
      <p className="muted">
        Nobody, including the issuer, can read your bid before bidding closes. Your price and quantity are sealed in this browser
        with ML-KEM-1024 to a key whose secret is split between three holders; the chain lets them release it only after close,
        and two are needed. Only a commitment and the locked cash are public.
      </p>
      <div className="grid3">
        <label>
          Price per bond (QOR)
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={`min ${Number(auction.minPrice) / 1e6}`} />
        </label>
        <label>
          Bonds
          <input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="10" />
        </label>
        <label>
          Extra cover (QOR, optional)
          <input inputMode="decimal" value={cover} onChange={(e) => setCover(e.target.value)} placeholder="0" />
        </label>
      </div>
      <p className="muted small">
        You lock <b>{fmtQor(lock)}</b>
        {coverU > 0n ? " (extra cover hides the size of your bid; it is refunded)" : ""}. If you win you pay the clearing price,
        which is never above your price; the rest comes back to you.
      </p>
      {belowMin && <p className="warn">Below the minimum price of {fmtQor(auction.minPrice)}.</p>}
      <button className="primary" onClick={submit} disabled={!wallet || steps.some((s) => s.state === "doing")}>
        Seal and lock with QoreX
      </button>
      {steps.length > 0 && (
        <ol className="steps">
          {steps.map((s) => (
            <li key={s.label} className={s.state}>
              {s.label}
            </li>
          ))}
        </ol>
      )}
      {error && <p className="error">{error}</p>}
      {result && (
        <p className="ok">
          Bid locked: {result.envelope}-byte sealed envelope, transaction{" "}
          <a href={txUrl(result.hash)} target="_blank" rel="noreferrer">
            {result.hash.slice(0, 12)}…
          </a>{" "}
          · QoreX shield: <b>{result.shield}</b>
        </p>
      )}
    </div>
  );
}
