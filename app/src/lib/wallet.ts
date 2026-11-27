import { getQorexNative, hasCapability, qorexSignAndBroadcast, type QorexSignAndBroadcastResult } from "@qorechain/qorex-types";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { fetchPqKeyStatus } from "@qorechain/qoresign/network";
import { NET } from "./config";

export interface Connected {
  address: string;
  pqRegistered: boolean;
}

export function qorexAvailable(): boolean {
  const n = getQorexNative();
  return !!n && hasCapability(n, "signAndBroadcast");
}

export async function connect(): Promise<Connected> {
  const n = getQorexNative();
  if (!n) throw new Error("QoreX is not installed. Install the QoreX extension (or open this page in the QoreX app) and switch it to Testnet.");
  await n.enable(NET.chainId);
  const key = await n.getKey(NET.chainId);
  const pq = await fetchPqKeyStatus({ rest: NET.rest, address: key.bech32Address }).catch(() => ({ registered: false }));
  return { address: key.bech32Address, pqRegistered: !!pq.registered };
}

/**
 * Execute the escrow with QoreX: QoreX shows the contract, the call and the
 * funds, adds the hybrid secp256k1 + ML-DSA-87 signature and broadcasts.
 */
export async function executeEscrow(
  sender: string,
  escrow: string,
  msg: unknown,
  funds: { denom: string; amount: string }[] = [],
  gasLimit = 1_500_000,
): Promise<QorexSignAndBroadcastResult> {
  const value = MsgExecuteContract.encode(
    MsgExecuteContract.fromPartial({ sender, contract: escrow, msg: new TextEncoder().encode(JSON.stringify(msg)), funds }),
  ).finish();
  const res = await qorexSignAndBroadcast({
    chainId: NET.chainId,
    messages: [{ typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract", value }],
    gasLimit,
  });
  if (res.code !== 0) throw new Error(`the transaction failed with code ${res.code} (${res.txHash})`);
  return res;
}
