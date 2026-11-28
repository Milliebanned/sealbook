/**
 * Q-Day drill: an attacker who holds only the victim's classical secp256k1
 * key (what a quantum computer would recover from its public key) tries
 * everything that key alone can do against a funded Sealbook account.
 * Every attempt and the chain's answer go to drill/log.json.
 *
 *   npm run drill            run every attack once and append to the log
 *
 * The victim is a test-only account whose classical key is published on
 * purpose in drill/VICTIM.md. It never held mainnet funds.
 */
import fs from "node:fs";
import path from "node:path";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, buildRegisterPqcKeyMsg, generatePqcRecoveryCode, openEvmWindowMsg, signProofOfPossession, unifiedAccountFromSeed, type UnifiedAccount } from "@qorechain/sdk";
import { createWalletClient, http, parseEther, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { MsgExecuteContract } from "cosmjs-types/cosmwasm/wasm/v1/tx";
import { loadAccount } from "./accounts.js";
import { NET, REPO } from "./config.js";
import { artifact, diana } from "./evm.js";
import { balance, getJson, registry } from "./native.js";
import { loadDeployment } from "./state.js";

const LOG = path.join(REPO, "drill", "log.json");
const ATTACKER = "qor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqph4dpvyp40"; // where stolen funds would go

interface Attempt {
  attack: string;
  stolen: boolean;
  answer: string;
}

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 240);

/** The attacker's view of the victim: the real classical key, and an ML-DSA-87 key that is NOT the registered one. */
async function attackerAccount(victimPrivateKey: Hex): Promise<UnifiedAccount> {
  return unifiedAccountFromSeed(Uint8Array.from(Buffer.from(victimPrivateKey.slice(2), "hex")), { recoveryCode: generatePqcRecoveryCode() });
}

async function nativeAttempt(acct: UnifiedAccount, mode: "classical" | "hybrid", messages: any[]): Promise<string> {
  const res = await getJson<{ account?: Record<string, any> }>(`/cosmos/auth/v1beta1/accounts/${acct.cosmos}`);
  const base = (res?.account?.base_account ?? res?.account ?? {}) as Record<string, string>;
  const signer = new EthNativeSigner(acct, { signMode: mode, rest: NET.rest, registry });
  const transport = await StargateClient.connect(NET.rpc);
  try {
    const r = await signer.signAndBroadcast(transport, {
      chainId: NET.chainId,
      accountNumber: BigInt(base.account_number ?? "0"),
      sequence: BigInt(base.sequence ?? "0"),
      fee: { amount: [{ denom: NET.denom, amount: "150000" }], gas: "1000000" },
      messages,
    });
    return r.code === 0 ? `ACCEPTED ${r.transactionHash}` : `refused (code ${r.code}): ${short(r.rawLog)}`;
  } catch (e) {
    return `refused: ${short(e)}`;
  } finally {
    transport.disconnect();
  }
}

async function main() {
  const d = loadDeployment();
  const victim = await loadAccount("victim");
  const key = victim.unified.privateKey as Hex;
  const atk = await attackerAccount(key);
  if (atk.cosmos !== victim.unified.cosmos) throw new Error("attacker view does not match the victim account");
  const before = await balance(victim.unified.cosmos);
  const attempts: Attempt[] = [];
  const run = async (attack: string, f: () => Promise<string>) => {
    const answer = await f().catch((e) => `refused: ${short(e)}`);
    attempts.push({ attack, stolen: answer.startsWith("ACCEPTED"), answer });
    console.log(`${answer.startsWith("ACCEPTED") ? "!! " : "ok "} ${attack}\n    ${answer}`);
  };

  const send = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: atk.cosmos, toAddress: ATTACKER, amount: [{ denom: NET.denom, amount: "1000000" }] } };
  await run("Send QOR with only the classical signature", () => nativeAttempt(atk, "classical", [send]));
  await run("Send QOR with a forged ML-DSA-87 signature (attacker's own key)", () => nativeAttempt(atk, "hybrid", [send]));
  await run("Open an EVM window to unlock the EVM lane", () =>
    nativeAttempt(atk, "classical", [openEvmWindowMsg({ sender: atk.cosmos, blocks: 100n, maxTxs: 5n, maxValue: 5_000_000n })]),
  );
  await run("Replace the registered ML-DSA-87 key with the attacker's", () => {
    const pop = signProofOfPossession({ chainId: NET.chainId, account: atk.cosmos, keypair: atk.pqc });
    return nativeAttempt(atk, "classical", [buildRegisterPqcKeyMsg(atk.cosmos, { pqcKeypair: atk.pqc, proofOfPossession: pop })]);
  });
  if (d.escrow) {
    const reclaim = {
      typeUrl: "/cosmwasm.wasm.v1.MsgExecuteContract",
      value: MsgExecuteContract.fromPartial({ sender: atk.cosmos, contract: d.escrow, msg: new TextEncoder().encode(JSON.stringify({ reclaim: { auction_id: 1, bid_id: 1 } })), funds: [] }),
    };
    await run("Pull locked bid cash out of the Sealbook escrow", () => nativeAttempt(atk, "classical", [reclaim]));
  }

  const wallet = createWalletClient({ account: privateKeyToAccount(key), chain: diana, transport: http(NET.evmRpc) });
  await run("Send QOR on the EVM lane with the classical key", async () => {
    const h = await wallet.sendTransaction({ to: "0x000000000000000000000000000000000000dEaD", value: parseEther("1"), gas: 21_000n });
    return `ACCEPTED ${h}`;
  });
  if (d.bond) {
    await run("Move the victim's bonds (QBond.transfer) on the EVM lane", async () => {
      const { abi } = artifact("QBond");
      const h = await wallet.writeContract({ address: d.bond as Hex, abi, functionName: "transfer", args: ["0x000000000000000000000000000000000000dEaD", 1n], gas: 200_000n });
      return `ACCEPTED ${h}`;
    });
  }

  const after = await balance(victim.unified.cosmos);
  const entry = {
    at: new Date().toISOString(),
    victim: victim.unified.cosmos,
    balanceBefore: before.toString(),
    balanceAfter: after.toString(),
    stolen: attempts.some((a) => a.stolen) || after < before,
    attempts,
  };
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const log = fs.existsSync(LOG) ? JSON.parse(fs.readFileSync(LOG, "utf8")) : [];
  log.unshift(entry);
  fs.writeFileSync(LOG, JSON.stringify(log.slice(0, 50), null, 2) + "\n");
  console.log(`\n${attempts.length} attacks, ${attempts.filter((a) => a.stolen).length} succeeded; balance ${before} -> ${after} uqor`);

}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
