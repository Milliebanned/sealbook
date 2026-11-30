/**
 * Vercel entry for the relay: GET /api/info, POST /api/issue, POST /api/bid.
 * The logic is scripts/src/relay.ts; this file only does HTTP and CORS.
 * Secrets (SEALBOOK_MNEMONIC_DESK, SEALBOOK_MNEMONIC_GUEST) come from the
 * Vercel environment; the public deployment record and ABIs ship in ./data.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";

process.env.SEALBOOK_REPO ||= path.join(path.dirname(fileURLToPath(import.meta.url)), "data");

const ORIGINS = ["https://milliebanned.github.io", "http://localhost:4317", "http://localhost:5173", "http://localhost:4173"];

function send(req: IncomingMessage, res: ServerResponse, status: number, body: unknown) {
  const origin = String(req.headers.origin ?? "");
  if (ORIGINS.includes(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.statusCode = status;
  res.end(JSON.stringify(body));
}

async function body(req: IncomingMessage): Promise<any> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 64 * 1024) throw new Error("request too large");
  }
  return raw ? JSON.parse(raw) : {};
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method === "OPTIONS") return send(req, res, 204, null);
  const route = new URL(req.url ?? "/", "http://x").pathname.replace(/\/+$/, "");
  const relay = await import("../scripts/src/relay.js");
  try {
    if (route === "/api/info" && req.method === "GET") return send(req, res, 200, await relay.relayInfo());
    if (route === "/api/issue" && req.method === "POST") return send(req, res, 200, await relay.relayIssue(await body(req)));
    if (route === "/api/bid" && req.method === "POST") return send(req, res, 200, await relay.relayBid(await body(req)));
    return send(req, res, 404, { error: "not found" });
  } catch (e) {
    const status = e instanceof relay.RelayError ? e.status : 500;
    const message = e instanceof Error ? e.message : String(e);
    console.error(route, message);
    return send(req, res, status, { error: status === 500 ? `the chain refused or did not answer: ${message.slice(0, 200)}` : message });
  }
}
