import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getNetwork } from "@qorechain/sdk";

const preset = getNetwork("testnet");

/** qorechain-diana only: Sealbook never touches mainnet. */
export const NET = {
  chainId: preset.chainId,
  evmChainId: preset.evmChainId,
  rest: process.env.QORE_REST_URL?.trim() || preset.endpoints.rest,
  rpc: process.env.QORE_RPC_URL?.trim() || preset.endpoints.rpc,
  evmRpc: process.env.QORE_EVM_RPC_URL?.trim() || preset.endpoints.evmRpc,
  denom: "uqor",
  explorer: "https://explore.qore.network",
};

export const BRIDGE = "0x0000000000000000000000000000000000000901";
export const KEY_STATUS = "0x0000000000000000000000000000000000000a02";

/** Bound into every sealed bid, so an envelope cannot be opened as another app's. */
export const SEAL_PURPOSE = "sealbook-bid-v1";

/** Test-only keys live here, readable by the user alone. Never commit them. */
export const KEY_DIR = process.env.SEALBOOK_KEYS?.trim() || path.join(os.homedir(), ".config", "sealbook");

const here = path.dirname(fileURLToPath(import.meta.url));
/** The repository root; the relay, bundled into one file, points it at its copied data. */
export const REPO = process.env.SEALBOOK_REPO?.trim() || path.resolve(here, "..", "..");
/** Public addresses of the deployment (no secrets), committed with the repo. */
export const DEPLOYMENT_FILE = path.join(REPO, "deployments", "diana.json");
export const EVM_OUT = path.join(REPO, "evm", "out");
export const WASM_FILE = path.join(REPO, "native", "artifacts", "sealbook_escrow.wasm");

// The explorer opens on Mainnet unless told otherwise.
export const txLink = (hash: string) => `${NET.explorer}/tx/${hash}?network=testnet`;
