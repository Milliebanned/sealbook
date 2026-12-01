/**
 * The demo relay (relay/ in the repo): lets a visitor without a wallet open
 * a demo auction or place a bid through two test-only accounts. Bids are
 * still sealed, time-locked and committed to in this browser; the relay
 * only broadcasts.
 */
export const RELAY_URL = import.meta.env.VITE_RELAY_URL ?? "https://sealbook-relay.vercel.app";

export interface RelayInfo {
  desk: { address: string; evm: string; qor: string; bonds: string };
  guest: { address: string; evm: string; qor: string };
  limits: { supply: [number, number]; minPriceUqor: [number, number]; closeInMinutes: [number, number]; lockUqor: number };
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${RELAY_URL}${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({ error: `relay answered HTTP ${r.status}` }));
  if (!r.ok) throw new Error(j.error ?? `relay answered HTTP ${r.status}`);
  return j as T;
}

let info: Promise<RelayInfo | null> | null = null;
/** Tries three times (a cold start or a slow chain read can fail once) before giving up. */
export function relayInfo(): Promise<RelayInfo | null> {
  info ??= (async () => {
    for (let i = 0; i < 3; i++) {
      try {
        return await call<RelayInfo>("/api/info");
      } catch {
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
      }
    }
    info = null; // let the next page view try again
    return null;
  })();
  return info;
}

export const relayIssue = (supply: number, minPriceUqor: number, closeInMinutes: number) =>
  call<{ auctionId: number; closeTime: number; createTx: string; publishTx: string }>("/api/issue", { supply, minPriceUqor, closeInMinutes });

export const relayBid = (auctionId: number, commitment: string, envelope: string, lockUqor: string) =>
  call<{ txHash: string; bidder: string }>("/api/bid", { auctionId, commitment, envelope, lockUqor });
