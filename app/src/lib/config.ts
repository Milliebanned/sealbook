import deployment from "../../../deployments/diana.json";

export const NET = {
  chainId: "qorechain-diana",
  evmChainId: 9800,
  rest: "https://api-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
  denom: "uqor",
  explorer: "https://explore.qore.network",
};

export const BRIDGE = "0x0000000000000000000000000000000000000901";
export const SEAL_PURPOSE = "sealbook-bid-v1";
export const REPO = "https://github.com/Milliebanned/sealbook";

export interface Deployment {
  escrowCodeId?: string;
  escrowCodeHash?: string;
  escrow?: string;
  house?: `0x${string}`;
  houseQor?: string;
  bond?: `0x${string}`;
  issuer?: string;
  issuerEvm?: string;
  issuerCard?: unknown;
  keys?: `0x${string}`;
  /** The first SealbookKeys, still holding the keys of older auctions. */
  keysLegacy?: `0x${string}`;
  holders?: Record<string, { address: string; evm: string }>;
  evidence: Record<string, string>;
}

export const DEPLOYMENT = deployment as unknown as Deployment;

// The explorer opens on Mainnet unless told otherwise.
export const txUrl = (hash: string) => `${NET.explorer}/tx/${hash}?network=testnet`;
export const addrUrl = (a: string) => `${NET.explorer}/address/${a}?network=testnet`;

export const fmtQor = (uqor: bigint | string | number) => {
  const n = Number(BigInt(uqor)) / 1e6;
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 6 })} QOR`;
};

export const short = (a: string, n = 8) => (a.length > 2 * n + 3 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a);
