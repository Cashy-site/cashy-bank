import { useEffect, useMemo, useState } from "react";
import type { VaultRow } from "../lib/types";
import { tokenAmount, usd } from "../lib/format";
import { UNVERIFIED_NOTE } from "../lib/security";
import { savePicked } from "../lib/session";

/** Blocked tokens (🔴) are never selectable. Verified and unverified ones are, if they have value. */
const selectable = (r: VaultRow) => r.tier !== "blocked" && (r.status === "safe" || r.status === "not-worth-it");
const TIER_ICON: Record<VaultRow["tier"], string> = { verified: "🟢", unverified: "🟡", blocked: "🔴" };
const TIER_LABEL: Record<VaultRow["tier"], string> = { verified: "Verified", unverified: "Unverified", blocked: "Blocked" };

export function Vault({
  rows,
  threshold,
  initialPicked,
  onBack,
  onPreview,
}: {
  rows: VaultRow[];
  threshold: number;
  /** Ticked token addresses from before a refresh; null = use the defaults (verified only). */
  initialPicked: string[] | null;
  onBack: () => void;
  onPreview: (selected: VaultRow[]) => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(() => {
    if (initialPicked) return new Set(initialPicked.filter((a) => rows.some((r) => r.address === a && selectable(r))));
    return new Set(rows.filter((r) => r.checked).map((r) => r.address));
  });
  useEffect(() => savePicked(threshold, [...picked]), [picked, threshold]);

  const visible = rows.filter((r) => r.status !== "above-limit");
  const above = rows.length - visible.length;
  const selected = useMemo(() => visible.filter((r) => picked.has(r.address) && selectable(r)), [visible, picked]);
  const total = selected.reduce((s, r) => s + r.valueUsd, 0);
  const gas = selected.reduce((s, r) => s + r.gasUsd, 0);
  const pickedUnverified = selected.some((r) => r.tier === "unverified");

  const toggle = (r: VaultRow) => {
    if (!selectable(r)) return;
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(r.address)) n.delete(r.address);
      else n.add(r.address);
      return n;
    });
  };

  // One table per chain (v1: Base only).
  const chains = [...new Set(visible.map((r) => r.chain))];
  const showValue = (r: VaultRow) => r.status !== "blocked" && r.status !== "no-route";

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
                  <tr key={r.address} className={`row ${r.status} tier-${r.tier}`} onClick={() => toggle(r)}>
                    <td>
                      {selectable(r) ? (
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
                          ■
                        </span>
                      )}
                    </td>
                    <td>
                      {/* Token names are plain text, never links. */}
                      <span className="sym">
                        <span className="tier-icon" aria-label={TIER_LABEL[r.tier]} title={TIER_LABEL[r.tier]}>
                          {TIER_ICON[r.tier]}
                        </span>{" "}
                        {r.symbol}
                      </span>
                      <span className="name">{r.name}</span>
                      {/* Phones hide the balance column; the balance shows here instead. */}
                      <span className="bal-inline">
                        {tokenAmount(r.balance, r.decimals)} {r.symbol}
                      </span>
                      {r.tier === "blocked" && r.reasons.length > 0 && <span className="why">Blocked: {r.reasons.join(" · ")}</span>}
                      {r.tier !== "blocked" && r.checks.length > 0 && <span className="checks">{r.checks.join(" · ")}</span>}
                      {r.tier !== "blocked" && r.reasons.length > 0 && <span className="why">⚠️ {r.reasons.join(" · ")}</span>}
                      {r.tier === "unverified" && <span className="unverified-note">{UNVERIFIED_NOTE}</span>}
                    </td>
                    <td className="num">{tokenAmount(r.balance, r.decimals)}</td>
                    <td className="num">{showValue(r) ? usd(r.valueUsd) : r.valueUsd >= 0.005 ? <span className="muted">≈{usd(r.valueUsd)}</span> : "–"}</td>
                    <td className="num">{showValue(r) ? usd(r.gasUsd, 3) : "–"}</td>
                    <td className="num">{showValue(r) ? usd(r.netUsd) : "–"}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
      <p className="small muted">
        🟢 verified and ticked · 🟡 unverified: our sell test passed but no database knows it, so it starts unticked · 🔴 blocked, never
        converted. ⚠️ means gas is more than 25% of the value. ETH keeps $0.30 back for future gas.
      </p>
      {pickedUnverified && <p className="small warn-text">You ticked an unverified token. Only convert tokens you recognise.</p>}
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
