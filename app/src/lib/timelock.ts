/**
 * The outer layer of every bid: a drand time-lock to the round that follows
 * the close of bidding (tlock, quicknet: one round every 3 seconds, run by
 * the League of Entropy, independent organisations).
 *
 * The inner layer is the ML-KEM-1024 envelope to the auction key, whose
 * shares the issuer deals. Before close, opening a bid needs both the drand
 * round, which does not exist yet, and two key shares. So nobody can read a
 * bid early, including us: we hold the shares, but not the round. After
 * close the round is public, anyone peels the outer layer, and the shares
 * open the inner one.
 *
 * Format: "SBTL1:" followed by the armored tlock ciphertext (age format).
 */
import { mainnetClient, roundAt, timelockDecrypt, timelockEncrypt, Buffer } from "tlock-js";

export const TIMELOCK_MAGIC = "SBTL1:";
const client = mainnetClient();

/** The first drand round published after `closeTime` (unix seconds). */
export async function closeRound(closeTime: number): Promise<number> {
  const info = await client.chain().info();
  return roundAt(closeTime * 1000, info) + 1;
}

export async function timelockSeal(closeTime: number, inner: Uint8Array): Promise<Uint8Array> {
  const armored = await timelockEncrypt(await closeRound(closeTime), Buffer.from(inner), client);
  return new TextEncoder().encode(TIMELOCK_MAGIC + armored);
}

export function isTimelocked(envelope: Uint8Array): boolean {
  return new TextDecoder().decode(envelope.subarray(0, TIMELOCK_MAGIC.length)) === TIMELOCK_MAGIC;
}

/** The drand round a time-locked envelope opens at, read from its age header. */
export function timelockRound(envelope: Uint8Array): number | undefined {
  const armored = new TextDecoder().decode(envelope.subarray(TIMELOCK_MAGIC.length));
  const body = armored.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
  const header = Buffer.from(body, "base64").toString("latin1");
  const m = header.match(/-> tlock (\d+) /);
  return m ? Number(m[1]) : undefined;
}

/** Peel the time-lock. Throws "too early" until the round is published. */
export async function timelockOpen(envelope: Uint8Array): Promise<Uint8Array> {
  const armored = new TextDecoder().decode(envelope.subarray(TIMELOCK_MAGIC.length));
  return Uint8Array.from(await timelockDecrypt(armored, client));
}
