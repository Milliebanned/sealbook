use cosmwasm_std::{OverflowError, StdError};
use thiserror::Error;

#[derive(Error, Debug, PartialEq)]
pub enum ContractError {
    #[error("{0}")]
    Std(#[from] StdError),
    #[error("{0}")]
    Overflow(#[from] OverflowError),
    #[error("only the controller (SealbookHouse on the EVM lane) may do this")]
    NotController,
    #[error("only the bidder may do this")]
    NotBidder,
    #[error("auction {0} already exists")]
    AuctionExists(u64),
    #[error("auction parameters are invalid: {0}")]
    BadAuction(&'static str),
    #[error("auction is not open")]
    NotOpen,
    #[error("bidding is closed")]
    BiddingClosed,
    #[error("bidding is still running")]
    BiddingRunning,
    #[error("the finalize deadline has passed")]
    DeadlinePassed,
    #[error("the finalize deadline has not passed yet")]
    DeadlineNotReached,
    #[error("send exactly one coin of {0}, more than zero")]
    BadFunds(String),
    #[error("the commitment must be 32 bytes")]
    BadCommitment,
    #[error("the envelope must be 1 to {0} bytes")]
    BadEnvelope(usize),
    #[error("the salt must be 32 bytes")]
    BadSalt,
    #[error("bids must come from a 20-byte account, so bonds can be delivered to the same account on the EVM lane")]
    NotAnAccount,
    #[error("this auction already has the maximum of {0} bids")]
    TooManyBids(u64),
    #[error("bid {0} not found")]
    BidNotFound(u64),
    #[error("bid {0} was already revealed")]
    AlreadyRevealed(u64),
    #[error("the opening of bid {0} does not match its commitment")]
    OpeningMismatch(u64),
    #[error("finalize must list every bid exactly once")]
    IncompleteOpenings,
    #[error("bid {0} cannot be reclaimed")]
    NotReclaimable(u64),
}
