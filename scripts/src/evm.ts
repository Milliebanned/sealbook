import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, type Abi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buildRegisterPqcKeyMsg, fetchPqcStatus, openEvmWindowMsg, signProofOfPossession } from "@qorechain/sdk";
import { evmWindowCost, evmWindowStatus } from "@qorechain/evm";
import type { Account } from "./accounts.js";
import { EVM_OUT, NET, REPO } from "./config.js";
import { sendNative, type TxResult } from "./native.js";

export const diana = defineChain({
  id: NET.evmChainId ?? 9800,
  name: "QoreChain Diana testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [NET.evmRpc] } },
});

export const publicClient = createPublicClient({ chain: diana, transport: http(NET.evmRpc) });

export function walletFor(acc: Account) {
  return createWalletClient({ account: privateKeyToAccount(acc.unified.privateKey as Hex), chain: diana, transport: http(NET.evmRpc) });
}

/** ABI and bytecode from `forge build` (evm/out). */
export function artifact(contract: string): { abi: Abi; bytecode: Hex } {
  const f = path.join(EVM_OUT, `${contract}.sol`, `${contract}.json`);
  if (!fs.existsSync(f)) {
    // Without a Foundry build (the relay), the committed ABIs are enough to call the contracts.
    const abiOnly = path.join(REPO, "scripts", "abi", `${contract}.json`);
    if (fs.existsSync(abiOnly)) return { abi: JSON.parse(fs.readFileSync(abiOnly, "utf8")).abi as Abi, bytecode: "0x" };
    throw new Error(`${f} is missing: run  forge build  in evm/ first`);
  }
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  return { abi: j.abi as Abi, bytecode: j.bytecode.object as Hex };
}

/**
 * Register the account's ML-DSA-87 key with a proof of possession. It is the
 * only transaction the chain accepts with the classical signature alone;
 * every later one must carry both signatures.
 */
export async function ensurePqcKey(acc: Account): Promise<TxResult | "already"> {
  const s = await fetchPqcStatus({ rest: NET.rest, address: acc.unified.cosmos });
  if (s.registered) return "already";
  const proofOfPossession = signProofOfPossession({ chainId: NET.chainId, account: acc.unified.cosmos, keypair: acc.unified.pqc });
  const msg = buildRegisterPqcKeyMsg(acc.unified.cosmos, { pqcKeypair: acc.unified.pqc, proofOfPossession });
  return sendNative(acc, [msg], { mode: "classical" });
}

/**
 * Open an EVM window: the only way the account's EVM transactions are let in.
 * With `targets` the window admits only calls to those contracts (and refuses
 * contract creation); without, it is a short window for deployments.
 */
/** Fee cap the window budgets for. The base fee was ~255 gwei on 27 Nov; keep headroom. */
const WINDOW_FEE_CAP = 600_000_000_000n;

export async function openWindow(
  acc: Account,
  opts: { txs: number; gas?: bigint; blocks?: number; targets?: string[]; value?: bigint },
): Promise<TxResult> {
  // The window counts value plus gas limit x fee cap of every admitted tx.
  const perTx = evmWindowCost({ gas: opts.gas ?? 6_000_000n, maxFeePerGas: WINDOW_FEE_CAP });
  const msg = openEvmWindowMsg({
    sender: acc.unified.cosmos,
    blocks: BigInt(opts.blocks ?? 300),
    maxTxs: BigInt(opts.txs),
    maxValue: (opts.value ?? 0n) + perTx * BigInt(opts.txs),
    ...(opts.targets ? { allowedTargets: opts.targets } : {}),
  });
  const tx = await sendNative(acc, [msg]);
  // Opening advances the account's EVM nonce; let it land before sending.
  await new Promise((ok) => setTimeout(ok, 8000));
  return tx;
}

export async function windowStatus(acc: Account) {
  return evmWindowStatus({ rest: NET.rest, address: acc.unified.cosmos });
}

export async function deploy(acc: Account, contract: string, args: unknown[] = []): Promise<{ address: Hex; hash: Hex }> {
  const { abi, bytecode } = artifact(contract);
  const hash = await walletFor(acc).deployContract({ abi, bytecode, args, gas: 5_000_000n });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== "success" || !r.contractAddress) throw new Error(`deploying ${contract} failed: ${hash}`);
  return { address: r.contractAddress, hash };
}

export async function write(acc: Account, contract: string, address: Hex, functionName: string, args: unknown[], gas = 3_000_000n): Promise<Hex> {
  const { abi } = artifact(contract);
  const hash = await walletFor(acc).writeContract({ address, abi, functionName, args, gas });
  const r = await publicClient.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${contract}.${functionName} reverted: ${hash}`);
  return hash;
}

export async function read<T = unknown>(contract: string, address: Hex, functionName: string, args: unknown[] = []): Promise<T> {
  const { abi } = artifact(contract);
  return (await publicClient.readContract({ address, abi, functionName, args })) as T;
}
