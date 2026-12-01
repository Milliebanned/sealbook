<p align="center">
  <img src="docs/cover.png" alt="Sealbook: sealed-bid bond auctions, safe after Q-Day" width="100%">
</p>

<p align="center">
  <a href="https://milliebanned.github.io/sealbook/"><img alt="Live on QoreChain testnet" src="https://img.shields.io/badge/live-QoreChain%20testnet-46a39a"></a>
  <a href="https://github.com/Milliebanned/sealbook/actions/workflows/tests.yml"><img alt="tests" src="https://github.com/Milliebanned/sealbook/actions/workflows/tests.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-141414"></a>
  <a href="https://build.qorechain.io/p/sealbook"><img alt="Build Before Q-Day" src="https://build.qorechain.io/badge/sealbook.svg"></a>
</p>

# Sealbook

**Sealed-bid bond auctions, safe after Q-Day.** Bids stay sealed until the auction closes, even from us. One transaction then swaps the bonds for the cash across QoreChain's EVM and Native lanes, or nothing moves. A stolen classical key moves nothing.

Built for the Build Before Q-Day Developer Fest, **Cross-VM** track.

- **Demo video (1:47):** https://youtu.be/nvVjCMSFL-Q
- **Live app:** https://milliebanned.github.io/sealbook/ (try it without a wallet)
- **Verify it yourself:** https://milliebanned.github.io/sealbook/#/verify
- **Q-Day drill:** https://milliebanned.github.io/sealbook/#/drill
- **Slides:** [docs/deck.pdf](docs/deck.pdf)

