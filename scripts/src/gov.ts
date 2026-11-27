import fs from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { EncodeObject } from "@cosmjs/proto-signing";
import { fetchCrossVmUpdateParams, qorechainRegistry } from "@qorechain/sdk";
import { MsgResetCircuitBreaker, MsgTripCircuitBreaker } from "cosmjs-types/cosmos/circuit/v1/tx";
import { AccessType } from "cosmjs-types/cosmwasm/wasm/v1/types";
import { MsgStoreCode } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import type { Any } from "cosmjs-types/google/protobuf/any";
import type { Account } from "./accounts.js";
import { NET, WASM_FILE } from "./config.js";
import { getJson, sendNative, type TxResult } from "./native.js";

const STORE_CODE = "/cosmwasm.wasm.v1.MsgStoreCode";
export const REPO_URL = process.env.SEALBOOK_REPO_URL ?? "the public Sealbook repository";
export const OPTIMIZER = "cosmwasm/optimizer-arm64:0.16.1";

export async function govAuthority(): Promise<string> {
  const r = await getJson<{ account: { base_account?: { address: string }; address?: string } }>("/cosmos/auth/v1beta1/module_accounts/gov");
  const a = r?.account.base_account?.address ?? r?.account.address;
  if (!a) throw new Error("could not read the gov module account");
  return a;
}

export function wasmInfo(file = WASM_FILE): { bytes: Buffer; sha256: string } {
  if (!fs.existsSync(file)) throw new Error(`${file} is missing: build it with the CosmWasm optimizer first (see README)`);
  const bytes = fs.readFileSync(file);
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function any(typeUrl: string, value: Uint8Array): Any {
  return { typeUrl, value };
}

function proposal(proposer: string, messages: Any[], title: string, summary: string, expedited: boolean): EncodeObject {
  return {
    typeUrl: "/cosmos.gov.v1.MsgSubmitProposal",
    value: {
      messages,
      initialDeposit: [{ denom: NET.denom, amount: expedited ? "50000000" : "10000000" }],
      proposer,
      metadata: "",
      title,
      summary,
      expedited,
    },
  };
}

/**
 * Proposal A: store the escrow's code. Upload is closed to accounts, so the
 * proposal resets the circuit breaker for MsgStoreCode, stores the code as the
 * governance account and trips the breaker again, in one atomic proposal.
 */
export async function proposeStore(acc: Account, expedited: boolean): Promise<TxResult> {
  const authority = await govAuthority();
  const { bytes, sha256 } = wasmInfo();
  const reset = MsgResetCircuitBreaker.encode(MsgResetCircuitBreaker.fromPartial({ authority, msgTypeUrls: [STORE_CODE] })).finish();
  const store = MsgStoreCode.encode(
    MsgStoreCode.fromPartial({
      sender: authority,
      wasmByteCode: gzipSync(bytes, { level: 9 }),
      instantiatePermission: { permission: AccessType.ACCESS_TYPE_EVERYBODY, addresses: [] },
    }),
  ).finish();
  const trip = MsgTripCircuitBreaker.encode(MsgTripCircuitBreaker.fromPartial({ authority, msgTypeUrls: [STORE_CODE] })).finish();
  const summary =
    `Stores sealbook-escrow 0.1.0 (sha256 ${sha256}, ${bytes.length} bytes, built reproducibly with ${OPTIMIZER} from native/ in ${REPO_URL}) ` +
    "for the Build Before Q-Day Cross-VM track. It is the Native-lane escrow of Sealbook, a sealed-bid bond issuance app: bidders lock " +
    "cash with ordinary hybrid-signed Native transactions, and the EVM contract SealbookHouse settles each auction atomically through the " +
    "0x0901 bridge, delivering bonds on EVM while the escrow pays the issuer and refunds the rest. It will be instantiated with no admin " +
    "(it can never be migrated) and a single immutable controller, the SealbookHouse contract; cash only ever moves to the issuer payout " +
    "fixed at auction creation or back to the bidder who locked it. Bounded at 40 bids per auction; needs only the iterator capability. " +
    "A second proposal will add the instance to bridge_allowed_targets with a pin.";
  const msg = proposal(
    acc.unified.cosmos,
    [any("/cosmos.circuit.v1.MsgResetCircuitBreaker", reset), any(STORE_CODE, store), any("/cosmos.circuit.v1.MsgTripCircuitBreaker", trip)],
    "Testnet: store sealbook-escrow, the Native escrow of a cross-VM sealed-bid bond auction",
    summary,
    expedited,
  );
  return sendNative(acc, [msg], { gas: Math.ceil(gzipSync(bytes, { level: 9 }).length * 1.34 * 150) + 3_000_000 });
}

/**
 * Proposal B: let the bridge call the escrow. MsgUpdateParams replaces the
 * whole parameter set, so every field is copied from the values in force
 * and only the target list and the pins grow by one entry.
 */
export async function proposeAllowlist(acc: Account, escrow: string, codeId: bigint, expedited: boolean): Promise<TxResult> {
  const authority = await govAuthority();
  const current = await fetchCrossVmUpdateParams({ rest: NET.rest });
  const target = `cosmwasm:${escrow}`;
  if (current.bridgeAllowedTargets.includes(target)) throw new Error(`${target} is already allowlisted`);
  const template = current.bridgeTargetPins[0];
  if (!template) throw new Error("no existing pin to copy the shape from");
  const pin = { ...template, target, codeId: codeId.toString(), historyLen: "1" };
  // Built directly: SDK 0.14's validator predates the svm: target that
  // governance added on 24 Nov and refuses the parameters now in force.
  const update = {
    typeUrl: "/qorechain.crossvm.v1.MsgUpdateParams",
    value: {
      ...current,
      authority,
      bridgeAllowedTargets: [...current.bridgeAllowedTargets, target],
      bridgeTargetPins: [...current.bridgeTargetPins, pin],
    },
  };
  const summary =
    `Adds the Sealbook escrow ${escrow} (code ${codeId}, no admin, history_len 1) to bridge_allowed_targets with a pin, so the ` +
    "SealbookHouse EVM contract can open and settle sealed-bid bond auctions in the same transaction as the bond delivery. " +
    "The escrow accepts open/finalize only from its controller SealbookHouse; bids come from hybrid-signed Native transactions. " +
    "All other cross-VM parameters and existing targets are unchanged.";
  const msg = proposal(
    acc.unified.cosmos,
    [qorechainRegistry().encodeAsAny(update)],
    "Testnet: allow cross-VM bridge calls to the Sealbook escrow",
    summary,
    expedited,
  );
  return sendNative(acc, [msg], { gas: 2_000_000 });
}

export async function proposalStatus(id: string) {
  const r = await getJson<{ proposal: { status: string; voting_end_time: string; failed_reason?: string; final_tally_result: Record<string, string> } }>(
    `/cosmos/gov/v1/proposals/${id}`,
  );
  if (!r) throw new Error(`proposal ${id} not found`);
  return r.proposal;
}

/** The code id whose checksum matches our build, if governance stored it. */
export async function findCodeId(sha256: string): Promise<string | undefined> {
  const r = await getJson<{ code_infos: Array<{ code_id: string; data_hash: string }> }>("/cosmwasm/wasm/v1/code?pagination.reverse=true&pagination.limit=50");
  return r?.code_infos.find((c) => c.data_hash.toLowerCase() === sha256.toLowerCase())?.code_id;
}
