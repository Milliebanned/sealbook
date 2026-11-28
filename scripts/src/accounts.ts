import fs from "node:fs";
import path from "node:path";
import { deriveUnifiedAccount, generateMnemonic, type UnifiedAccount } from "@qorechain/sdk";
import { deriveCanonicalPqKey, deriveClassicalKey, type ClassicalKey, type PqKeyPair } from "@qorechain/qoresign";
import { deriveSealKeys } from "@qorechain/qoreseal";
import { KEY_DIR } from "./config.js";

/**
 * One test account, seen by every library the same way: the SDK's unified
 * eth-native account (0x and qor1 are the same 20 bytes), QoreSign's view of
 * the same keys (for recipient cards), and its QoreSeal encryption keys.
 */
export interface Account {
  name: string;
  unified: UnifiedAccount;
  classical: ClassicalKey;
  pq: PqKeyPair;
  sealKeys: (index?: number) => ReturnType<typeof deriveSealKeys>;
  kemIndex: number;
}

interface SavedAccount {
  mnemonic: string;
  kemIndex: number;
}

const NAME = /^[a-z][a-z0-9-]{0,19}$/;

function file(name: string): string {
  if (!NAME.test(name)) throw new Error(`account names are short and lowercase, like "issuer" or "alice" (got "${name}")`);
  return path.join(KEY_DIR, `${name}.json`);
}

export function accountExists(name: string): boolean {
  return fs.existsSync(file(name));
}

export async function createAccount(name: string): Promise<Account> {
  const f = file(name);
  if (fs.existsSync(f)) throw new Error(`account "${name}" already exists`);
  fs.mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 });
  const saved: SavedAccount = { mnemonic: generateMnemonic(), kemIndex: 0 };
  fs.writeFileSync(f, JSON.stringify(saved), { mode: 0o600 });
  return loadAccount(name);
}

/** In CI the keeper gets test-only mnemonics from secrets, e.g. SEALBOOK_MNEMONIC_ISSUER. */
function fromEnv(name: string): SavedAccount | undefined {
  const m = process.env[`SEALBOOK_MNEMONIC_${name.toUpperCase().replace(/-/g, "_")}`]?.trim();
  return m ? { mnemonic: m, kemIndex: 0 } : undefined;
}

export function hasAccount(name: string): boolean {
  return !!fromEnv(name) || fs.existsSync(file(name));
}

export async function loadAccount(name: string): Promise<Account> {
  const f = file(name);
  const env = fromEnv(name);
  if (!env && !fs.existsSync(f)) throw new Error(`no account "${name}": create it with  npm run sb -- account new ${name}`);
  const saved = env ?? (JSON.parse(fs.readFileSync(f, "utf8")) as SavedAccount);
  const unified = await deriveUnifiedAccount(saved.mnemonic, 0);
  const classical = deriveClassicalKey({ mnemonic: saved.mnemonic, type: "eth_secp256k1" });
  const pq = deriveCanonicalPqKey({ mnemonic: saved.mnemonic, address: unified.cosmos });
  return {
    name,
    unified,
    classical,
    pq,
    kemIndex: saved.kemIndex,
    sealKeys: (index = saved.kemIndex) => deriveSealKeys({ mnemonic: saved.mnemonic, index }),
  };
}

export function listAccounts(): string[] {
  if (!fs.existsSync(KEY_DIR)) return [];
  return fs
    .readdirSync(KEY_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5))
    .filter((n) => NAME.test(n))
    .sort();
}
