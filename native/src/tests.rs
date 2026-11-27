//! End-to-end tests in a simulated chain with real bank balances.

use cosmwasm_std::{coins, Addr, Api, Binary, CanonicalAddr, Empty, HexBinary, Uint128};
use cw_multi_test::{App, AppBuilder, Contract, ContractWrapper, Executor, MockApiBech32};

use crate::error::ContractError;
use crate::logic::{commitment, SETTLEMENT_MAGIC};
use crate::msg::{BidOpening, BidsResponse, CommitmentResponse, ExecuteMsg, InstantiateMsg, Opening, QueryMsg};
use crate::state::{Auction, AuctionStatus, Bid, BidStatus};

const DENOM: &str = "uqor";
const START: u64 = 1_800_000_000;
const CLOSE: u64 = START + 3600;
const DEADLINE: u64 = CLOSE + 3600;

fn escrow() -> Box<dyn Contract<Empty>> {
    Box::new(ContractWrapper::new(crate::execute, crate::instantiate, crate::query))
}

struct Env {
    app: App<cw_multi_test::BankKeeper, MockApiBech32>,
    escrow: Addr,
    controller: Addr,
    issuer: Addr,
}

/// A 20-byte qor1 account, like a real QoreChain wallet.
fn account(api: &MockApiBech32, seed: u8) -> Addr {
    api.addr_humanize(&CanonicalAddr::from(vec![seed; 20])).unwrap()
}

fn setup() -> Env {
    let mut app = AppBuilder::new()
        .with_api(MockApiBech32::new("qor"))
        .build(|_, _, _| {});
    app.update_block(|b| b.time = cosmwasm_std::Timestamp::from_seconds(START));
    let api = MockApiBech32::new("qor");
    let controller = account(&api, 0xC0);
    let issuer = account(&api, 0x15);
    for seed in [0xA1u8, 0xA2, 0xA3, 0xA4, 0xA5] {
        app.init_modules(|router, _, storage| {
            router.bank.init_balance(storage, &account(&api, seed), coins(1_000_000, DENOM)).unwrap()
        });
    }
    let code = app.store_code(escrow());
    let escrow = app
        .instantiate_contract(
            code,
            account(&api, 0xD0),
            &InstantiateMsg { controller: controller.to_string(), denom: None },
            &[],
            "sealbook-escrow",
            None,
        )
        .unwrap();
    Env { app, escrow, controller, issuer }
}

impl Env {
    fn bidder(&self, seed: u8) -> Addr {
        account(self.app.api(), seed)
    }

    fn open(&mut self, id: u64) {
        let msg = ExecuteMsg::OpenAuction {
            auction_id: id,
            issuer_payout: self.issuer.to_string(),
            supply: Uint128::new(100),
            min_price: Uint128::new(90),
            close_time: CLOSE,
            finalize_deadline: DEADLINE,
        };
        self.app.execute_contract(self.controller.clone(), self.escrow.clone(), &msg, &[]).unwrap();
    }

    fn opening(price: u128, qty: u128, salt: u8) -> Opening {
        Opening { price: price.into(), qty: qty.into(), salt: HexBinary::from(vec![salt; 32]) }
    }

    fn commit(&self, auction_id: u64, bidder: &Addr, o: &Opening) -> HexBinary {
        let canonical = self.app.api().addr_canonicalize(bidder.as_str()).unwrap();
        HexBinary::from(commitment(self.escrow.as_str(), auction_id, canonical.as_slice(), o.price, o.qty, o.salt.as_slice()).as_slice())
    }

    fn lock(&mut self, auction_id: u64, bidder: &Addr, o: &Opening, amount: u128) -> anyhow::Result<cw_multi_test::AppResponse> {
        let msg = ExecuteMsg::LockBid {
            auction_id,
            commitment: self.commit(auction_id, bidder, o),
            envelope: Binary::from(b"sealed-envelope".to_vec()),
        };
        self.app.execute_contract(bidder.clone(), self.escrow.clone(), &msg, &coins(amount, DENOM))
    }

    fn finalize(&mut self, auction_id: u64, openings: Vec<BidOpening>) -> anyhow::Result<cw_multi_test::AppResponse> {
        self.app.execute_contract(
            self.controller.clone(),
            self.escrow.clone(),
            &ExecuteMsg::Finalize { auction_id, openings },
            &[],
        )
    }

