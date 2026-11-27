use std::collections::BTreeMap;

use cosmwasm_std::{
    to_json_binary, Addr, BankMsg, Binary, Coin, Deps, DepsMut, Env, HexBinary, MessageInfo, Order,
    Response, StdResult, Uint128,
};
use cw_storage_plus::Bound;

use crate::error::ContractError;
use crate::logic::{allocate, commitment, encode_settlement, ValidBid};
use crate::msg::{
    BidOpening, BidsResponse, CommitmentResponse, ConfigResponse, ExecuteMsg, InstantiateMsg, Opening, QueryMsg,
};
use crate::state::{Auction, AuctionStatus, Bid, BidStatus, Config, AUCTIONS, BIDS, CONFIG};

pub const DEFAULT_DENOM: &str = "uqor";
/// Bounds the gas of a finalize call.
pub const MAX_BIDS_PER_AUCTION: u64 = 40;
/// An ML-KEM-1024 envelope for a short bid is about 1.8 KB.
pub const MAX_ENVELOPE: usize = 8 * 1024;
/// Longest time the issuer gets between close and the finalize deadline.
pub const MAX_FINALIZE_WINDOW: u64 = 30 * 24 * 3600;

pub fn instantiate(deps: DepsMut, _env: Env, _info: MessageInfo, msg: InstantiateMsg) -> Result<Response, ContractError> {
    let controller = deps.api.addr_validate(&msg.controller)?;
    let denom = msg.denom.unwrap_or_else(|| DEFAULT_DENOM.to_string());
    CONFIG.save(deps.storage, &Config { controller: controller.clone(), denom: denom.clone() })?;
    Ok(Response::new()
        .add_attribute("action", "instantiate")
        .add_attribute("controller", controller)
        .add_attribute("denom", denom))
}

pub fn execute(deps: DepsMut, env: Env, info: MessageInfo, msg: ExecuteMsg) -> Result<Response, ContractError> {
    match msg {
        ExecuteMsg::OpenAuction { auction_id, issuer_payout, supply, min_price, close_time, finalize_deadline } => {
            open_auction(deps, env, info, auction_id, issuer_payout, supply, min_price, close_time, finalize_deadline)
        }
        ExecuteMsg::LockBid { auction_id, commitment, envelope } => lock_bid(deps, env, info, auction_id, commitment, envelope),
        ExecuteMsg::SelfReveal { auction_id, bid_id, opening } => self_reveal(deps, env, info, auction_id, bid_id, opening),
        ExecuteMsg::Finalize { auction_id, openings } => finalize(deps, env, info, auction_id, openings),
        ExecuteMsg::Reclaim { auction_id, bid_id } => reclaim(deps, env, info, auction_id, bid_id),
    }
}

fn only_controller(deps: Deps, info: &MessageInfo) -> Result<Config, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    if info.sender != cfg.controller {
        return Err(ContractError::NotController);
    }
    Ok(cfg)
}

#[allow(clippy::too_many_arguments)]
fn open_auction(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    auction_id: u64,
    issuer_payout: String,
    supply: Uint128,
    min_price: Uint128,
    close_time: u64,
    finalize_deadline: u64,
) -> Result<Response, ContractError> {
    only_controller(deps.as_ref(), &info)?;
    if AUCTIONS.has(deps.storage, auction_id) {
        return Err(ContractError::AuctionExists(auction_id));
    }
    let now = env.block.time.seconds();
    if supply.is_zero() {
        return Err(ContractError::BadAuction("supply must be above zero"));
    }
    if min_price.is_zero() {
        return Err(ContractError::BadAuction("min_price must be above zero"));
    }
    if close_time <= now {
        return Err(ContractError::BadAuction("close_time must be in the future"));
    }
    if finalize_deadline <= close_time || finalize_deadline - close_time > MAX_FINALIZE_WINDOW {
        return Err(ContractError::BadAuction("finalize_deadline must be after close_time, within 30 days"));
    }
    let issuer_payout = deps.api.addr_validate(&issuer_payout)?;
    let auction = Auction {
        id: auction_id,
        issuer_payout: issuer_payout.clone(),
        supply,
        min_price,
        close_time,
        finalize_deadline,
        status: AuctionStatus::Open,
        bid_count: 0,
        clearing_price: Uint128::zero(),
        sold: Uint128::zero(),
        paid_to_issuer: Uint128::zero(),
    };
    AUCTIONS.save(deps.storage, auction_id, &auction)?;
    Ok(Response::new()
        .add_attribute("action", "open_auction")
        .add_attribute("auction_id", auction_id.to_string())
        .add_attribute("issuer_payout", issuer_payout)
        .add_attribute("supply", supply)
        .add_attribute("close_time", close_time.to_string()))
}

