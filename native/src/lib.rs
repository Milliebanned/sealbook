//! sealbook-escrow: the Native-lane half of Sealbook.
//!
//! Bidders lock cash here with ordinary Native transactions, which QoreChain
//! only accepts with a hybrid secp256k1 + ML-DSA-87 signature. The EVM-lane
//! SealbookHouse contract opens auctions and, in the same transaction that
//! delivers the bonds, finalizes them here through the CrossVM bridge
//! (0x...0901). Cash only ever moves to the issuer's fixed payout address or
//! back to the bidder who locked it.

pub mod contract;
pub mod error;
pub mod logic;
pub mod msg;
pub mod state;

#[cfg(test)]
mod conformance;
#[cfg(test)]
mod tests;

use cosmwasm_std::{entry_point, Binary, Deps, DepsMut, Env, MessageInfo, Response, StdResult};

use crate::error::ContractError;
use crate::msg::{ExecuteMsg, InstantiateMsg, QueryMsg};

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn instantiate(deps: DepsMut, env: Env, info: MessageInfo, msg: InstantiateMsg) -> Result<Response, ContractError> {
    contract::instantiate(deps, env, info, msg)
}

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn execute(deps: DepsMut, env: Env, info: MessageInfo, msg: ExecuteMsg) -> Result<Response, ContractError> {
    contract::execute(deps, env, info, msg)
}

#[cfg_attr(not(feature = "library"), entry_point)]
pub fn query(deps: Deps, env: Env, msg: QueryMsg) -> StdResult<Binary> {
    contract::query(deps, env, msg)
}
