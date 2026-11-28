import { StargateClient } from "@cosmjs/stargate";
import type { EncodeObject } from "@cosmjs/proto-signing";
import { EthNativeSigner, qorechainRegistry } from "@qorechain/sdk";
import { MsgExecuteContract, MsgInstantiateContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import type { Account } from "./accounts.js";
import { NET } from "./config.js";

export interface TxResult {
  hash: string;
  height: number;
  /** Raw tx_response from REST, for events and data. */
  response: { code: number; raw_log: string; events?: Array<{ type: string; attributes: Array<{ key: string; value: string }> }>; data?: string };
}

export async function getJson<T = any>(p: string): Promise<T | null> {
  const r = await fetch(`${NET.rest}${p}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GET ${p}: HTTP ${r.status}`);
  return (await r.json()) as T;
}

export async function balance(address: string, denom = NET.denom): Promise<bigint> {
  const b = await getJson<{ balance?: { amount: string } }>(`/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${encodeURIComponent(denom)}`);
  return BigInt(b?.balance?.amount ?? "0");
}

async function sequence(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await getJson<{ account?: Record<string, any> }>(`/cosmos/auth/v1beta1/accounts/${address}`);
  if (!res?.account) throw new Error(`${address} does not exist on chain yet: fund it from the faucet first`);
  const acc = (res.account.base_account ?? res.account) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

async function waitForTx(hash: string): Promise<TxResult> {
  for (let i = 0; i < 40; i++) {
    const tx = await getJson<{ tx_response: TxResult["response"] & { height: string } }>(`/cosmos/tx/v1beta1/txs/${hash}`);
    if (tx) {
      if (tx.tx_response.code !== 0) throw new Error(`tx ${hash} failed in block: ${tx.tx_response.raw_log}`);
      return { hash, height: Number(tx.tx_response.height), response: tx.tx_response };
    }
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  throw new Error(`tx ${hash} was not committed in time`);
}

/**
 * Sign and broadcast native messages. "hybrid" (secp256k1 + ML-DSA-87) is the
 * norm; "classical" is only for registering the ML-DSA-87 key itself.
 */
export async function sendNative(
  acc: Account,
  messages: EncodeObject[],
  opts: { mode?: "hybrid" | "classical"; gas?: number; memo?: string } = {},
): Promise<TxResult> {
  const { accountNumber, sequence: seq } = await sequence(acc.unified.cosmos);
  const gas = opts.gas ?? 1_000_000;
  // Above the 0.1 uqor/gas floor, with room for the large hybrid signature.
  const fee = { amount: [{ denom: NET.denom, amount: String(Math.ceil(gas * 0.15)) }], gas: String(gas) };
  const signer = new EthNativeSigner(acc.unified, { signMode: opts.mode ?? "hybrid", rest: NET.rest, registry });
  const transport = await StargateClient.connect(NET.rpc);
  try {
    const res = await signer.signAndBroadcast(transport, {
      chainId: NET.chainId,
      accountNumber,
      sequence: seq,
      fee,
      memo: opts.memo ?? "",
      messages,
    });
    if (res.code !== 0) throw new Error(`refused (code ${res.code}): ${res.rawLog ?? ""}`);
    return await waitForTx(res.transactionHash);
  } finally {
    transport.disconnect();
  }
}

/** The SDK registry plus the CosmWasm messages Sealbook sends. */
export const registry = qorechainRegistry([
  ["/cosmwasm.wasm.v1.MsgExecuteContract", MsgExecuteContract],
  ["/cosmwasm.wasm.v1.MsgInstantiateContract", MsgInstantiateContract],
]);

const utf8 = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));

export function wasmExecute(sender: string, contract: string, msg: unknown, funds: { denom: string; amount: string }[] = []): EncodeObject {
  return {
    typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
    value: MsgExecuteContract.fromPartial({ sender, contract, msg: utf8(msg), funds }),
  };
}

export function wasmInstantiate(sender: string, codeId: bigint, label: string, msg: unknown): EncodeObject {
  // No admin: the code can never be migrated, which also keeps the bridge pin valid.
  return {
    typeUrl: "/cosmwasm.wasm.v1.MsgInstantiateContract",
    value: MsgInstantiateContract.fromPartial({ sender, admin: "", codeId, label, msg: utf8(msg), funds: [] }),
  };
}

export async function querySmart<T = any>(contract: string, msg: unknown): Promise<T> {
  const q = Buffer.from(JSON.stringify(msg)).toString("base64");
  const r = await getJson<{ data: T }>(`/cosmwasm/wasm/v1/contract/${contract}/smart/${encodeURIComponent(q)}`);
  if (!r) throw new Error(`contract ${contract} not found`);
  return r.data;
}

/** First attribute `key` of the first event of `type` in a tx. */
export function eventAttr(tx: TxResult, type: string, key: string): string | undefined {
  for (const e of tx.response.events ?? []) {
    if (e.type !== type) continue;
    const a = e.attributes.find((x) => x.key === key);
    if (a) return a.value;
  }
  return undefined;
}