    fn at(&mut self, t: u64) {
        self.app.update_block(|b| b.time = cosmwasm_std::Timestamp::from_seconds(t));
    }

    fn balance(&self, a: &Addr) -> u128 {
        self.app.wrap().query_balance(a, DENOM).unwrap().amount.u128()
    }

    fn bid(&self, auction_id: u64, bid_id: u64) -> Bid {
        self.app.wrap().query_wasm_smart(&self.escrow, &QueryMsg::Bid { auction_id, bid_id }).unwrap()
    }

    fn auction(&self, auction_id: u64) -> Auction {
        self.app.wrap().query_wasm_smart(&self.escrow, &QueryMsg::Auction { auction_id }).unwrap()
    }
}

fn err(r: anyhow::Result<cw_multi_test::AppResponse>) -> ContractError {
    r.unwrap_err().downcast().unwrap()
}

fn some(bid_id: u64, o: &Opening) -> BidOpening {
    BidOpening { bid_id, opening: Some(o.clone()) }
}

fn word(data: &[u8], i: usize) -> u128 {
    u128::from_be_bytes(data[32 * i + 16..32 * i + 32].try_into().unwrap())
}

#[test]
fn full_auction_pays_issuer_refunds_bidders_and_reports_winners() {
    let mut t = setup();
    t.open(1);
    let (a, b, c, d) = (t.bidder(0xA1), t.bidder(0xA2), t.bidder(0xA3), t.bidder(0xA4));
    let oa = Env::opening(100, 40, 1); // wins 10 at the margin
    let ob = Env::opening(103, 60, 2); // wins 60
    let oc = Env::opening(101, 30, 3); // wins 30
    let od = Env::opening(95, 50, 4); // loses
    t.lock(1, &a, &oa, 5_000).unwrap(); // over-locks to hide the bid size
    t.lock(1, &b, &ob, 103 * 60).unwrap();
    t.lock(1, &c, &oc, 101 * 30).unwrap();
    t.lock(1, &d, &od, 95 * 50).unwrap();
    assert_eq!(t.balance(&t.escrow.clone()), 5_000 + 6_180 + 3_030 + 4_750);

    t.at(CLOSE);
    let res = t.finalize(1, vec![some(1, &oa), some(2, &ob), some(3, &oc), some(4, &od)]).unwrap();

    // Everyone pays the clearing price of 100.
    assert_eq!(t.balance(&t.issuer.clone()), 100 * 100);
    assert_eq!(t.balance(&a), 1_000_000 - 100 * 10);
    assert_eq!(t.balance(&b), 1_000_000 - 100 * 60);
    assert_eq!(t.balance(&c), 1_000_000 - 100 * 30);
    assert_eq!(t.balance(&d), 1_000_000);
    assert_eq!(t.balance(&t.escrow.clone()), 0);

    let auction = t.auction(1);
    assert_eq!(auction.status, AuctionStatus::Settled);
    assert_eq!(auction.clearing_price, Uint128::new(100));
    assert_eq!(auction.sold, Uint128::new(100));
    assert_eq!(t.bid(1, 2).status, BidStatus::Won { qty: 60u128.into(), paid: 6_000u128.into() });
    assert_eq!(t.bid(1, 4).status, BidStatus::Lost);

    // The reply tells the EVM lane the price, the amount sold and the winners
    // in bid order, each at the bidder's own 20-byte address.
    let data = res.data.unwrap();
    assert_eq!(&data[..32], &SETTLEMENT_MAGIC);
    let t_ = &data[32..];
    assert_eq!(word(t_, 0), 100);
    assert_eq!(word(t_, 1), 100);
    assert_eq!(word(t_, 4), 3);
    assert_eq!(&t_[5 * 32 + 12..6 * 32], &[0xA1; 20]);
    assert_eq!(&t_[6 * 32 + 12..7 * 32], &[0xA2; 20]);
    assert_eq!(&t_[7 * 32 + 12..8 * 32], &[0xA3; 20]);
    assert_eq!(word(t_, 8), 3);
    assert_eq!((word(t_, 9), word(t_, 10), word(t_, 11)), (10, 60, 30));
}

