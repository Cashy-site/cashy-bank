import { useEffect, useRef, useState } from "react";
import type { AppConfig, VaultRow } from "../lib/types";
import { DUST_THRESHOLDS } from "../config/rules";
import { scanChain } from "../lib/scan";
import { httpApi } from "../lib/api";
import { usd } from "../lib/format";

const CHAINS = [
  { key: "base", label: "Base" },
  { key: "arbitrum", label: "Arbitrum" },
  { key: "optimism", label: "Optimism" },
] as const;

export function Scan({
  cfg,
  address,
  threshold,
  setThreshold,
  autoRun = false,
  onScanned,
}: {
  cfg: AppConfig;
  address: string;
  threshold: number;
  setThreshold: (n: number) => void;
  /** After a refresh on /vault or /preview: scan again straight away (read-only) to get back there. */
  autoRun?: boolean;
  onScanned: (rows: VaultRow[]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoStarted = useRef(false);
  // A scan that finishes after this screen closed (or the account changed) is thrown away.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const rows = await scanChain(httpApi, "base", address, threshold);
      if (mounted.current) onScanned(rows);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : "The scan failed. Try again.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  useEffect(() => {
    if (autoRun && !autoStarted.current) {
      autoStarted.current = true;
      void run();
    }
    // run() only reads state set before this effect; it must start once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun]);

  return (
    <section className="panel">
      <h2>
        <span className="sq" aria-hidden /> Scan
      </h2>
      <p className="label">Chains</p>
      <div className="chips">
        {CHAINS.map((c) => {
          // v1 converts on Base only. Arbitrum and Optimism arrive with the bridge (v2).
          const on = c.key === "base";
          return (
            <span key={c.key} className={on ? "chip on" : "chip off"} aria-disabled={!on}>
              <span className="sq" aria-hidden /> {c.label}
              {!on && <em>{cfg.chains[c.key] ? "next" : "soon"}</em>}
            </span>
          );
        })}
      </div>
      <p className="label">Dust threshold</p>
      <div className="chips" role="radiogroup" aria-label="Dust threshold">
        {DUST_THRESHOLDS.map((t) => (
          <button key={t} role="radio" aria-checked={threshold === t} className={threshold === t ? "chip on" : "chip"} onClick={() => setThreshold(t)}>
            {usd(t)}
          </button>
        ))}
      </div>
      <p className="small muted">Tokens worth {usd(threshold)} or less count as dust.</p>
      <button className="btn big" disabled={busy} onClick={run}>
        {busy ? "Scanning, checking and sell-testing tokens…" : "Scan my wallet"}
      </button>
      {error && <p className="err">{error}</p>}
    </section>
  );
}
