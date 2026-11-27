use cosmwasm_schema::cw_serde;
use cosmwasm_std::{Addr, Binary, HexBinary, Uint128};
use cw_storage_plus::{Item, Map};

use crate::msg::Opening;

#[cw_serde]
pub struct Config {
    pub controller: Addr,
    pub denom: String,
}

#[cw_serde]
pub enum AuctionStatus {
    Open,
    Settled,
}

#[cw_serde]
pub struct Auction {
    pub id: u64,
    pub issuer_payout: Addr,
    pub supply: Uint128,
    pub min_price: Uint128,
    pub close_time: u64,
    pub finalize_deadline: u64,
    pub status: AuctionStatus,
    pub bid_count: u64,
    /// Set at settlement.
    pub clearing_price: Uint128,
    pub sold: Uint128,
    pub paid_to_issuer: Uint128,
}

#[cw_serde]
pub enum BidStatus {
    Locked,
    Won { qty: Uint128, paid: Uint128 },
    Lost,
    /// Unopenable, below the minimum price, or not covered by the lock.
    Invalid,
    Reclaimed,
}

#[cw_serde]
pub struct Bid {
    pub id: u64,
    pub bidder: Addr,
    /// The same 20 bytes as `bidder`: bonds are delivered here on the EVM lane.
    pub evm_address: HexBinary,
    pub commitment: HexBinary,
    pub envelope: Binary,
    pub locked: Uint128,
    pub self_opening: Option<Opening>,
    pub opening: Option<Opening>,
    pub status: BidStatus,
    pub height: u64,
}

pub const CONFIG: Item<Config> = Item::new("config");
pub const AUCTIONS: Map<u64, Auction> = Map::new("auctions");
pub const BIDS: Map<(u64, u64), Bid> = Map::new("bids");