#[test]
fn only_the_controller_opens_and_finalizes() {
    let mut t = setup();
    let stranger = t.bidder(0xA5);
    let msg = ExecuteMsg::OpenAuction {
        auction_id: 1,
        issuer_payout: stranger.to_string(),
        supply: 10u128.into(),
        min_price: 1u128.into(),
        close_time: CLOSE,
        finalize_deadline: DEADLINE,
    };
    assert_eq!(err(t.app.execute_contract(stranger.clone(), t.escrow.clone(), &msg, &[])), ContractError::NotController);
    t.open(1);
    t.at(CLOSE);
    let r = t.app.execute_contract(stranger, t.escrow.clone(), &ExecuteMsg::Finalize { auction_id: 1, openings: vec![] }, &[]);
    assert_eq!(err(r), ContractError::NotController);
}

#[test]
fn auction_parameters_are_checked() {
    let mut t = setup();
    let mut open = |supply: u128, min: u128, close: u64, deadline: u64| {
        let msg = ExecuteMsg::OpenAuction {
            auction_id: 9,
            issuer_payout: t.issuer.to_string(),
            supply: supply.into(),
            min_price: min.into(),
            close_time: close,
            finalize_deadline: deadline,
        };
        err(t.app.execute_contract(t.controller.clone(), t.escrow.clone(), &msg, &[]))
    };
    assert!(matches!(open(0, 1, CLOSE, DEADLINE), ContractError::BadAuction(_)));
    assert!(matches!(open(1, 0, CLOSE, DEADLINE), ContractError::BadAuction(_)));
    assert!(matches!(open(1, 1, START, DEADLINE), ContractError::BadAuction(_)));
    assert!(matches!(open(1, 1, CLOSE, CLOSE), ContractError::BadAuction(_)));
    assert!(matches!(open(1, 1, CLOSE, CLOSE + 31 * 24 * 3600), ContractError::BadAuction(_)));
    t.open(1);
    let msg = ExecuteMsg::OpenAuction {
        auction_id: 1,
        issuer_payout: t.issuer.to_string(),
        supply: 1u128.into(),
        min_price: 1u128.into(),
        close_time: CLOSE,
        finalize_deadline: DEADLINE,
    };
    assert_eq!(err(t.app.execute_contract(t.controller.clone(), t.escrow.clone(), &msg, &[])), ContractError::AuctionExists(1));
}

#[test]
fn lock_rules() {
    let mut t = setup();
    t.open(1);
    let a = t.bidder(0xA1);
    let o = Env::opening(100, 1, 1);
    let lock = |t: &mut Env, commitment: HexBinary, envelope: Vec<u8>, funds: Vec<cosmwasm_std::Coin>| {
        t.app.execute_contract(
            a.clone(),
            t.escrow.clone(),
            &ExecuteMsg::LockBid { auction_id: 1, commitment, envelope: Binary::from(envelope) },
            &funds,
        )
    };
    let c = t.commit(1, &a, &o);
    assert_eq!(err(lock(&mut t, c.clone(), b"e".to_vec(), vec![])), ContractError::BadFunds(DENOM.into()));
    assert_eq!(err(lock(&mut t, HexBinary::from(vec![1; 31]), b"e".to_vec(), coins(1, DENOM))), ContractError::BadCommitment);
    assert_eq!(err(lock(&mut t, c.clone(), vec![], coins(1, DENOM))), ContractError::BadEnvelope(8192));
    assert_eq!(err(lock(&mut t, c.clone(), vec![0; 8193], coins(1, DENOM))), ContractError::BadEnvelope(8192));
    assert!(lock(&mut t, c.clone(), b"e".to_vec(), coins(100, DENOM)).is_ok());
    t.at(CLOSE);
    assert_eq!(err(lock(&mut t, c, b"e".to_vec(), coins(1, DENOM))), ContractError::BiddingClosed);
}

#[test]
fn contracts_cannot_bid_because_bonds_go_to_the_same_account_on_evm() {
    let mut t = setup();
    t.open(1);
    // A 32-byte address, like a CosmWasm contract.
    let contract_like = t.app.api().addr_make("some-contract");
    t.app.init_modules(|router, _, storage| router.bank.init_balance(storage, &contract_like, coins(100, DENOM)).unwrap());
    let r = t.app.execute_contract(
        contract_like,
        t.escrow.clone(),
        &ExecuteMsg::LockBid { auction_id: 1, commitment: HexBinary::from(vec![0; 32]), envelope: Binary::from(b"e".to_vec()) },
        &coins(100, DENOM),
    );
    assert_eq!(err(r), ContractError::NotAnAccount);
}