fn lock_bid(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    auction_id: u64,
    commitment: HexBinary,
    envelope: Binary,
) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let mut auction = AUCTIONS.load(deps.storage, auction_id)?;
    if auction.status != AuctionStatus::Open {
        return Err(ContractError::NotOpen);
    }
    if env.block.time.seconds() >= auction.close_time {
        return Err(ContractError::BiddingClosed);
    }
    let locked = match info.funds.as_slice() {
        [Coin { denom, amount }] if *denom == cfg.denom && !amount.is_zero() => *amount,
        _ => return Err(ContractError::BadFunds(cfg.denom)),
    };
    if commitment.len() != 32 {
        return Err(ContractError::BadCommitment);
    }
    if envelope.is_empty() || envelope.len() > MAX_ENVELOPE {
        return Err(ContractError::BadEnvelope(MAX_ENVELOPE));
    }
    let canonical = deps.api.addr_canonicalize(info.sender.as_str())?;
    if canonical.len() != 20 {
        return Err(ContractError::NotAnAccount);
    }
    if auction.bid_count >= MAX_BIDS_PER_AUCTION {
        return Err(ContractError::TooManyBids(MAX_BIDS_PER_AUCTION));
    }
    auction.bid_count += 1;
    let bid = Bid {
        id: auction.bid_count,
        bidder: info.sender.clone(),
        evm_address: HexBinary::from(canonical.as_slice()),
        commitment,
        envelope,
        locked,
        self_opening: None,
        opening: None,
        status: BidStatus::Locked,
        height: env.block.height,
    };
    BIDS.save(deps.storage, (auction_id, bid.id), &bid)?;
    AUCTIONS.save(deps.storage, auction_id, &auction)?;
    Ok(Response::new()
        .add_attribute("action", "lock_bid")
        .add_attribute("auction_id", auction_id.to_string())
        .add_attribute("bid_id", bid.id.to_string())
        .add_attribute("bidder", info.sender)
        .add_attribute("locked", locked)
        .set_data(to_json_binary(&bid.id)?))
}

fn check_opening(env: &Env, auction_id: u64, bid: &Bid, opening: &Opening) -> Result<(), ContractError> {
    if opening.salt.len() != 32 {
        return Err(ContractError::BadSalt);
    }
    let expected = commitment(
        env.contract.address.as_str(),
        auction_id,
        bid.evm_address.as_slice(),
        opening.price,
        opening.qty,
        opening.salt.as_slice(),
    );
    if expected.as_slice() != bid.commitment.as_slice() {
        return Err(ContractError::OpeningMismatch(bid.id));
    }
    Ok(())
}

fn self_reveal(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    auction_id: u64,
    bid_id: u64,
    opening: Opening,
) -> Result<Response, ContractError> {
    let auction = AUCTIONS.load(deps.storage, auction_id)?;
    if auction.status != AuctionStatus::Open {
        return Err(ContractError::NotOpen);
    }
    let now = env.block.time.seconds();
    if now < auction.close_time {
        return Err(ContractError::BiddingRunning);
    }
    if now >= auction.finalize_deadline {
        return Err(ContractError::DeadlinePassed);
    }
    let mut bid = BIDS.may_load(deps.storage, (auction_id, bid_id))?.ok_or(ContractError::BidNotFound(bid_id))?;
    if bid.bidder != info.sender {
        return Err(ContractError::NotBidder);
    }
    if bid.self_opening.is_some() {
        return Err(ContractError::AlreadyRevealed(bid_id));
    }
    check_opening(&env, auction_id, &bid, &opening)?;
    bid.self_opening = Some(opening);
    BIDS.save(deps.storage, (auction_id, bid_id), &bid)?;
    Ok(Response::new()
        .add_attribute("action", "self_reveal")
        .add_attribute("auction_id", auction_id.to_string())
        .add_attribute("bid_id", bid_id.to_string()))
}

