# Sealbook

**Bonds sold by sealed bid, settled atomically across two virtual machines, and safe after Q-Day.**

Sealbook is a sealed-bid issuance desk for tokenized bonds on QoreChain, built for the Build Before Q-Day Developer Fest (Cross-VM track).

- **The bond lives on the EVM lane.** `QBond` is a token that only accounts with a registered ML-DSA-87 key can hold.
- **The cash lives on the Native lane.** Bidders lock QOR in `sealbook-escrow`, a CosmWasm contract. They do it with ordinary Native transactions, which QoreChain only accepts with a hybrid secp256k1 + ML-DSA-87 signature.
- **Bids are sealed** with ML-KEM-1024 (QoreSeal) to the issuer's key registered on chain, so a copy recorded today cannot be read after Q-Day.
- **One transaction settles both lanes.** `SealbookHouse` (Solidity) calls the escrow through the CrossVM bridge (`0x…0901`). The escrow opens every bid against its commitment, computes a uniform clearing price, pays the issuer and refunds the rest. In the same transaction the EVM side delivers the bonds. If either side fails, neither changes.
- **A stolen classical key moves nothing.** Bonds only go to the bidders' own accounts, and cash only to the issuer payout fixed at creation or back to the bidder. Anyone may trigger settlement.

> Status: in active development for the fest (deadline 2 Dec 2026). Testnet `qorechain-diana` only.

## Layout

| Path | What |
|---|---|
| `native/` | `sealbook-escrow`, the CosmWasm escrow (Rust) |
| `evm/` | `SealbookHouse` and `QBond` (Solidity, Foundry) |
| `scripts/` | Testnet tooling: accounts, deployment, governance proposals and the auction flow (TypeScript) |
| `deployments/diana.json` | Public addresses and transaction hashes of the testnet deployment |

## Verify the Native contract build

The escrow is stored on chain by governance, so anyone can check that the stored code is this source:

```bash
cd native
docker run --rm -v "$(pwd)":/code \
  --mount type=volume,source="$(basename "$(pwd)")_cache",target=/target \
  --mount type=volume,source=registry_cache,target=/usr/local/cargo/registry \
  cosmwasm/optimizer-arm64:0.16.1
cat artifacts/checksums.txt
# b313cac74cb087e392bd3ecd66dbe57d9bd7301284226a415eaa83bf7af48661  sealbook_escrow.wasm
```

Built on Apple Silicon with the arm64 optimizer image. The x86 image gives a different checksum.

## Tests

```bash
(cd native && cargo test)        # escrow: auctions, refunds, deadlines, cross-language conformance
(cd evm && forge test)           # SealbookHouse, QBond, conformance with the escrow
(cd scripts && npm test)         # bid commitment, byte for byte with the escrow
```

## Credits

Built on the QoreChain open-source kits: `@qorechain/sdk`, `@qorechain/evm`, `@qorechain/qoreseal` and `@qorechain/qoresign`. The cross-VM call pattern follows the QoreChain Build Before Q-Day Workshop 3 example. Also uses CosmWasm (`cosmwasm-std`, `cw-storage-plus`, `cw-multi-test`), Foundry (`forge-std`), viem and cosmjs.

## Licence

MIT