#[test]
fn finalize_waits_for_close_and_stops_at_the_deadline() {
    let mut t = setup();
    t.open(1);
    assert_eq!(err(t.finalize(1, vec![])), ContractError::BiddingRunning);
    t.at(DEADLINE);
    assert_eq!(err(t.finalize(1, vec![])), ContractError::DeadlinePassed);
}

#[test]
fn finalize_must_list_every_bid_once() {
    let mut t = setup();
    t.open(1);
    let (a, b) = (t.bidder(0xA1), t.bidder(0xA2));
    let (oa, ob) = (Env::opening(100, 10, 1), Env::opening(100, 10, 2));
    t.lock(1, &a, &oa, 1_000).unwrap();
    t.lock(1, &b, &ob, 1_000).unwrap();
    t.at(CLOSE);
    assert_eq!(err(t.finalize(1, vec![some(1, &oa)])), ContractError::IncompleteOpenings);
    assert_eq!(err(t.finalize(1, vec![some(1, &oa), some(1, &oa)])), ContractError::IncompleteOpenings);
    assert_eq!(err(t.finalize(1, vec![some(1, &oa), some(2, &ob), some(3, &ob)])), ContractError::IncompleteOpenings);
    assert!(t.finalize(1, vec![some(2, &ob), some(1, &oa)]).is_ok());
    assert_eq!(err(t.finalize(1, vec![])), ContractError::NotOpen);
}

#[test]
fn a_wrong_opening_fails_the_whole_finalize() {
    let mut t = setup();
    t.open(1);
    let a = t.bidder(0xA1);
    let oa = Env::opening(100, 10, 1);
    t.lock(1, &a, &oa, 1_000).unwrap();
    t.at(CLOSE);
    // The issuer cannot change a bid: a lower price does not match.
    assert_eq!(err(t.finalize(1, vec![some(1, &Env::opening(90, 10, 1))])), ContractError::OpeningMismatch(1));
    assert_eq!(t.balance(&a), 1_000_000 - 1_000);
}

#[test]
fn unopenable_and_invalid_bids_are_refunded_in_full() {
    let mut t = setup();
    t.open(1);
    let (a, b, c) = (t.bidder(0xA1), t.bidder(0xA2), t.bidder(0xA3));
    let oa = Env::opening(100, 10, 1);
    let ob = Env::opening(80, 10, 2); // below the minimum price of 90
    let oc = Env::opening(100, 10, 3); // lock does not cover 100 * 10
    t.lock(1, &a, &oa, 1_000).unwrap();
    t.lock(1, &b, &ob, 800).unwrap();
    t.lock(1, &c, &oc, 999).unwrap();
    t.at(CLOSE);
    t.finalize(1, vec![BidOpening { bid_id: 1, opening: None }, some(2, &ob), some(3, &oc)]).unwrap();
    for (x, id) in [(&a, 1), (&b, 2), (&c, 3)] {
        assert_eq!(t.balance(x), 1_000_000);
        assert_eq!(t.bid(1, id).status, BidStatus::Invalid);
    }
    assert_eq!(t.auction(1).sold, Uint128::zero());
    assert_eq!(t.balance(&t.issuer.clone()), 0);
}

#[test]
fn a_self_revealed_bid_cannot_be_dropped_by_the_issuer() {
    let mut t = setup();
    t.open(1);
    let a = t.bidder(0xA1);
    let oa = Env::opening(100, 10, 1);
    t.lock(1, &a, &oa, 1_000).unwrap();
    t.at(CLOSE);
    t.app
        .execute_contract(a.clone(), t.escrow.clone(), &ExecuteMsg::SelfReveal { auction_id: 1, bid_id: 1, opening: oa }, &[])
        .unwrap();
    // The issuer claims the envelope was unreadable: the bid still wins.
    t.finalize(1, vec![BidOpening { bid_id: 1, opening: None }]).unwrap();
    assert_eq!(t.bid(1, 1).status, BidStatus::Won { qty: 10u128.into(), paid: 1_000u128.into() });
    assert_eq!(t.balance(&t.issuer.clone()), 1_000);
}

