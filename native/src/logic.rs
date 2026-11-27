//! Pure functions: the bid commitment, the uniform-price allocation and the
//! settlement reply the EVM lane decodes. No storage, so they are easy to test.

use cosmwasm_std::Uint128;
use sha2::{Digest, Sha256};

/// Domain tag of the bid commitment.
pub const COMMITMENT_DOMAIN: &[u8] = b"sealbook.bid.v1";

/// First word of the settlement reply. SealbookHouse checks it before decoding,
/// so it can never mistake another reply for a settlement.
pub const SETTLEMENT_MAGIC: [u8; 32] = *b"SEALBOOK-SETTLEMENT-V1\0\0\0\0\0\0\0\0\0\0";

/// sha256(domain | len(contract) u16 | contract | auction_id u64 | bidder 20 bytes
///        | price u128 | qty u128 | salt 32 bytes), all integers big-endian.
///
/// The escrow address and the bidder are inside, so a commitment cannot be
/// replayed on another deployment or copied by another bidder.
pub fn commitment(
    contract: &str,
    auction_id: u64,
    bidder: &[u8],
    price: Uint128,
    qty: Uint128,
    salt: &[u8],
) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(COMMITMENT_DOMAIN);
    h.update((contract.len() as u16).to_be_bytes());
    h.update(contract.as_bytes());
    h.update(auction_id.to_be_bytes());
    h.update(bidder);
    h.update(price.u128().to_be_bytes());
    h.update(qty.u128().to_be_bytes());
    h.update(salt);
    h.finalize().into()
}

/// A valid, opened bid that takes part in the allocation.
#[derive(Clone, Debug, PartialEq)]
pub struct ValidBid {
    pub bid_id: u64,
    pub price: Uint128,
    pub qty: Uint128,
}

#[derive(Debug, PartialEq)]
pub struct Allocation {
    /// The lowest accepted price. Every winner pays it (uniform price).
    pub clearing_price: Uint128,
    pub sold: Uint128,
    /// (bid_id, quantity won), only bids that won something.
    pub fills: Vec<(u64, Uint128)>,
}

/// Uniform-price auction with price-time priority: highest price first, and
/// at the same price the earlier bid first. The last bid that receives bonds
/// sets the clearing price, which every winner pays.
pub fn allocate(supply: Uint128, bids: &[ValidBid]) -> Allocation {
    let mut sorted = bids.to_vec();
    sorted.sort_by(|a, b| b.price.cmp(&a.price).then(a.bid_id.cmp(&b.bid_id)));
    let mut remaining = supply;
    let mut fills = Vec::new();
    let mut clearing_price = Uint128::zero();
    for b in &sorted {
        if remaining.is_zero() {
            break;
        }
        let fill = b.qty.min(remaining);
        remaining -= fill;
        clearing_price = b.price;
        fills.push((b.bid_id, fill));
    }
    Allocation { clearing_price, sold: supply - remaining, fills }
}

/// SETTLEMENT_MAGIC followed by
/// abi.encode(uint256 clearingPrice, uint256 sold, address[] winners, uint256[] qtys).
pub fn encode_settlement(clearing_price: Uint128, sold: Uint128, winners: &[([u8; 20], Uint128)]) -> Vec<u8> {
    let n = winners.len();
    let mut out = Vec::with_capacity(32 * (7 + 2 * n));
    out.extend_from_slice(&SETTLEMENT_MAGIC);
    out.extend_from_slice(&word_u128(clearing_price.u128()));
    out.extend_from_slice(&word_u128(sold.u128()));
    // Offsets of the two dynamic arrays, counted from the start of the tuple.
    let winners_offset = 4 * 32;
    let qtys_offset = winners_offset + 32 * (1 + n);
    out.extend_from_slice(&word_u128(winners_offset as u128));
    out.extend_from_slice(&word_u128(qtys_offset as u128));
    out.extend_from_slice(&word_u128(n as u128));
    for (addr, _) in winners {
        let mut w = [0u8; 32];
        w[12..].copy_from_slice(addr);
        out.extend_from_slice(&w);
    }
    out.extend_from_slice(&word_u128(n as u128));
    for (_, qty) in winners {
        out.extend_from_slice(&word_u128(qty.u128()));
    }
    out
}

