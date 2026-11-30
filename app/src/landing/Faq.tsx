import { REPO } from "../lib/config";

const QA: [string, React.ReactNode][] = [
  [
    "How do I check it in three steps?",
    <>
      1. Open <a href="#/verify">Verify</a>: every line is read from the chain, no wallet needed. 2. Open a settled auction from{" "}
      <a href="#/app">Auctions</a> and follow its settlement transaction: bonds move on the EVM lane and cash on the Native lane, in one
      transaction. 3. Open the <a href="#/drill">Q-Day drill</a>: a funded account whose classical key we published, attacked every three hours.
    </>,
  ],
  [
    "Can you, the people running Sealbook, read bids early?",
    <>
      No. Every bid is time-locked with drand to the round after close, and sealed inside with ML-KEM-1024 to the auction key. Before close that
      drand round does not exist, so even holding all three key shares opens nothing. You can watch us try: <code>npm run sb -- peek</code> on an
      open auction is refused with "too early to decrypt".
    </>,
  ],
  [
    "What if the issuer never settles, or drops my bid?",
    <>
      After close you can reveal your own bid, and settlement must use it. If nobody settles by the deadline, you reclaim your cash on the Native
      lane and the issuer takes the bonds back. Both have happened on chain; see Verify.
    </>,
  ],
  [
    "Where exactly is the post-quantum cryptography?",
    <>
      ML-DSA-87: every Native transaction is hybrid-signed; publishing an auction key and releasing a key share need an ML-DSA-87 signature checked
      on chain by the pqcVerify precompile; the bond can only be held by accounts with a registered key (pqcKeyStatus). ML-KEM-1024: bids, and each
      holder's key share, are sealed with it.
    </>,
  ],
  [
    "Why two virtual machines?",
    <>
      The bond is an ERC-20 on the EVM lane, where tokens compose with other contracts. The cash sits on the Native lane, where every transaction
      carries a post-quantum signature. The CrossVM bridge lets one transaction change both, or neither.
    </>,
  ],
  [
    "Why is the cash test QOR and not a stablecoin?",
    <>
      The escrow takes its cash denomination when it is created, and it has no admin, so it can never be changed. A stablecoin escrow is a new
      instance, which needs its own governance vote to be called by the bridge. We kept the instance governance already approved for the
      event; switching the cash leg is a one-line deployment parameter.
    </>,
  ],
  [
    "Is it on mainnet? Audited?",
    <>
      Testnet only: cross-VM calls are paused on mainnet and the post-quantum precompiles are not active there yet. No external audit. Every push
      runs unit, property, fuzz and invariant tests, and a browser test bids on the live testnet. The{" "}
      <a href={REPO} target="_blank" rel="noreferrer">
        source
      </a>{" "}
      is MIT.
    </>,
  ],
];

export function Faq() {
  return (
    <section className="faq" id="faq">
      <h2>Questions</h2>
      {QA.map(([q, a]) => (
        <details key={q}>
          <summary>{q}</summary>
          <p>{a}</p>
        </details>
      ))}
    </section>
  );
}
