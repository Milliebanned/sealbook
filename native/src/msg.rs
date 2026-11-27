use cosmwasm_schema::{cw_serde, QueryResponses};
use cosmwasm_std::{Binary, HexBinary, Uint128};

#[cw_serde]
pub struct InstantiateMsg {
    /// The EVM contract (SealbookHouse) that may open and finalize auctions,
    /// written as its qor1 address. The bridge reports it as the sender.
    pub controller: String,
    /// Denom of the cash leg. Defaults to "uqor".
    pub denom: Option<String>,
}

/// What a bidder committed to: price per bond, quantity and a random salt.
#[cw_serde]
pub struct Opening {
    pub price: Uint128,
    pub qty: Uint128,
    /// 32 random bytes chosen by the bidder.
    pub salt: HexBinary,
}

/// One entry of a finalize call. `opening: None` means the issuer could not
/// open the sealed envelope; that bid is refunded in full.
#[cw_serde]
pub struct BidOpening {
    pub bid_id: u64,
    pub opening: Option<Opening>,
}

#[cw_serde]
pub enum ExecuteMsg {
    /// Controller only. Mirrors an auction created on the EVM lane.
    OpenAuction {
        auction_id: u64,
        issuer_payout: String,
        supply: Uint128,
        min_price: Uint128,
        close_time: u64,
        finalize_deadline: u64,
    },
    /// Lock cash for a sealed bid. Send exactly one coin of the cash denom.
    /// `envelope` is the ML-KEM-1024 sealed bid for the issuer and
    /// `commitment` binds the bid (see `commitment` in logic.rs).
    LockBid {
        auction_id: u64,
        commitment: HexBinary,
        envelope: Binary,
    },
    /// Bidder only, after close: publish your own opening, so the issuer
    /// cannot claim your envelope was unreadable.
    SelfReveal {
        auction_id: u64,
        bid_id: u64,
        opening: Opening,
    },
    /// Controller only, between close and the deadline. Opens every bid,
    /// computes the uniform-price allocation, pays the issuer and refunds
    /// the rest. The reply data tells the EVM lane whom to deliver bonds to.
    Finalize {
        auction_id: u64,
        openings: Vec<BidOpening>,
    },
    /// Bidder only, once the deadline passed without settlement.
    Reclaim { auction_id: u64, bid_id: u64 },
}

#[cw_serde]
#[derive(QueryResponses)]
pub enum QueryMsg {
    #[returns(ConfigResponse)]
    Config {},
    #[returns(crate::state::Auction)]
    Auction { auction_id: u64 },
    #[returns(BidsResponse)]
    Bids {
        auction_id: u64,
        start_after: Option<u64>,
        limit: Option<u32>,
    },
    #[returns(crate::state::Bid)]
    Bid { auction_id: u64, bid_id: u64 },
    /// The commitment a bidder must lock, computed by the contract itself so
    /// clients can check their own encoding.
    #[returns(CommitmentResponse)]
    Commitment {
        auction_id: u64,
        bidder: String,
        opening: Opening,
    },
}

#[cw_serde]
pub struct ConfigResponse {
    pub controller: String,
    pub denom: String,
}

#[cw_serde]
pub struct BidsResponse {
    pub bids: Vec<crate::state::Bid>,
}

#[cw_serde]
pub struct CommitmentResponse {
    pub commitment: HexBinary,
}
