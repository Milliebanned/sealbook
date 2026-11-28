import { useEffect, useRef, useState } from "react";

const STEPS = [
  { k: "Issue", t: "The issuer puts bonds up for auction. One EVM transaction locks them in SealbookHouse and opens the auction in the Native escrow." },
  { k: "Seal", t: "A fresh ML-KEM-1024 key is published for the auction. Its secret is split between three holders; two are needed, only after close." },
  { k: "Bid", t: "Bids are sealed in the browser. Cash is locked on the Native lane by a hybrid secp256k1 + ML-DSA-87 transaction." },
  { k: "Open", t: "When the chain's clock passes the close, two holders release their shares. Anyone can now open every bid and check it against its commitment." },
  { k: "Settle", t: "One transaction across both VMs: the escrow pays the issuer and refunds the rest, and the bonds land in the winners' accounts. Both or neither." },
];

/**
 * Two lanes as tilted planes in 3D. Each step lights up what moves where:
 * bonds on the EVM plane, cash on the Native plane, the bridge between them.
 */
export function Flow() {
  const [step, setStep] = useState(0);
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    const t = setInterval(() => setStep((s) => (s + 1) % STEPS.length), 3200);
    return () => clearInterval(t);
  }, [visible]);

  return (
    <section className="flow" id="how" ref={ref}>
      <div className="section-head">
        <span className="eyebrow">How it works</span>
        <h2>
          Two virtual machines.
          <br />
          <span className="accent">One settlement.</span>
        </h2>
      </div>
      <div className="flow-grid">
        <div className={`stage3d s${step}`}>
          <div className="plane evm">
            <span className="plane-label">EVM lane</span>
            <div className="node house">SealbookHouse</div>
            <div className="node keys">SealbookKeys</div>
            <div className="chip bond b1">bond</div>
            <div className="chip bond b2">bond</div>
            <div className="node winner">winner</div>
          </div>
          <div className="bridge3d">
            <span>CrossVM bridge 0x…0901</span>
          </div>
          <div className="plane native">
            <span className="plane-label">Native lane</span>
            <div className="node escrow">sealbook-escrow</div>
            <div className="chip cash c1">QOR</div>
            <div className="chip cash c2">QOR</div>
            <div className="chip env e1">✉</div>
            <div className="chip env e2">✉</div>
            <div className="node issuer">issuer</div>
          </div>
        </div>
        <ol className="flow-steps">
          {STEPS.map((s, i) => (
            <li key={s.k} className={i === step ? "on" : ""} onClick={() => setStep(i)}>
              <span className="n">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <b>{s.k}</b>
                <p>{s.t}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