**Contents:** [Check it in three steps](#check-it-in-three-steps-no-wallet-needed) · [The problem](#the-problem) · [Who it is for](#who-it-is-for) · [How it works](#how-sealbook-works) · [Why a stolen key moves nothing](#why-a-stolen-classical-key-moves-nothing) · [On chain](#on-chain-qorechain-diana) · [Tests](#tests) · [Run it yourself](#run-it-yourself) · [Honest limits](#honest-limits) · [Credits](#credits)

## Check it in three steps (no wallet needed)

1. **[Verify](https://milliebanned.github.io/sealbook/#/verify).** Every line is read from the chain: the escrow code is the reproducible build of `native/`, it has no admin, its only controller is SealbookHouse, governance listed it on the CrossVM bridge, the bond refuses holders without an ML-DSA-87 key, and a stolen classical key was refused when it tried to swap the sealing key. Below that, every claim is grouped with the transactions that prove it.
2. **[A settled auction](https://milliebanned.github.io/sealbook/#/app).** Open one and follow its settlement transaction: the bonds moved on the EVM lane and the cash on the Native lane, in one transaction. The book shows each bid as it was opened at settlement.
3. **[The Q-Day drill](https://milliebanned.github.io/sealbook/#/drill).** We published the classical key of a funded account. Every three hours a bot tries everything that key alone can do; each refusal is shown with the chain's own answer and the reason in plain words.

To bid yourself: install QoreX, switch it to Testnet, take test QOR from the faucet, register your ML-DSA-87 key, and open an auction that is taking bids. Every address and hash is in [`deployments/diana.json`](deployments/diana.json). The [FAQ](https://milliebanned.github.io/sealbook/#faq) is at the end of the home page.

## The problem

Companies raise money by selling bonds, and the bonds are often sold at auction: investors send sealed bids saying how many bonds they want and at what price.

1. **A middleman runs the auction.** Everyone has to trust them not to peek at the bids, and to deliver the bonds once they are paid.
2. **On a blockchain, every bid is public** the moment it is sent, so the middleman's job cannot simply move on chain.
3. **Q-Day breaks today's keys.** Quantum computers will recover the classical keys that protect the money.

On QoreChain there is one more twist: the bond belongs on the EVM lane, where tokens compose with other contracts, while the safest place for cash is the Native lane, where every transaction carries a post-quantum signature. Two ledgers means two settlements that could disagree.

## Who it is for

- **Issuers** raising money with tokenized bonds: companies, funds, DAOs, public bodies.
- **Investors** who want a fair price without trusting a middleman, and without their bid leaking before close.

Sealbook replaces the middleman with contracts: bids are sealed until close (even from us), the clearing price is computed on chain, and one transaction delivers the bonds and pays the issuer, or nothing happens.

## How Sealbook works

```
   EVM lane                                       Native lane (CosmWasm)
 ┌──────────────────────┐   CrossVM bridge     ┌─────────────────────────────┐
 │ QBond                │   0x…0901, one tx    │ sealbook-escrow (code 867)  │
 │  holders need an     │                      │  bid cash, locked by hybrid │
 │  ML-DSA-87 key       │                      │  secp256k1 + ML-DSA-87 txs  │
 │                      │  finalize(openings)  │                             │
 │ SealbookHouse ───────┼─────────────────────►│  check every opening        │
 │  holds the bonds     │                      │  uniform clearing price     │
 │  delivers to winners │◄─────────────────────┼─ pay issuer, refund the rest│
 │  returns the unsold  │  winners + quantities│  reply: price, winners      │
 └──────────────────────┘                      └─────────────────────────────┘
 ┌──────────────────────┐
 │ SealbookKeys         │  per-auction ML-KEM-1024 key, seed split 2-of-3,
 │                      │  shares released only after close (chain clock),
 │                      │  each release ML-DSA-87 signed (pqcVerify)
 └──────────────────────┘
   every bid envelope = drand time-lock( ML-KEM-1024( {price, qty, salt} ) )
```

1. **Issue.** The issuer creates an auction on SealbookHouse. One EVM transaction locks the bonds and opens the auction in the Native escrow through the bridge.
2. **Seal the key.** A fresh ML-KEM-1024 + X25519 key is published for the auction. Its 32-byte seed is split 2-of-3 with an audited Shamir library; each share is sealed with QoreSeal to a key holder's registered ML-KEM-1024 key. The seed is never stored.
3. **Bid.** In the browser, the bidder seals `{price, qty, salt}` to the auction key, then time-locks that envelope with [drand](https://drand.love) (tlock, quicknet) to the first round after close, and computes a SHA-256 commitment. The binding: `sealbook.bid.v1`, the escrow, the auction, the bidder, price, quantity and salt. QoreX then signs a Native transaction that locks the cash and stores the envelope and the commitment. Over-locking hides the size of a bid.
4. **Close.** The drand round after close is published by the League of Entropy (independent organisations), so anyone can now remove the time-lock. SealbookKeys accepts a key holder's share only after the chain's clock passes the close, only if it matches its committed hash, and only with that holder's ML-DSA-87 signature. Once two shares are out, anyone can rebuild the key, open every envelope and check it against its commitment.

   Why two layers: we deal the auction key and run all three holders in this demo, so the key alone would let us read bids early. The time-lock stops that: before close the drand round does not exist, so even every key share opens nothing (`npm run sb -- peek <auction>` tries, and is refused). The ML-KEM layer is the post-quantum one: drand's time-lock rests on pairing-based cryptography, which a quantum computer could break, and then the bids would still be sealed to the auction key.
5. **Settle, one transaction.** SealbookHouse calls `finalize` on the escrow through the bridge:
   - The escrow checks every opening and computes a uniform clearing price (price-time priority).
   - It pays the issuer and refunds every bidder the difference.
   - It replies with the winners. In the same transaction SealbookHouse delivers their bonds and returns the unsold ones.
   - If either side fails, neither changes. Anyone may call it, because nothing can be redirected.
6. **Safety valves.**
   - A bidder can reveal their own bid after close, so it cannot be dropped as "unreadable".
   - If nobody settles by the deadline, every bidder reclaims their cash on the Native lane and the issuer gets the bonds back.

## Why a stolen classical key moves nothing

| The attacker holds the classical key and tries to… | What stops it |
|---|---|
| move the account's QOR or bid cash | every Native transaction from an account with a registered ML-DSA-87 key must carry the hybrid signature |
| open an EVM window, or send on the EVM lane | a window can only be opened with the ML-DSA-87 signature; without one the EVM lane refuses the account |
| replace the ML-DSA-87 key | key maintenance from a keyed account needs its hybrid signature |
| redirect a settlement | bonds only go to each bidder's own 20-byte account; cash only to the issuer payout fixed at creation or back to the bidder |
| read bids early | every bid is time-locked with drand to the round after close (which does not exist before close, for anyone) and sealed inside with ML-KEM-1024 to a key that two of three holders release only after close |
| publish an auction key of their own, to read every bid | `SealbookKeys` only accepts a key signed with the issuer's ML-DSA-87 key, checked on chain by `pqcVerify` against the key in `pqcKeyStatus` (the EVM lane alone checks only the classical signature) |
| release a share as a key holder | each release needs that holder's ML-DSA-87 signature over the share, checked by `pqcVerify` |
| hold or receive bonds without a PQ key | QBond checks `pqcKeyStatus` on every transfer and fails closed |

The [Q-Day drill](drill/VICTIM.md) proves the first four on chain, every three hours, with a published key. The key swap was tried on chain with the issuer's own account and refused: [0x3fd7a4…](https://explore.qore.network/tx/0x3fd7a46cc42f2417eb0ee64f89bc6fc53259dec46413d1465ae01dacd6ec81ef?network=testnet).

## What runs where

| Path | What |
|---|---|
| `native/` | `sealbook-escrow`, CosmWasm (Rust). Locks bid cash, checks commitments, allocates at a uniform price, pays and refunds. No admin. |
| `evm/src/SealbookHouse.sol` | Opens and settles auctions through the bridge; delivers bonds. |
| `evm/src/SealbookKeys.sol` | Per-auction sealing key, share commitments, release only after close; publishing and releasing need an ML-DSA-87 signature (pqcVerify). |
| `evm/src/QBond.sol` | Bond token; only accounts with an ML-DSA-87 key can hold it. |
| `app/` | The web app (React). Bids sealed and time-locked in the browser and signed by QoreX; both lanes side by side; verify and drill pages. |
| `relay/` | The no-wallet demo relay (one Vercel function): opens demo auctions and broadcasts bids that visitors sealed in their own browser, from two test-only accounts. |
| `scripts/` | Testnet tooling: accounts, deployment, governance proposals, the keeper and the Q-Day drill. |
| `.github/workflows/keeper.yml` | A loop that restarts itself: every 3 minutes it opens a demo auction when none is taking bids, releases shares after close, settles, tops up the relay accounts and copies the Native lane for the site; every 3 hours it runs the Q-Day drill. |

## On chain (qorechain-diana)

| | |
|---|---|
| sealbook-escrow | `qor1ju47mu5g9dqv6f0l69u63m6ent8cev5xhaeza2zg3zhqc98jz60q33snch` (code 867, no admin) |
| SealbookHouse | `0x93d3990b50329e1033810ab0691ce8a505baee52` |
| SealbookKeys | `0x9c3f3c5c0b3babdfdf881ead1cab16f1b13cbdb3` (v2, ML-DSA-87 checked by `pqcVerify`; auctions 1 to 9 keep their keys on v1 `0xa33735e826b56057c9385d898dc0e89ada48eea0`) |
| QBond | `0x4ab00fb40d81f6a9a20d2b8d6f2721d96dddf977` (Asset Kit `QoreChainHybridHolderGuard` at `0xf40eb9552c5a20b0a01a3a3af276b5b3dbf09b3f`) |
| Governance | proposal 51 (store code, passed), proposal 53 (bridge allowlist with pin, passed) |

Every deployment and settlement transaction is listed in [`deployments/diana.json`](deployments/diana.json). The explorer tags every EVM-lane transaction "not quantum-safe", because an EVM transaction's own signature is classical; each of ours ran inside an EVM window that only the account's ML-DSA-87 signature could open, and the explorer shows that window under the transaction.

### Proven on chain

| What | Transaction |
|---|---|
| A sealed auction opens on both lanes in one EVM tx (auction 5) | [0xae302c23…](https://explore.qore.network/tx/0xae302c23ee0f860c14e8f6c0d2ae49d076d399c0732694e223a5b883dec8011f?network=testnet) |
| Bid sealed with ML-KEM-1024, cash locked, hybrid-signed (secp256k1 + ML-DSA-87) | [E4B773B493…](https://explore.qore.network/tx/E4B773B4939C6EA32F38BF05EBC6619DDE21B7FAE2B06358BE1F60F5F72FD836?network=testnet) |
| Two of three key holders release their shares, only after close | [0xa0aa3b28…](https://explore.qore.network/tx/0xa0aa3b284c6dcf44b1d05fba8bcb0197b073f3b1bc083d7f8ba52ba776b0f85f?network=testnet) |
| A settlement with one bid altered by 1 uqor is refused: both lanes roll back | [0x90e282e2…](https://explore.qore.network/tx/0x90e282e26de743241323c3a6464603660d061fadd9da8f5468b104797409293f?network=testnet) |
| The correct settlement: 20 bonds delivered on EVM, cash paid and refunded on Native, one tx | [0x31179dc8…](https://explore.qore.network/tx/0x31179dc81f6396b196b23c77eb5b5ce6cb539bfaa0d773f89e35ebe26034033b?network=testnet) |
| A bidder reveals their own bid, so the issuer cannot drop it (auction 3) | [DCB6DE664D…](https://explore.qore.network/tx/DCB6DE664D9429C14C2703D7D40971497CFE51D4B323892BD22128F3F6474152?network=testnet) |
| Settlement uses that self-reveal (auction 3) | [0x2f559339…](https://explore.qore.network/tx/0x2f559339439e882494e7e0b77098ab8c2647768487e03eb4f1595f0678911aff?network=testnet) |
| Nobody settled in time: bonds go back to the issuer (auction 2) | [0xfe104c8a…](https://explore.qore.network/tx/0xfe104c8a43902e1f5c9566be05b4b7f2e9362923ce2aa5426613635f20617266?network=testnet) |
| …and each bidder takes their cash back (auction 2) | [3E247BD8C9…](https://explore.qore.network/tx/3E247BD8C9CAEA59BF0AE8AE9255FAF61B24878A4FF1C65BAC43036C7333B479?network=testnet) |
| Stolen classical key tries to publish its own auction key: refused by `pqcVerify` (auction 10) | [0x3fd7a46c…](https://explore.qore.network/tx/0x3fd7a46cc42f2417eb0ee64f89bc6fc53259dec46413d1465ae01dacd6ec81ef?network=testnet) |
| Issuer's ML-DSA-87-signed key accepted (auction 10) | [0x0b94f2d3…](https://explore.qore.network/tx/0x0b94f2d34003bf33a5ddf98560fdfd7bc24b7292a1ed67cd1de60c843e11060b?network=testnet) |
| Key holder releases a share with an ML-DSA-87 signature (auction 10) | [0x25b6e64a…](https://explore.qore.network/tx/0x25b6e64ab5fb585015d7e8d149199a61980567039e762020ab573fd0b3ebd113?network=testnet) |
| Settlement after signed releases (auction 10) | [0x2fcd2d15…](https://explore.qore.network/tx/0x2fcd2d1572902f2174191e71780604974d915cdee8eae4332ace8a0f4fff79ee?network=testnet) |
| A bid placed through the website in a browser (end-to-end test, auction 11) | [028C5BA122…](https://explore.qore.network/tx/028C5BA12283D7269472740C9848CF4C840F17A8ADF10759FBD163C6BD7A6FC3?network=testnet) |
| …that browser-sealed bid opens after close and wins 3 bonds in the settlement (auction 11) | [0xd2273de4…](https://explore.qore.network/tx/0xd2273de44756ff5a04d0e3ab225041291e3f8830ba06a7ebac54df529d427635?network=testnet) |
| Nobody reads a bid early: a bid placed through the website, time-locked with drand (auction 12) | [414B3FFF58…](https://explore.qore.network/tx/414B3FFF58AEEFA6915F187F2A0924B6FFB66A788872C380173707F4CFA0B0D6?network=testnet) |
| …after close the public drand round unlocks it, two key shares open it, and it settles (auction 12) | [0x8d080c78…](https://explore.qore.network/tx/0x8d080c78eac593ce4c795261d4125ee3c59b53ff35f180d03f91a3be091d8eb7?network=testnet) |
| No wallet: a visitor issues a demo series from the website, opened on both lanes in one tx (auction 21) | [0x93766704…](https://explore.qore.network/tx/0x9376670452d4dd766bec25df2bf1cc9266f3f5ee5b4e83a4574d4f2c84d740a2?network=testnet) |
| …their sealed bid wins 5 bonds when the keeper settles it (auction 21) | [0x6a5d884a…](https://explore.qore.network/tx/0x6a5d884a830d2869753ee3df7a045aee22da9e64494ba5b0781302457798a9db?network=testnet) |

## Verify the Native contract build

The escrow was stored by governance, so anyone can check that the stored code is this source:

```bash
cd native
docker run --rm -v "$(pwd)":/code \
  --mount type=volume,source="$(basename "$(pwd)")_cache",target=/target \
  --mount type=volume,source=registry_cache,target=/usr/local/cargo/registry \
  cosmwasm/optimizer-arm64:0.16.1
cat artifacts/checksums.txt
# b313cac74cb087e392bd3ecd66dbe57d9bd7301284226a415eaa83bf7af48661  sealbook_escrow.wasm
```

Compare with `GET /cosmwasm/wasm/v1/code/867` (`data_hash`). Built on Apple Silicon with the arm64 image; the x86 image gives a different checksum.

## Tests

```bash
(cd native && cargo test)      # 28, including two property tests (below)
(cd evm && forge test)         # 41 + 3 invariants: unit, 1,000-run fuzz, 128,000-call invariant run
(cd scripts && npm test)       # 7: commitment vector, 2-of-3 key rebuild, envelope binding
(cd scripts && npm run e2e)    # a real browser bids through the site on the live testnet (13 checks)
(cd scripts && npm run e2e:guest)  # no wallet: issue a series and bid through the relay (7 checks)
```

All of it except the live end-to-end run happens on every push ([tests workflow](.github/workflows/tests.yml)).

**Property tests (Rust).** 20,000 random order books against the clearing rule: never oversold, sells everything it can, every winner bid at least the clearing price, every bid above it is filled in full, nobody below it wins, at most one partial fill, earlier bids first at the same price, and the order bids arrive in changes nothing. Then 300 random auctions run end to end with real bank balances, including under-locked bids, bids under the minimum, unreadable envelopes and self-reveals: the escrow keeps nothing, the issuer gets exactly clearing price x sold, bidders pay exactly that in total, and the reply to the EVM lane reports exactly what moved. We checked that the tests bite by planting three bugs in the clearing code (wrong clearing price, wrong time priority, one bond too many); each one turns a test red.

**Fuzz and invariant tests (Solidity).** Whatever the Native lane reports within the supply, the house delivers exactly that and returns the rest. Inconsistent or random replies move nothing, and a reply that overstates fills cannot pay winners out of another auction's bonds. Settlement works only between close and deadline, once. In 128,000 random calls across many auctions: the house always holds exactly the supply of open auctions, bonds are never created or lost, and winners hold exactly what was reported sold.

**ML-DSA-87 on chain (Solidity).** The SealbookKeys tests stand in for both precompiles and check that a signature from another key, over other contents, for another share, on another contract or chain, from an unproven key, or with the precompiles off is refused.

**End to end in a browser.** `npm run e2e:guest` issues a demo series and bids on it without a wallet, through the deployed relay, and checks the result on chain; `E2E_SITE=https://milliebanned.github.io/sealbook/` runs it against the published site. `npm run e2e` serves the built site, connects a wallet, types a bid, and lets the site seal it and build the transaction. Only the QoreX popup is replaced: a stand-in with the same `window.qorex.native` interface signs with the test account's own secp256k1 and ML-DSA-87 keys and broadcasts. The test then checks on chain that the escrow holds the bid, that its commitment matches the opening the browser saved, and that the price is not visible in the transaction.

The two lanes are written in two languages, so conformance tests pin the boundary:
- Rust parses the exact JSON that Solidity sends.
- Solidity decodes the exact bytes that Rust replies with.
- Rust, the scripts and the browser all compute the same commitment vector. The web app refuses to bid if this browser does not.

## Run it yourself

```bash
cd scripts && npm install
npm run sb -- help                      # every command
npm run sb -- account new alice         # test-only keys in ~/.config/sealbook
npm run sb -- register alice            # ML-DSA-87 key with proof of possession
npm run sb -- bid alice <auction> <price uqor> <qty>
npm run sb -- peek <auction>            # try to read every bid now: refused until close, even for us
npm run keeper                          # one keeper pass
npm run drill                           # the Q-Day drill
```

```bash
cd app && npm install && npm run dev    # the web app
```

## Honest limits

- **Testnet only.** Cross-VM calls are paused on mainnet, and the PQC precompiles are not active there yet.
- **The 2-of-3 key holders are separate accounts run by the Sealbook team in this demo,** and the issuer deals the key. That no longer lets us read bids early, because of the drand time-lock; it does mean we could refuse to release shares after close. Bidders are covered: they can reveal their own bids, and if nobody settles, everyone reclaims their cash. In production the holders would be independent parties.
- **The time-lock trusts drand** (a threshold network: a majority of its members would have to collude) and its pairing-based cryptography, which is not post-quantum. A quantum attacker during bidding would still face the ML-KEM layer.
- **QoreX cannot sign EVM transactions from a page yet** (it answers `eth_sendTransaction` with "not yet supported"), so a browser cannot open an auction from its own account. The site offers two paths instead: bid, self-reveal and reclaim from your own account with QoreX, or try the whole flow without a wallet through the demo relay, which issues and bids from two test-only accounts. The relay never sees a bid: the browser seals, time-locks and commits to it, and the relay only broadcasts. Its limits (bonds per auction, cash per bid, open auctions at a time) keep abuse to burning test tokens.
- **Demo auctions are seeded with two demo bidders (alice and bob)** so every visitor sees a real settlement. They are listed as such in `deployments/diana.json`.
- At most 40 bids per auction, to bound settlement gas.

## Credits

Built on the QoreChain open-source kits: `@qorechain/sdk`, `@qorechain/evm`, `@qorechain/qoreseal`, `@qorechain/qoresign`, `@qorechain/qorex-types` and the [QoreChain Asset Kit](https://github.com/qorechain/qorechain-asset-kit) (`QoreChainHybridHolderGuard`, `IHolderEligibility`). The cross-VM call pattern follows the QoreChain Build Before Q-Day Workshop 3 example, and the `pqcVerify` / `pqcKeyStatus` interface follows Workshop 2.

Also uses:
- CosmWasm (`cosmwasm-std`, `cw-storage-plus`, `cw-multi-test`), `sha2`
- Foundry (`forge-std`) and OpenZeppelin Contracts
- [`tlock-js`](https://github.com/drand/tlock-js) and the [drand](https://drand.love) quicknet beacon run by the League of Entropy, for the time-lock
- `shamir-secret-sharing` by Privy, audited by Cure53 and Zellic
- viem, cosmjs and `cosmjs-types`, `@noble/hashes`, `@scure/bip39`
- React, Vite and three.js for the web app
- Playwright for the browser tests, esbuild for the relay bundle
- Hosting: GitHub Pages and GitHub Actions (site, keeper), Vercel (the demo relay)

## Licence

MIT
