//! Conformance with the EVM lane. The same strings and bytes appear in
//! evm/test/Conformance.t.sol, so a change on either side breaks a test.

use cosmwasm_std::{from_json, HexBinary, Uint128};

use crate::logic::encode_settlement;
use crate::msg::{BidOpening, ExecuteMsg, Opening};

/// Exactly what SealbookHouse.createAuction sends.
pub const OPEN_JSON: &str = r#"{"open_auction":{"auction_id":1,"issuer_payout":"qor1g3vqyeryyc3dwkw8hzvdxe4c0mmxdhvd7zx36g","supply":"100","min_price":"90","close_time":1800003600,"finalize_deadline":1800007200}}"#;

/// Exactly what SealbookHouse.finalize sends for two opened bids and one it could not open.
pub const FINALIZE_JSON: &str = r#"{"finalize":{"auction_id":1,"openings":[{"bid_id":1,"opening":{"price":"103","qty":"60","salt":"00000000000000000000000000000000000000000000000000000000000000ab"}},{"bid_id":2,"opening":{"price":"101","qty":"30","salt":"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"}},{"bid_id":3,"opening":null}]}}"#;

/// Settlement reply for price 100, 90 sold, winners 0x..a1 (60) and 0x..0b0b (30).
pub const SETTLEMENT_HEX: &str = "5345414c424f4f4b2d534554544c454d454e542d5631000000000000000000000000000000000000000000000000000000000000000000000000000000000064000000000000000000000000000000000000000000000000000000000000005a000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000e0000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000a10000000000000000000000000000000000000000000000000000000000000b0b0000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000003c000000000000000000000000000000000000000000000000000000000000001e";

#[test]
fn open_auction_from_evm_parses() {
    let msg: ExecuteMsg = from_json(OPEN_JSON.as_bytes()).unwrap();
    assert_eq!(
        msg,
        ExecuteMsg::OpenAuction {
            auction_id: 1,
            issuer_payout: "qor1g3vqyeryyc3dwkw8hzvdxe4c0mmxdhvd7zx36g".into(),
            supply: Uint128::new(100),
            min_price: Uint128::new(90),
            close_time: 1_800_003_600,
            finalize_deadline: 1_800_007_200,
        }
    );
}

#[test]
fn finalize_from_evm_parses() {
    let msg: ExecuteMsg = from_json(FINALIZE_JSON.as_bytes()).unwrap();
    let mut salt_a = vec![0u8; 32];
    salt_a[31] = 0xab;
    assert_eq!(
        msg,
        ExecuteMsg::Finalize {
            auction_id: 1,
            openings: vec![
                BidOpening {
                    bid_id: 1,
                    opening: Some(Opening { price: 103u128.into(), qty: 60u128.into(), salt: HexBinary::from(salt_a) }),
                },
                BidOpening {
                    bid_id: 2,
                    opening: Some(Opening { price: 101u128.into(), qty: 30u128.into(), salt: HexBinary::from(vec![0xff; 32]) }),
                },
                BidOpening { bid_id: 3, opening: None },
            ],
        }
    );
}

#[test]
fn settlement_bytes_match_what_the_evm_decodes() {
    let mut alice = [0u8; 20];
    alice[19] = 0xa1;
    let mut bob = [0u8; 20];
    bob[18] = 0x0b;
    bob[19] = 0x0b;
    let out = encode_settlement(100u128.into(), 90u128.into(), &[(alice, 60u128.into()), (bob, 30u128.into())]);
    assert_eq!(HexBinary::from(out).to_hex(), SETTLEMENT_HEX);
}

/// The same vector is checked in scripts/test/commitment.test.ts, so the
/// bidders' tooling and the escrow agree byte for byte.
pub const COMMITMENT_VECTOR: &str = "2473846545e7fc8ad8f25f49b8c9ce043fcf9c886484693119a0bb64ea3d7b21";

#[test]
fn commitment_matches_the_shared_vector() {
    let salt: Vec<u8> = (0u8..32).collect();
    let c = crate::logic::commitment(
        "qor14hj2tavq8fpesdwxxcu44rty3hh90vhujrvcmstl4zr3txmfvw9s93uuqt",
        7,
        &[0xa1; 20],
        123_456_789u128.into(),
        42u128.into(),
        &salt,
    );
    assert_eq!(HexBinary::from(c.as_slice()).to_hex(), COMMITMENT_VECTOR);
}
