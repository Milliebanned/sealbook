# Q-Day drill: the victim's classical key, published on purpose

This is a **test-only** account on qorechain-diana. It never held mainnet funds. Its classical
secp256k1 private key is published here on purpose: it is exactly what a quantum computer
would recover from the account's public key on Q-Day.

| | |
|---|---|
| Account | `qor1luc4d5l80p98000jhjzxqm655rhh9phy7n5cg0` (`0xFf3156d3e7784A77bDF2Bc84606f54a0eF7286E4`) |
| Classical (secp256k1) private key | `0x334d984c30cac985802839498fc2bea9baf78373227279e0302384d971aa1cff` |
| ML-DSA-87 key | registered on chain with proof of possession; its secret is **not** published |

Try it yourself: with this key alone you cannot move the account's QOR, open an EVM window,
replace its ML-DSA-87 key, move its bonds or pull its bid cash out of the Sealbook escrow.
QoreChain requires the hybrid signature for every transaction from an account with a
registered ML-DSA-87 key, and the EVM lane only admits transactions inside a window opened
with that signature.

`npm run drill` (in `scripts/`) tries every one of those attacks and appends the chain's
answers to [`log.json`](log.json). The web app shows the log on its Q-Day page.

Never use this key, or any published key, for anything else.
