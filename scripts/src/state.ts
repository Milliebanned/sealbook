import fs from "node:fs";
import path from "node:path";
import { DEPLOYMENT_FILE } from "./config.js";
import type { RecipientCard } from "./seal.js";

/** Public facts about the deployment. No secrets ever go in here. */
export interface Deployment {
  network: "qorechain-diana";
  escrowCodeId?: string;
  escrowCodeHash?: string;
  escrow?: string;
  house?: string;
  houseQor?: string;
  bond?: string;
  issuer?: string;
  issuerEvm?: string;
  issuerCard?: RecipientCard;
  /** SealbookKeys: the per-auction sealing key and its 2-of-3 release rule. */
  keys?: string;
  /** The first SealbookKeys (no ML-DSA-87 checks), still holding the keys of older auctions. */
  keysLegacy?: string;
  /** The no-wallet demo relay and its two test-only accounts (public addresses only). */
  relay?: { url: string; desk: string; deskEvm: string; guest: string };
  /** Key holders' published recipient cards, by account name. */
  holders?: Record<string, { address: string; evm: string; card: RecipientCard }>;
  /** Transactions worth showing a juror, by label. */
  evidence: Record<string, string>;
}

export function loadDeployment(): Deployment {
  if (!fs.existsSync(DEPLOYMENT_FILE)) return { network: "qorechain-diana", evidence: {} };
  return JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, "utf8"));
}

export function saveDeployment(d: Deployment): void {
  fs.mkdirSync(path.dirname(DEPLOYMENT_FILE), { recursive: true });
  fs.writeFileSync(DEPLOYMENT_FILE, JSON.stringify(d, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
}

export function record(d: Deployment, label: string, hash: string): void {
  d.evidence[label] = hash;
  saveDeployment(d);
}

export function need<K extends keyof Deployment>(d: Deployment, key: K, hint: string): NonNullable<Deployment[K]> {
  const v = d[key];
  if (v === undefined || v === null) throw new Error(`${String(key)} is not set yet: ${hint}`);
  return v as NonNullable<Deployment[K]>;
}