fn finalize(
    deps: DepsMut,
    env: Env,
    info: MessageInfo,
    auction_id: u64,
    openings: Vec<BidOpening>,
) -> Result<Response, ContractError> {
    let cfg = only_controller(deps.as_ref(), &info)?;
    let mut auction = AUCTIONS.load(deps.storage, auction_id)?;
    if auction.status != AuctionStatus::Open {
        return Err(ContractError::NotOpen);
    }
    let now = env.block.time.seconds();
    if now < auction.close_time {
        return Err(ContractError::BiddingRunning);
    }
    if now >= auction.finalize_deadline {
        return Err(ContractError::DeadlinePassed);
    }

    // Every bid must be listed exactly once.
    let mut provided: BTreeMap<u64, Option<Opening>> = BTreeMap::new();
    for o in openings {
        if o.bid_id == 0 || o.bid_id > auction.bid_count || provided.insert(o.bid_id, o.opening).is_some() {
            return Err(ContractError::IncompleteOpenings);
        }
    }
    if provided.len() as u64 != auction.bid_count {
        return Err(ContractError::IncompleteOpenings);
    }

    // Open every bid. A bidder's own reveal always wins over the issuer's
    // input, so the issuer cannot drop a bid by calling it unreadable.
    let mut bids: Vec<Bid> = Vec::with_capacity(provided.len());
    let mut valid: Vec<ValidBid> = Vec::new();
    for (bid_id, given) in provided {
        let mut bid = BIDS.load(deps.storage, (auction_id, bid_id))?;
        let opening = match (&bid.self_opening, given) {
            (Some(own), _) => Some(own.clone()),
            (None, Some(o)) => {
                check_opening(&env, auction_id, &bid, &o)?;
                Some(o)
            }
            (None, None) => None,
        };
        match &opening {
            Some(o) if is_valid(&auction, &bid, o) => valid.push(ValidBid { bid_id, price: o.price, qty: o.qty }),
            _ => bid.status = BidStatus::Invalid,
        }
        bid.opening = opening;
        bids.push(bid);
    }

    let alloc = allocate(auction.supply, &valid);
    let fills: BTreeMap<u64, Uint128> = alloc.fills.iter().cloned().collect();

    let mut msgs: Vec<BankMsg> = Vec::new();
    let mut to_issuer = Uint128::zero();
    let mut winners: Vec<([u8; 20], Uint128)> = Vec::new();
    for bid in bids.iter_mut() {
        let paid = match fills.get(&bid.id) {
            Some(qty) => {
                // Cannot overflow: price * qty <= locked was checked, and
                // clearing_price <= this bid's price.
                let paid = alloc.clearing_price.checked_mul(*qty)?;
                let mut addr = [0u8; 20];
                addr.copy_from_slice(bid.evm_address.as_slice());
                winners.push((addr, *qty));
                bid.status = BidStatus::Won { qty: *qty, paid };
                paid
            }
            None => {
                if bid.status != BidStatus::Invalid {
                    bid.status = BidStatus::Lost;
                }
                Uint128::zero()
            }
        };
        to_issuer += paid;
        let refund = bid.locked - paid;
        if !refund.is_zero() {
            msgs.push(BankMsg::Send { to_address: bid.bidder.to_string(), amount: vec![Coin::new(refund, &cfg.denom)] });
        }
        BIDS.save(deps.storage, (auction_id, bid.id), bid)?;
    }
    if !to_issuer.is_zero() {
        msgs.insert(0, BankMsg::Send { to_address: auction.issuer_payout.to_string(), amount: vec![Coin::new(to_issuer, &cfg.denom)] });
    }

    auction.status = AuctionStatus::Settled;
    auction.clearing_price = alloc.clearing_price;
    auction.sold = alloc.sold;
    auction.paid_to_issuer = to_issuer;
    AUCTIONS.save(deps.storage, auction_id, &auction)?;

    Ok(Response::new()
        .add_messages(msgs)
        .add_attribute("action", "finalize")
        .add_attribute("auction_id", auction_id.to_string())
        .add_attribute("clearing_price", alloc.clearing_price)
        .add_attribute("sold", alloc.sold)
        .add_attribute("winners", winners.len().to_string())
        .add_attribute("paid_to_issuer", to_issuer)
        .set_data(Binary::from(encode_settlement(alloc.clearing_price, alloc.sold, &winners))))
}

