import { useMemo, useState } from "react";
import type { VaultRow } from "../lib/types";
import { tokenAmount, usd } from "../lib/format";

const SELECTABLE = new Set(["safe", "not-worth-it"]);

export function Vault({
  rows,
  threshold,
  onBack,
  onPreview,
}: {
  rows: VaultRow[];
  threshold: number;
  onBack: () => void;
  onPreview: (selected: VaultRow[]) => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(rows.filter((r) => r.checked).map((r) => r.address)));
  const visible = rows.filter((r) => r.status !== "above-limit");
  const above = rows.length - visible.length;
  const selected = useMemo(() => visible.filter((r) => picked.has(r.address) && SELECTABLE.has(r.status)), [visible, picked]);
  const total = selected.reduce((s, r) => s + r.valueUsd, 0);
  const gas = selected.reduce((s, r) => s + r.gasUsd, 0);

  const toggle = (r: VaultRow) => {
    if (!SELECTABLE.has(r.status)) return;
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(r.address)) n.delete(r.address);
      else n.add(r.address);
      return n;
    });
  };

  // One table per chain (v1: Base only).
  const chains = [...new Set(visible.map((r) => r.chain))];

  return (
    <section className="panel">
      <h2>
        <span className="sq" aria-hidden /> Vault
      </h2>
      {!visible.length && <p>No dust found on Base under {usd(threshold)}.</p>}
      {above > 0 && (
        <p className="small muted">
          {above} token{above > 1 ? "s are" : " is"} worth more than {usd(threshold)} and not shown. Raise the dust threshold to include them.
        </p>
      )}
      {chains.map((chain) => (
        <div key={chain} className="table-wrap">
          <h3>Base</h3>
          <table className="vault">
            <thead>
              <tr>
                <th aria-label="Pick" />
                <th>Token</th>
                <th className="num">Balance</th>
                <th className="num">Value</th>
                <th className="num">Gas</th>
                <th className="num">Net</th>
              </tr>
            </thead>
            <tbody>
              {visible
                .filter((r) => r.chain === chain)
                .map((r) => (
                  <tr key={r.address} className={`row ${r.status}`} onClick={() => toggle(r)}>
                    <td>
                      {SELECTABLE.has(r.status) ? (
                        <input
                          type="checkbox"
                          className="box"
                          checked={picked.has(r.address)}
                          onChange={() => toggle(r)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Convert ${r.symbol}`}
                        />
                      ) : (
                        <span className="nobox" aria-hidden>
                          {r.status === "blocked" ? "■" : "–"}
                        </span>
                      )}
                    </td>
                    <td>
                      {/* Token names are plain text, never links. */}
                      <span className="sym">
                        {r.status === "safe" ? "✅ " : r.status === "not-worth-it" ? "⚠️ " : r.status === "blocked" ? "🟥 " : ""}
                        {r.symbol}
                      </span>
                      <span className="name">{r.name}</span>
                      {r.reasons.length > 0 && <span className="why">{r.status === "blocked" ? "Blocked: " : ""}{r.reasons.join(" · ")}</span>}
                    </td>
                    <td className="num">{tokenAmount(r.balance, r.decimals)}</td>
                    <td className="num">{r.status === "blocked" || r.status === "no-route" ? "–" : usd(r.valueUsd)}</td>
                    <td className="num">{r.status === "blocked" || r.status === "no-route" ? "–" : usd(r.gasUsd, 3)}</td>
                    <td className="num">{r.status === "blocked" || r.status === "no-route" ? "–" : usd(r.netUsd)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
      <p className="small muted">
        ⚠️ means gas is more than 25% of the token's value: unticked, but you can still pick it. ETH keeps $0.30 back for future gas.
      </p>
      <div className="bar">
        <div>
          <strong>{usd(total)}</strong> in {selected.length} token{selected.length === 1 ? "" : "s"}
          <span className="muted"> · gas ≈ {usd(gas, 3)}</span>
        </div>
        <div className="bar-actions">
          <button className="btn ghost" onClick={onBack}>
            Back
          </button>
          <button className="btn" disabled={!selected.length} onClick={() => onPreview(selected)}>
            Preview
          </button>
        </div>
      </div>
    </section>
  );
}