fn word_u128(v: u128) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[16..].copy_from_slice(&v.to_be_bytes());
    w
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bid(bid_id: u64, price: u128, qty: u128) -> ValidBid {
        ValidBid { bid_id, price: price.into(), qty: qty.into() }
    }

    #[test]
    fn oversubscribed_auction_clears_at_marginal_price() {
        // supply 100: 103@60 wins 60, 101@30 wins 30, then 100@40 gets the last 10.
        let a = allocate(100u128.into(), &[bid(1, 100, 40), bid(2, 103, 60), bid(3, 101, 30), bid(4, 99, 50)]);
        assert_eq!(a.fills, vec![(2, 60u128.into()), (3, 30u128.into()), (1, 10u128.into())]);
        assert_eq!(a.clearing_price, Uint128::new(100));
        assert_eq!(a.sold, Uint128::new(100));
    }

    #[test]
    fn same_price_goes_to_the_earlier_bid() {
        let a = allocate(10u128.into(), &[bid(7, 100, 10), bid(3, 100, 10)]);
        assert_eq!(a.fills, vec![(3, 10u128.into())]);
    }

    #[test]
    fn undersubscribed_auction_sells_what_was_asked() {
        let a = allocate(100u128.into(), &[bid(1, 120, 20), bid(2, 110, 30)]);
        assert_eq!(a.sold, Uint128::new(50));
        assert_eq!(a.clearing_price, Uint128::new(110));
    }

    #[test]
    fn no_bids_sell_nothing() {
        let a = allocate(100u128.into(), &[]);
        assert_eq!(a, Allocation { clearing_price: Uint128::zero(), sold: Uint128::zero(), fills: vec![] });
    }

    #[test]
    fn commitment_binds_every_field() {
        let base = commitment("c", 1, &[1u8; 20], 100u128.into(), 5u128.into(), &[9u8; 32]);
        assert_ne!(base, commitment("d", 1, &[1u8; 20], 100u128.into(), 5u128.into(), &[9u8; 32]));
        assert_ne!(base, commitment("c", 2, &[1u8; 20], 100u128.into(), 5u128.into(), &[9u8; 32]));
        assert_ne!(base, commitment("c", 1, &[2u8; 20], 100u128.into(), 5u128.into(), &[9u8; 32]));
        assert_ne!(base, commitment("c", 1, &[1u8; 20], 101u128.into(), 5u128.into(), &[9u8; 32]));
        assert_ne!(base, commitment("c", 1, &[1u8; 20], 100u128.into(), 6u128.into(), &[9u8; 32]));
        assert_ne!(base, commitment("c", 1, &[1u8; 20], 100u128.into(), 5u128.into(), &[8u8; 32]));
    }

    #[test]
    fn settlement_reply_is_abi_encoded_after_the_magic_word() {
        let out = encode_settlement(100u128.into(), 70u128.into(), &[([0xaa; 20], 60u128.into()), ([0xbb; 20], 10u128.into())]);
        assert_eq!(&out[..32], &SETTLEMENT_MAGIC);
        let t = &out[32..];
        assert_eq!(t.len(), 32 * (4 + 1 + 2 + 1 + 2));
        assert_eq!(t[31], 100);
        assert_eq!(t[63], 70);
        assert_eq!(t[95], 128); // winners offset
        assert_eq!(t[127], 128 + 96); // qtys offset
        assert_eq!(t[159], 2); // winners length
        assert_eq!(&t[160 + 12..192], &[0xaa; 20]);
        assert_eq!(t[255], 2); // qtys length
        assert_eq!(t[287], 60);
        assert_eq!(t[319], 10);
    }
}
