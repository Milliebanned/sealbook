import { verifyRecipientCard } from "@qorechain/qoreseal";
import { fetchKemKey, sealToAddresses } from "@qorechain/qoreseal/network";
import { fetchPqKeyStatus } from "@qorechain/qoresign/network";
import { NET, SEAL_PURPOSE } from "./config";

/** What a sealed bid carries. Only the issuer can open it. */
export interface SealedBid {
  v: 1;
  auctionId: string;
  bidder: string;
  price: string;
  qty: string;
  salt: string;
}

type Card = Parameters<typeof verifyRecipientCard>[0]["card"];

/** Check the issuer's recipient card against the keys registered on chain. */
export async function checkIssuerCard(issuer: string, card: unknown): Promise<void> {
  const kem = await fetchKemKey({ rest: NET.rest, address: issuer });
  if (!kem.registered || !kem.publicKey) throw new Error("the issuer has no ML-KEM-1024 key on chain");
  const pq = await fetchPqKeyStatus({ rest: NET.rest, address: issuer });
  if (!pq.publicKey) throw new Error("the issuer has no ML-DSA-87 key on chain");
  verifyRecipientCard({ card: card as Card, chainId: NET.chainId, address: issuer, mlkemPublicKey: kem.publicKey, pqPublicKey: pq.publicKey });
}

/** Seal in this browser to the issuer's ML-KEM-1024 key. Nothing leaves the page in clear. */
export async function sealBid(issuer: string, card: unknown, bid: SealedBid): Promise<Uint8Array> {
  return sealToAddresses({
    rest: NET.rest,
    chainId: NET.chainId,
    purpose: SEAL_PURPOSE,
    recipients: [{ address: issuer, card: card as Card }],
    plaintext: new TextEncoder().encode(JSON.stringify(bid)),
  });
}

export function toBase64(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}
