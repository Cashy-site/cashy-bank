import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AppConfig, VaultRow } from "../lib/types";
import { buildPreview, firstRound, isUsdcRow, usdcOnly, type Preview } from "../lib/plan";
import { httpApi, loadFeel } from "../lib/api";
import { bps, cashy, pct, usd } from "../lib/format";
import { SLIPPAGE_CHOICES_BPS, MAX_SLIPPAGE_BPS } from "../config/rules";
import { USDC_DECIMALS } from "../config/tokens";
import { toNumber } from "../lib/math";

export function PreviewScreen({
  cfg,
  rows,
  preview,
  setPreview,
  onBack,
  onSplit,
  onSign,
}: {
  cfg: AppConfig;
  rows: VaultRow[];
  preview: Preview | null;
  setPreview: (p: Preview | null) => void;
  onBack: () => void;
  onSplit: (rows: VaultRow[]) => void;
  onSign: () => void;
}) {
  const [slippage, setSlippage] = useState(Math.min(cfg.defaultSlippageBps, MAX_SLIPPAGE_BPS));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: feel } = useQuery({ queryKey: ["feel"], queryFn: loadFeel, refetchInterval: 60_000, staleTime: 30_000 });

  useEffect(() => {
    let live = true;
    setBusy(true);
    setError(null);
    buildPreview(httpApi, rows, { slippageBps: slippage, warnImpactBps: cfg.warnImpactBps, maxImpactBps: cfg.maxImpactBps })
      .then((p) => live && setPreview(p))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Could not get a quote."))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [rows, slippage, cfg.warnImpactBps, cfg.maxImpactBps, setPreview]);

  const feeBps = feel?.marketFeeBps ?? null;
  const p = preview;
  const canSplit = rows.length > 1;
  const canUsdc = rows.some((r) => !isUsdcRow(r));

  return (
    <section className="panel">
      <h2>
        <span className="sq" aria-hidden /> Preview
      </h2>
      {busy && <p className="muted">Getting a fresh quote…</p>}
      {error && <p className="err">{error}</p>}
      {p && !busy && (
        <>
          <dl className="receipt">
            <div>
              <dt>You send</dt>
              <dd>
                {usd(p.sendUsd)} in {p.tokenCount} token{p.tokenCount === 1 ? "" : "s"}
              </dd>
            </div>
            <div>
              <dt>You receive</dt>
              <dd>
                {p.usdcOnly
                  ? `~${toNumber(p.inputUsdc, USDC_DECIMALS).toFixed(2)} USDC (CASHY not bought)`
                  : `~${cashy(p.receive)} CASHY (min ${cashy(p.minReceive)} after slippage)`}
              </dd>
            </div>
            {!p.usdcOnly && (
              <div>
                <dt>Feel trade fee</dt>
                <dd>{feeBps === null ? "3% (couldn't refresh)" : bps(feeBps)}</dd>
              </div>
            )}
            {cfg.integratorFeeBps > 0 && (
              <div>
                <dt>Based Bank fee</dt>
                <dd>{bps(cfg.integratorFeeBps)}</dd>
              </div>
            )}
            {!p.usdcOnly && (
              <div className={`impact ${p.level}`}>
                <dt>Price impact</dt>
                <dd>{pct(p.impact)}</dd>
              </div>
            )}
            <div>
              <dt>Gas (est.)</dt>
              <dd>
                {usd(p.gasUsd, 3)}
                <small className="hint">Keep a little ETH on Base for gas. If your wallet pays gas in USDC, it may add its own fee.</small>
              </dd>
            </div>
            <div>
              <dt>Signatures</dt>
              <dd>
                {p.transactions}
                <span className="muted"> (as few as {p.batchedPrompts} with a smart wallet)</span>
              </dd>
            </div>
          </dl>
          <p className="small muted">
            Route: {p.usdcOnly ? "each token → USDC" : p.path === "direct" ? "each token → CASHY on KyberSwap" : "each token → USDC, then one USDC → CASHY buy"}.
            The Feel trade fee is charged by the CASHY pool and is already in the quote.
          </p>

          <p className="label">Slippage</p>
          <div className="chips" role="radiogroup" aria-label="Slippage">
            {SLIPPAGE_CHOICES_BPS.map((s) => (
              <button key={s} role="radio" aria-checked={slippage === s} className={slippage === s ? "chip on" : "chip"} onClick={() => setSlippage(s)}>
                {bps(s)}
              </button>
            ))}
          </div>

          {p.level === "warn" && !p.usdcOnly && (
            <div className="panel warn">
              Price impact is above {bps(cfg.warnImpactBps)}. The CASHY pool is small; a smaller round gets a better price.
            </div>
          )}
          {p.level === "blocked" && !p.usdcOnly && (
            <div className="panel blocked">
              <p>
                Price impact is above {bps(cfg.maxImpactBps)}, so this conversion is blocked to protect you. Choose one:
              </p>
              <div className="bar-actions">
                {canUsdc && (
                  <button className="btn" onClick={() => setPreview(usdcOnly(p))}>
                    Receive USDC instead
                  </button>
                )}
                {canSplit && (
                  <button className="btn ghost" onClick={() => onSplit(firstRound(rows))}>
                    Split into smaller rounds
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
      <div className="bar">
        <button className="btn ghost" onClick={onBack}>
          Back
        </button>
        {cfg.quoteOnly ? (
          <button className="btn" disabled>
            Quote only, no transaction sent
          </button>
        ) : (
          <button className="btn" disabled={!p || busy || (p.level === "blocked" && !p.usdcOnly)} onClick={onSign}>
            Sign in wallet
          </button>
        )}
      </div>
    </section>
  );
}
