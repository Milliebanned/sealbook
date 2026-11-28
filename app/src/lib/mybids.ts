import type { SealedBid } from "./seal";

/**
 * The bidder's own openings, kept in this browser so they can self-reveal
 * after close. They are secret until the auction closes: never share them.
 */
const KEY = "sealbook:my-bids:v1";

export interface MyBid extends SealedBid {
  /** Matches the bid on chain, so its id can be found later. */
  commitment?: string;
  bidId?: number;
  txHash?: string;
  lockedUqor: string;
  savedAt: number;
}

function all(): MyBid[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as MyBid[];
  } catch {
    return [];
  }
}

function save(bids: MyBid[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(bids));
  } catch {
    /* storage blocked: the backup download is the fallback */
  }
}

export function myBids(bidder: string, auctionId: string): MyBid[] {
  return all().filter((b) => b.bidder === bidder && b.auctionId === auctionId);
}

/** Saved before the transaction is sent, so the opening is never lost. */
export function rememberBid(b: MyBid) {
  save([...all().filter((x) => x.salt !== b.salt), b]);
}

export function attachBidId(salt: string, bidId: number, txHash: string) {
  save(all().map((b) => (b.salt === salt ? { ...b, bidId, txHash } : b)));
}

export function downloadBackup(b: MyBid) {
  const blob = new Blob([JSON.stringify(b, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `sealbook-bid-a${b.auctionId}-${b.salt.slice(0, 8)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}