/// A bid takes part when it asks for at least one bond, at no less than the
/// minimum price, and its lock covers price * qty.
fn is_valid(auction: &Auction, bid: &Bid, o: &Opening) -> bool {
    if o.qty.is_zero() || o.price < auction.min_price {
        return false;
    }
    match o.price.checked_mul(o.qty) {
        Ok(cost) => cost <= bid.locked,
        Err(_) => false,
    }
}

fn reclaim(deps: DepsMut, env: Env, info: MessageInfo, auction_id: u64, bid_id: u64) -> Result<Response, ContractError> {
    let cfg = CONFIG.load(deps.storage)?;
    let auction = AUCTIONS.load(deps.storage, auction_id)?;
    if auction.status != AuctionStatus::Open {
        return Err(ContractError::NotOpen);
    }
    if env.block.time.seconds() < auction.finalize_deadline {
        return Err(ContractError::DeadlineNotReached);
    }
    let mut bid = BIDS.may_load(deps.storage, (auction_id, bid_id))?.ok_or(ContractError::BidNotFound(bid_id))?;
    if bid.bidder != info.sender {
        return Err(ContractError::NotBidder);
    }
    if bid.status != BidStatus::Locked {
        return Err(ContractError::NotReclaimable(bid_id));
    }
    bid.status = BidStatus::Reclaimed;
    BIDS.save(deps.storage, (auction_id, bid_id), &bid)?;
    Ok(Response::new()
        .add_message(BankMsg::Send { to_address: bid.bidder.to_string(), amount: vec![Coin::new(bid.locked, &cfg.denom)] })
        .add_attribute("action", "reclaim")
        .add_attribute("auction_id", auction_id.to_string())
        .add_attribute("bid_id", bid_id.to_string())
        .add_attribute("refund", bid.locked))
}

pub fn query(deps: Deps, env: Env, msg: QueryMsg) -> StdResult<Binary> {
    match msg {
        QueryMsg::Config {} => {
            let cfg = CONFIG.load(deps.storage)?;
            to_json_binary(&ConfigResponse { controller: cfg.controller.to_string(), denom: cfg.denom })
        }
        QueryMsg::Auction { auction_id } => to_json_binary(&AUCTIONS.load(deps.storage, auction_id)?),
        QueryMsg::Bids { auction_id, start_after, limit } => {
            let n = limit.unwrap_or(20).min(MAX_BIDS_PER_AUCTION as u32) as usize;
            let bids = BIDS
                .prefix(auction_id)
                .range(deps.storage, start_after.map(Bound::exclusive), None, Order::Ascending)
                .take(n)
                .map(|r| r.map(|(_, b)| b))
                .collect::<StdResult<Vec<_>>>()?;
            to_json_binary(&BidsResponse { bids })
        }
        QueryMsg::Bid { auction_id, bid_id } => to_json_binary(&BIDS.load(deps.storage, (auction_id, bid_id))?),
        QueryMsg::Commitment { auction_id, bidder, opening } => {
            let bidder: Addr = deps.api.addr_validate(&bidder)?;
            let canonical = deps.api.addr_canonicalize(bidder.as_str())?;
            let c = commitment(
                env.contract.address.as_str(),
                auction_id,
                canonical.as_slice(),
                opening.price,
                opening.qty,
                opening.salt.as_slice(),
            );
            to_json_binary(&CommitmentResponse { commitment: HexBinary::from(c.as_slice()) })
        }
    }
}