#[test]
fn self_reveal_rules() {
    let mut t = setup();
    t.open(1);
    let (a, b) = (t.bidder(0xA1), t.bidder(0xA2));
    let oa = Env::opening(100, 10, 1);
    t.lock(1, &a, &oa, 1_000).unwrap();
    let reveal = |t: &mut Env, who: &Addr, o: Opening| {
        t.app.execute_contract(who.clone(), t.escrow.clone(), &ExecuteMsg::SelfReveal { auction_id: 1, bid_id: 1, opening: o }, &[])
    };
    assert_eq!(err(reveal(&mut t, &a, oa.clone())), ContractError::BiddingRunning);
    t.at(CLOSE);
    assert_eq!(err(reveal(&mut t, &b, oa.clone())), ContractError::NotBidder);
    assert_eq!(err(reveal(&mut t, &a, Env::opening(100, 11, 1))), ContractError::OpeningMismatch(1));
    let mut short_salt = oa.clone();
    short_salt.salt = HexBinary::from(vec![1; 31]);
    assert_eq!(err(reveal(&mut t, &a, short_salt)), ContractError::BadSalt);
    reveal(&mut t, &a, oa.clone()).unwrap();
    assert_eq!(err(reveal(&mut t, &a, oa.clone())), ContractError::AlreadyRevealed(1));
    t.at(DEADLINE);
    assert_eq!(err(reveal(&mut t, &a, oa)), ContractError::DeadlinePassed);
}

#[test]
fn bidders_reclaim_after_a_missed_deadline() {
    let mut t = setup();
    t.open(1);
    let (a, b) = (t.bidder(0xA1), t.bidder(0xA2));
    t.lock(1, &a, &Env::opening(100, 10, 1), 1_000).unwrap();
    let reclaim = |t: &mut Env, who: &Addr| {
        t.app.execute_contract(who.clone(), t.escrow.clone(), &ExecuteMsg::Reclaim { auction_id: 1, bid_id: 1 }, &[])
    };
    t.at(CLOSE);
    assert_eq!(err(reclaim(&mut t, &a)), ContractError::DeadlineNotReached);
    t.at(DEADLINE);
    assert_eq!(err(reclaim(&mut t, &b)), ContractError::NotBidder);
    reclaim(&mut t, &a).unwrap();
    assert_eq!(t.balance(&a), 1_000_000);
    assert_eq!(err(reclaim(&mut t, &a)), ContractError::NotReclaimable(1));
    // Settlement is no longer possible either.
    assert_eq!(err(t.finalize(1, vec![])), ContractError::DeadlinePassed);
}

#[test]
fn reclaim_is_impossible_after_settlement() {
    let mut t = setup();
    t.open(1);
    let a = t.bidder(0xA1);
    let oa = Env::opening(100, 10, 1);
    t.lock(1, &a, &oa, 1_000).unwrap();
    t.at(CLOSE);
    t.finalize(1, vec![some(1, &oa)]).unwrap();
    t.at(DEADLINE);
    let r = t.app.execute_contract(a, t.escrow.clone(), &ExecuteMsg::Reclaim { auction_id: 1, bid_id: 1 }, &[]);
    assert_eq!(err(r), ContractError::NotOpen);
}

#[test]
fn commitment_query_matches_the_bidders_own_encoding() {
    let t = setup();
    let a = t.bidder(0xA1);
    let o = Env::opening(123, 7, 9);
    let q: CommitmentResponse = t
        .app
        .wrap()
        .query_wasm_smart(&t.escrow, &QueryMsg::Commitment { auction_id: 3, bidder: a.to_string(), opening: o.clone() })
        .unwrap();
    assert_eq!(q.commitment, t.commit(3, &a, &o));
}

#[test]
fn bids_are_listed_in_order() {
    let mut t = setup();
    t.open(1);
    for seed in [0xA1u8, 0xA2, 0xA3] {
        let who = t.bidder(seed);
        t.lock(1, &who, &Env::opening(100, 1, seed), 100).unwrap();
    }
    let r: BidsResponse = t
        .app
        .wrap()
        .query_wasm_smart(&t.escrow, &QueryMsg::Bids { auction_id: 1, start_after: Some(1), limit: None })
        .unwrap();
    assert_eq!(r.bids.iter().map(|b| b.id).collect::<Vec<_>>(), vec![2, 3]);
    assert_eq!(r.bids[0].evm_address, HexBinary::from(vec![0xA2; 20]));
}

#[test]
fn bid_cap_is_enforced() {
    let mut t = setup();
    t.open(1);
    let a = t.bidder(0xA1);
    for i in 0..crate::contract::MAX_BIDS_PER_AUCTION {
        t.lock(1, &a, &Env::opening(100, 1, i as u8), 1).unwrap();
    }
    assert_eq!(err(t.lock(1, &a, &Env::opening(100, 1, 0), 1)), ContractError::TooManyBids(40));
}
