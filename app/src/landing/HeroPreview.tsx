import { useEffect, useRef, useState } from "react";
import { evmAuctions, nativeAuction, nativeBids, type EvmAuction, type NativeAuction, type NativeBid } from "../lib/chain";
import { fmtQor } from "../lib/config";
import { Seal } from "./Seal";

/**
 * The product itself, floating under the headline: the latest auction read
 * live from both lanes, tilting toward the pointer.
 */
export function HeroPreview() {
  const box = useRef<HTMLDivElement>(null);
  const [a, setA] = useState<EvmAuction | null>(null);
  const [n, setN] = useState<NativeAuction | null>(null);
  const [bids, setBids] = useState<NativeBid[]>([]);

  useEffect(() => {
    (async () => {
      const list = await evmAuctions().catch(() => []);
      const latest = list[0];
      if (!latest) return;
      setA(latest);
      setN(await nativeAuction(latest.id));
      setBids(await nativeBids(latest.id).catch(() => []));
    })();
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let rx = 10, ry = -5, tx = 10, ty = -5, raf = 0;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - (r.left + r.width / 2)) / innerWidth;
      const y = (e.clientY - (r.top + r.height / 2)) / innerHeight;
      ty = -5 + x * 10;
      tx = 10 - y * 8;
    };
    const tick = () => {
      rx += (tx - rx) * 0.07;
      ry += (ty - ry) * 0.07;
      el.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      raf = requestAnimationFrame(tick);
    };
    addEventListener("pointermove", move);
    raf = requestAnimationFrame(tick);
    return () => {
      removeEventListener("pointermove", move);
      cancelAnimationFrame(raf);
    };
  }, []);

  const now = Date.now() / 1000;
  const live = !!a;
  const supply = a ? a.supply.toString() : "50";
  const minPrice = a ? fmtQor(a.minPrice) : "1 QOR";
  const status = !a ? "first auction soon" : a.status === "settled" ? `cleared at ${fmtQor(a.clearingPrice)}` : now < a.closeTime ? "bidding open" : "settling";
  const locked = bids.reduce((s, b) => s + BigInt(b.locked), 0n);
  const rows = bids.length ? bids.slice(0, 3) : null;

  return (
    <div className="preview-stage">
      <div className="preview" ref={box}>
        <div className="preview-bar">
          <span className="dots">
            <i />
            <i />
            <i />
          </span>
          <span className="url">sealbook · auction {a ? `#${a.id}` : ""}</span>
          <span className={`live ${live ? "on" : ""}`}>{live ? "live on diana" : "preview"}</span>
        </div>
        <div className="preview-body">
          <div className="p-head">
            <div>
              <div className="p-kicker">Sealbook Demo Bond 2027</div>
              <div className="p-title">{supply} bonds · min {minPrice}</div>
            </div>
            <span className="p-pill">{status}</span>
          </div>
          <div className="p-lanes">
            <div className="p-lane evm">
              <span className="tag">EVM lane</span>
              <b>SealbookHouse</b>
              <span>bonds held until settlement</span>
            </div>
            <div className="p-bridge">
              <span className="beam" />
              <Seal size={26} spin />
              <small>one tx</small>
            </div>
            <div className="p-lane native">
              <span className="tag">Native lane</span>
              <b>{n ? `${n.bid_count} sealed bid${n.bid_count === 1 ? "" : "s"}` : "sealed bids"}</b>
              <span>{locked > 0n ? `${fmtQor(locked)} locked, ML-DSA-87` : "cash locked, ML-DSA-87"}</span>
            </div>
          </div>
          <div className="p-bids">
            {(rows ?? [null, null, null]).map((b, i) => (
              <div className="p-bid" key={i}>
                <span className="env">{b ? `bid #${b.id}` : `bid #${i + 1}`}</span>
                <span className="cipher">{b ? b.commitment.slice(0, 22) : "9f2c7e1a04bd55e8a7c3d1"}…</span>
                <span className="lock">🔒 sealed</span>
              </div>
            ))}
          </div>
          <div className="p-cta">
            <span className="p-input">Price per bond</span>
            <span className="p-input small">Bonds</span>
            <span className="p-btn">Seal and lock with QoreX</span>
          </div>
        </div>
      </div>
      <div className="preview-shadow" />
    </div>
  );
}
