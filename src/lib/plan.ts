// The preview: what each token → CASHY swap gives, what it costs and how many signatures it takes.
import { CASHY, CHAIN_IDS, USDC, USDC_DECIMALS, type ChainKey } from "../config/tokens";
import { REFERENCE_BUY_USDC } from "../config/rules";
import { approveGasUsd, impactLevel, minAfterSlippage, priceImpact, usdPerGas, type ImpactLevel } from "./math";
import type { ApiPort, QuoteOk, VaultRow } from "./types";
import { quoteAll, quoteFailure, type QuoteDeps } from "./quotes";

export type Path = "direct" | "usdc";

export interface Preview {
  chain: ChainKey;
  path: Path;
  rows: VaultRow[];
  sendUsd: number;
  tokenCount: number;
  receive: bigint;
  minReceive: bigint;
  /** Total USDC the input is worth (USDC units), the base for the impact maths. */
  inputUsdc: bigint;
  impact: number;
  level: ImpactLevel;
  gasUsd: number;
  /** Transactions to sign (approvals counted as needed in the worst case). */
  transactions: number;
  /** Wallet prompts when the wallet batches calls (EIP-5792). */
  batchedPrompts: number;
  slippageBps: number;
  /** "Receive USDC instead": swap to USDC and stop before buying CASHY. */
  usdcOnly?: boolean;
  /** When these quotes were fetched (ms). */
  quotedAt: number;
}

export interface PreviewOptions {
  warnImpactBps: number;
  maxImpactBps: number;
  slippageBps: number;
}

export const isUsdcRow = (r: VaultRow) => r.address === USDC[r.chain];

/** USDC units the selection is worth: USDC itself plus each token's route to USDC. */
export function inputUsdcOf(rows: VaultRow[]): bigint {
  return rows.reduce((sum, r) => sum + (isUsdcRow(r) ? r.amountIn : BigInt(r.usdcQuote?.amountOut ?? "0")), 0n);
}

export function countTransactions(rows: VaultRow[], path: Path): { transactions: number; batchedPrompts: number } {
  if (path === "direct") {
    const tx = rows.reduce((n, r) => n + (r.isNative ? 1 : 2), 0);
    return { transactions: tx, batchedPrompts: 1 };
  }
  const swaps = rows.filter((r) => !isUsdcRow(r));
  const tx = swaps.reduce((n, r) => n + (r.isNative ? 1 : 2), 0) + 2; // + approve USDC + buy
  return { transactions: tx, batchedPrompts: swaps.length ? 2 : 1 };
}

/**
 * Builds the preview from fresh quotes, never from the scan's. Every token goes straight to
 * CASHY in its own swap (KyberSwap still routes through WETH / NVDAc inside that one swap).
 * There is no USDC leg: it would add a USDC approval and a separate buy (more gas, two more
 * signatures) for the same CASHY, since the Feel fee is charged once either way.
 * Quotes in one go: the reference buy, each token → USDC (its value now, the base for price
 * impact and the "Receive USDC instead" fallback) and each token → CASHY.
 */
export async function buildPreview(api: ApiPort, rows: VaultRow[], opts: PreviewOptions, deps: QuoteDeps = {}): Promise<Preview> {
  if (!rows.length) throw new Error("Pick at least one token.");
  const chain = rows[0].chain;
  if (chain !== "base") throw new Error("Only Base is open for now.");
  const chainId = CHAIN_IDS[chain];
  const swaps = rows.filter((r) => !isUsdcRow(r));

  const first = await quoteAll(
    api,
    chainId,
    [
      { tokenIn: USDC[chain], tokenOut: CASHY, amountIn: REFERENCE_BUY_USDC.toString() },
      ...swaps.map((r) => ({ tokenIn: r.address, tokenOut: USDC[chain], amountIn: r.amountIn.toString() })),
      ...rows.map((r) => ({ tokenIn: r.address, tokenOut: CASHY, amountIn: r.amountIn.toString() })),
    ],
    deps,
  );
  const ref = first[0];
  const toUsdc = first.slice(1, 1 + swaps.length);
  const direct = first.slice(1 + swaps.length);
  if (!ref?.ok) throw quoteFailure(ref, "CASHY");
  const fresh = new Map<string, QuoteOk>();
  for (let k = 0; k < swaps.length; k++) {
    const q = toUsdc[k];
    if (!q?.ok) throw quoteFailure(q, swaps[k].symbol);
    fresh.set(swaps[k].address, q);
  }
  // Every token needs its own route to CASHY.
  const toCashy: QuoteOk[] = [];
  for (let k = 0; k < rows.length; k++) {
    const q = direct[k];
    if (!q?.ok) throw quoteFailure(q, rows[k].symbol);
    toCashy.push(q);
  }
  const freshRows = rows.map((r) => {
    const q = fresh.get(r.address);
    return q ? { ...r, usdcQuote: q } : r;
  });
  const inputUsdc = inputUsdcOf(freshRows);
  if (inputUsdc <= 0n) throw new Error("The selected tokens have no value on the route.");

  const receive = toCashy.reduce((s, q) => s + BigInt(q.amountOut), 0n);
  const minReceive = minAfterSlippage(receive, opts.slippageBps);
  const impact = priceImpact(receive, inputUsdc, BigInt(ref.amountOut), REFERENCE_BUY_USDC);
  const perGas = usdPerGas(ref.gasUsd, ref.gas);
  const gasUsd = toCashy.reduce((s, q, i) => s + q.gasUsd + (rows[i].isNative ? 0 : approveGasUsd(usdPerGas(q.gasUsd, q.gas) || perGas)), 0);

  return {
    chain,
    path: "direct",
    rows: freshRows,
    sendUsd: Number(inputUsdc) / 10 ** USDC_DECIMALS,
    tokenCount: rows.length,
    receive,
    minReceive,
    inputUsdc,
    impact,
    level: impactLevel(impact, opts.warnImpactBps, opts.maxImpactBps),
    gasUsd,
    ...countTransactions(rows, "direct"),
    slippageBps: opts.slippageBps,
    quotedAt: ref.fetchedAt ?? Date.now(),
  };
}

/** "Split into smaller rounds": smallest tokens first, up to about half the total value. The rest waits for a later round. */
export function firstRound(rows: VaultRow[]): VaultRow[] {
  const total = rows.reduce((s, r) => s + r.valueUsd, 0);
  const sorted = [...rows].sort((a, b) => a.valueUsd - b.valueUsd);
  const out: VaultRow[] = [];
  let sum = 0;
  for (const r of sorted) {
    if (sum + r.valueUsd > total / 2 && out.length) break;
    out.push(r);
    sum += r.valueUsd;
  }
  return out.length < rows.length ? out : rows.slice(0, Math.max(1, Math.floor(rows.length / 2)));
}

/** The fallback when price impact is too high: convert to USDC and keep it. */
export function usdcOnly(preview: Preview): Preview {
  const swaps = preview.rows.filter((r) => !isUsdcRow(r));
  const inputUsdc = inputUsdcOf(swaps);
  return {
    ...preview,
    path: "usdc",
    usdcOnly: true,
    rows: swaps,
    tokenCount: swaps.length,
    inputUsdc,
    sendUsd: Number(inputUsdc) / 10 ** USDC_DECIMALS,
    receive: 0n,
    minReceive: 0n,
    impact: 0,
    level: "ok",
    gasUsd: swaps.reduce((s, r) => s + r.gasUsd, 0),
    transactions: swaps.reduce((n, r) => n + (r.isNative ? 1 : 2), 0),
    batchedPrompts: 1,
  };
}
