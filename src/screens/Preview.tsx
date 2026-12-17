import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AppConfig, VaultRow } from "../lib/types";
import { buildPreview, firstRound, isUsdcRow, usdcOnly, type Preview } from "../lib/plan";
import { httpApi, loadFeel } from "../lib/api";
import { bps, cashy, pct, usd } from "../lib/format";
import { SLIPPAGE_CHOICES_BPS, MAX_SLIPPAGE_BPS, QUOTE_REFRESH_MS } from "../config/rules";
import { priceMoved, QuoteError, QUOTE_MESSAGES } from "../lib/quotes";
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
  const [refreshing, setRefreshing] = useState(false);
  const [usdcMode, setUsdcMode] = useState(false);
  // What the user last agreed to see. A refresh that pays less than this minus slippage needs a fresh click.
  const [accepted, setAccepted] = useState<Preview | null>(null);
  const acceptedRef = useRef<Preview | null>(null);
  const [moved, setMoved] = useState(false);
  const accept = (x: Preview) => {
    acceptedRef.current = x;
    setAccepted(x);
    setMoved(false);
  };
  const [nextAt, setNextAt] = useState(() => Date.now() + QUOTE_REFRESH_MS);
  const [now, setNow] = useState(() => Date.now());
  const { data: feel } = useQuery({ queryKey: ["feel"], queryFn: loadFeel, refetchInterval: 60_000, staleTime: 30_000 });
  const loading = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const outOf = (x: Preview) => (x.usdcOnly ? x.inputUsdc : x.receive);

  /** Fresh quotes. first = the screen just opened or the slippage changed (shows "Getting a fresh quote…"). */
  const load = useCallback(
    async (first: boolean, retried = false) => {
      if (loading.current) return;
      loading.current = true;
      if (first) setBusy(true);
      else setRefreshing(true);
      try {
        let next = await buildPreview(httpApi, rows, { slippageBps: slippage, warnImpactBps: cfg.warnImpactBps, maxImpactBps: cfg.maxImpactBps });
        if (usdcMode) next = usdcOnly(next);
        if (!live.current) return;
        setPreview(next);
        setError(null);
        const a = acceptedRef.current;
        if (first || !a || a.usdcOnly !== next.usdcOnly) {
          accept(next);
        } else if (priceMoved(outOf(a), outOf(next), slippage)) {
          setMoved(true);
        }
      } catch (e) {
        if (!live.current) return;
        const kind = e instanceof QuoteError ? e.kind : null;
        if ((kind === "busy" || kind === "expired") && !retried) {
          // One automatic retry, saying so.
          setError(QUOTE_MESSAGES.expired);
          loading.current = false;
          setTimeout(() => live.current && void load(first, true), 2000);
          return;
        }
        setError(e instanceof Error ? e.message : "Could not get a quote.");
      } finally {
        if (live.current) {
          setNextAt(Date.now() + QUOTE_REFRESH_MS);
          if (first) setBusy(false);
          setRefreshing(false);
        }
        loading.current = false;
      }
    },
    [rows, slippage, usdcMode, cfg.warnImpactBps, cfg.maxImpactBps, setPreview],
  );

  // A new selection or slippage: quote straight away and take it as the new baseline.
  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, slippage]);

  // Refresh every 15 s while the tab is visible, with a countdown.
  useEffect(() => {
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= nextAt && !document.hidden && !loading.current) void load(false);
    }, 1000);
    return () => clearInterval(t);
  }, [nextAt, load]);

  const feeBps = feel?.marketFeeBps ?? null;
  const p = preview;
  const secondsLeft = Math.max(0, Math.ceil((nextAt - now) / 1000));
  const signBlocked = !p || busy || refreshing || moved || !!error || (p.level === "blocked" && !p.usdcOnly);
  const canSplit = rows.length > 1;
  const canUsdc = rows.some((r) => !isUsdcRow(r));

  return (
    <section className="panel">
      <h2>
        <span className="sq" aria-hidden /> Preview
      </h2>
      {busy && <p className="muted">Getting a fresh quote…</p>}
      {error && (
        <p className="err" role="status">
          {error}
        </p>
      )}
      {p && !busy && (
        <>
          <p className="small muted quote-timer" aria-live="off">
            {refreshing ? "Updating the quote…" : `Quote updates in ${secondsLeft}s`}
          </p>
          {moved && accepted && (
            <div className="panel warn" role="alert">
              <p>
                <strong>{QUOTE_MESSAGES.moved}.</strong> It dropped more than your {bps(slippage)} slippage: now{" "}
                {p.usdcOnly ? `~${toNumber(p.inputUsdc, USDC_DECIMALS).toFixed(2)} USDC` : `~${cashy(p.receive)} CASHY`}, was{" "}
                {accepted.usdcOnly ? `~${toNumber(accepted.inputUsdc, USDC_DECIMALS).toFixed(2)} USDC` : `~${cashy(accepted.receive)} CASHY`}.
              </p>
              <button
                className="btn"
                onClick={() => accept(p)}
              >
                Use the new quote
              </button>
            </div>
          )}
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
            Route: {p.usdcOnly ? "each token → USDC, no CASHY bought" : "each token straight to CASHY on KyberSwap, one swap each"}.
            The Feel trade fee is charged once, by the CASHY pool, and is already in the quote.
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
                  <button
                    className="btn"
                    onClick={() => {
                      const u = usdcOnly(p);
                      setUsdcMode(true);
                      setPreview(u);
                      accept(u);
                    }}
                  >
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
          <button className="btn" disabled={signBlocked} onClick={onSign}>
            Sign in wallet
          </button>
        )}
        <p className="bar-note">New service: start with small amounts.</p>
      </div>
    </section>
  );
}
