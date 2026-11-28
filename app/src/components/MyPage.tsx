import { useEffect, useState } from "react";
import { parseAddress } from "@qorechain/qoresign";
import { BOND_ABI, balance, evm, evmAuctions, nativeBids, statusLabel, type NativeBid } from "../lib/chain";
import { DEPLOYMENT, fmtQor } from "../lib/config";
import type { Connected } from "../lib/wallet";

interface Row {
  auction: number;
  bid: NativeBid;
}

/** The connected account on both lanes: bonds on EVM, cash and bids on Native. */
export function MyPage({ wallet }: { wallet: Connected | null }) {
  const [bonds, setBonds] = useState<bigint | null>(null);
  const [qor, setQor] = useState<bigint | null>(null);
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    if (!wallet) return;
    (async () => {
      const evmAddr = parseAddress(wallet.address).hex as `0x${string}`;
      if (DEPLOYMENT.bond) setBonds(await evm.readContract({ address: DEPLOYMENT.bond, abi: BOND_ABI, functionName: "balanceOf", args: [evmAddr] }));
      setQor(await balance(wallet.address));
      const out: Row[] = [];
      for (const a of await evmAuctions()) {
        for (const b of await nativeBids(a.id).catch(() => [])) if (b.bidder === wallet.address) out.push({ auction: a.id, bid: b });
      }
      setRows(out);
    })();
  }, [wallet]);

  if (!wallet) return <p className="muted">Connect QoreX to see your bonds and bids.</p>;

  return (
    <div>
      <h2>My bonds</h2>
      <div className="pillars">
        <div className="card">
          <div className="lane-tag">EVM lane</div>
          <h3>{bonds === null ? "…" : bonds.toString()} bonds</h3>
          <p className="muted small">QBond, held at the same account as your qor1 address. Only accounts with an ML-DSA-87 key can hold it.</p>
        </div>
        <div className="card">
          <div className="lane-tag native">Native lane</div>
          <h3>{qor === null ? "…" : fmtQor(qor)}</h3>
          <p className="muted small">Your QOR. Locked bid cash is held by the escrow until settlement or reclaim.</p>
        </div>
      </div>
      <div className="card">
        <h3>My bids</h3>
        {rows.length === 0 ? (
          <p className="muted">No bids from this account yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Auction</th>
                <th>Bid</th>
                <th>Locked</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ auction, bid }) => (
                <tr key={`${auction}-${bid.id}`}>
                  <td>
                    <a href={`#/a/${auction}`}>#{auction}</a>
                  </td>
                  <td>{bid.id}</td>
                  <td>{fmtQor(bid.locked)}</td>
                  <td>
                    {statusLabel(bid.status)}
                    {typeof bid.status === "object" && ` (paid ${fmtQor(bid.status.won.paid)}, refunded ${fmtQor(BigInt(bid.locked) - BigInt(bid.status.won.paid))})`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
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
