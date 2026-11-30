import { useEffect, useState } from "react";
import { parseAddress } from "@qorechain/qoresign";
import { BOND_ABI, balance, evm, evmAuctions, nativeBids, statusLabel, type NativeBid } from "../lib/chain";
import { DEPLOYMENT, fmtQor } from "../lib/config";
import type { Connected } from "../lib/wallet";

interface Row {
  auction: number;
  bid: NativeBid;
}

/** The demo bidders the keeper bids with, so anyone can look without a wallet. */
const DEMO: [string, string][] = [
  ["alice", "qor1lz3m6g5ffe7hrdjtyvaxlht3p97q8e7zca0cyk"],
  ["bob", "qor1svr9rklsf396cndy7360v6rkhekat7qvmvct4j"],
  ["carol", "qor1js8tawl0mcxvdpk5v9gdx4nuqqjlrwfa5t23yp"],
];

function valid(a: string): boolean {
  try {
    parseAddress(a);
    return true;
  } catch {
    return false;
  }
}

/** Any account on both lanes: bonds on EVM, cash and bids on Native. */
export function MyPage({ wallet }: { wallet: Connected | null }) {
  const [viewing, setViewing] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [bonds, setBonds] = useState<bigint | null>(null);
  const [qor, setQor] = useState<bigint | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const address = viewing ?? wallet?.address ?? null;
  const own = !!wallet && address === wallet.address;

  useEffect(() => {
    if (!address) return;
    setBonds(null);
    setQor(null);
    setRows(null);
    (async () => {
      const evmAddr = parseAddress(address).hex as `0x${string}`;
      if (DEPLOYMENT.bond) setBonds(await evm.readContract({ address: DEPLOYMENT.bond, abi: BOND_ABI, functionName: "balanceOf", args: [evmAddr] }));
      setQor(await balance(address));
      const out: Row[] = [];
      for (const a of await evmAuctions()) {
        for (const b of await nativeBids(a.id).catch(() => [])) if (b.bidder === address) out.push({ auction: a.id, bid: b });
      }
      setRows(out);
    })();
  }, [address]);

  const picker = (
    <div className="viewer">
      <span className="quiet small">{wallet ? "Or look at" : "No wallet needed to look:"}</span>
      {wallet && (
        <button className={`chip ${own ? "on" : ""}`} onClick={() => setViewing(null)}>
          my account
        </button>
      )}
      {DEMO.map(([name, a]) => (
        <button key={a} className={`chip ${address === a ? "on" : ""}`} onClick={() => setViewing(a)}>
          {name} (demo bidder)
        </button>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid(input.trim())) setViewing(input.trim());
        }}
      >
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="any qor1… address" />
        <button className="chip" disabled={!valid(input.trim())}>
          View
        </button>
      </form>
    </div>
  );

  return (
    <div className="page">
      <div className="page-head">
        <span className="eyebrow">{own ? "My bonds" : "Accounts"}</span>
        <h1>
          Bonds on one lane.
          <br />
          <span className="accent">Cash on the other.</span>
        </h1>
      </div>
      {picker}
      {!address ? (
        <p className="quiet">Connect QoreX to see your own bonds and bids, or pick a demo bidder above.</p>
      ) : (
        <>
          <p className="quiet small mono">{address}</p>
          <div className="figures">
            <div>
              <b>{bonds === null ? "…" : bonds.toString()}</b>
              <span>bonds (QBond, EVM lane)</span>
            </div>
            <div>
              <b>{qor === null ? "…" : fmtQor(qor)}</b>
              <span>balance (Native lane)</span>
            </div>
            <div>
              <b>{rows === null ? "…" : rows.length}</b>
              <span>bids placed</span>
            </div>
            <div>
              <b>{rows === null ? "…" : rows.filter((r) => typeof r.bid.status === "object").length}</b>
              <span>bids that won bonds</span>
            </div>
          </div>
          <section className="block">
            <h2>Bids</h2>
            {rows === null ? (
              <p className="quiet">Reading both lanes…</p>
            ) : rows.length === 0 ? (
              <p className="quiet">No bids from this account yet.</p>
            ) : (
              <ol className="rows">
                {rows.map(({ auction, bid }) => (
                  <li key={`${auction}-${bid.id}`}>
                    <a href={`#/a/${auction}`}>
                      Auction {auction} · bid {bid.id}
                    </a>
                    <span className="quiet">locked {fmtQor(bid.locked)}</span>
                    <span>{statusLabel(bid.status)}</span>
                    <span className="quiet">
                      {typeof bid.status === "object"
                        ? `refunded ${fmtQor(BigInt(bid.locked) - BigInt(bid.status.won.paid))}`
                        : bid.status === "lost" || bid.status === "invalid"
                          ? `refunded ${fmtQor(bid.locked)}`
                          : ""}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function GetStarted() {
  return (
    <div className="card">
      <h3>Get started in four steps</h3>
      <ol className="guide">
        <li>
          Install the <b>QoreX</b> wallet (browser extension or app) and switch it to <b>Testnet</b>.
        </li>
        <li>
          Get free test QOR from the{" "}
          <a href="https://dashboard.qorechain.io/faucet" target="_blank" rel="noreferrer">
            faucet
          </a>
          . Test tokens have no value.
        </li>
        <li>
          In QoreX, register your account's <b>ML-DSA-87</b> key (once). After that every transaction you sign carries a post-quantum signature.
        </li>
        <li>
          Open an auction, enter a price and a quantity, and press <b>Seal and lock</b>. Come back after close: the bonds arrive in your account,
          and anything not spent is refunded, in the same transaction.
        </li>
      </ol>
    </div>
  );
}
