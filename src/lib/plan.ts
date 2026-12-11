// The preview: which path gives more CASHY, what it costs and how many signatures it takes.
import { CASHY, CHAIN_IDS, USDC, USDC_DECIMALS, type ChainKey } from "../config/tokens";
import { REFERENCE_BUY_USDC } from "../config/rules";
import { approveGasUsd, impactLevel, minAfterSlippage, priceImpact, usdPerGas, type ImpactLevel } from "./math";
import type { ApiPort, QuoteOk, VaultRow } from "./types";
import { QuoteError, QUOTE_MESSAGES, quoteAll, quoteFailure, type QuoteDeps } from "./quotes";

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

/** Pick the path with more CASHY. On a tie, more than 2 tokens go through USDC. */
export function choosePath(direct: bigint | null, usdc: bigint | null, tokenCount: number): Path | null {
  if (direct === null && usdc === null) return null;
  if (direct === null) return "usdc";
  if (usdc === null) return "direct";
  if (direct === usdc) return tokenCount > 2 ? "usdc" : "direct";
  return direct > usdc ? "direct" : "usdc";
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
 * Builds the preview from fresh quotes, never from the scan's. First call: the reference buy,
 * each token → USDC (fresh value) and each token → CASHY directly. Second call: the aggregated
 * USDC → CASHY buy for what the tokens are worth now.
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
  // Every token needs a live route to USDC: it is what the value and the USDC path are based on.
  const fresh = new Map<string, QuoteOk>();
  for (let k = 0; k < swaps.length; k++) {
    const q = toUsdc[k];
    if (!q?.ok) throw quoteFailure(q, swaps[k].symbol);
    fresh.set(swaps[k].address, q);
  }
  const freshRows = rows.map((r) => {
    const q = fresh.get(r.address);
    return q ? { ...r, usdcQuote: q } : r;
  });
  const inputUsdc = inputUsdcOf(freshRows);
  if (inputUsdc <= 0n) throw new Error("The selected tokens have no value on the route.");

  const [agg] = await quoteAll(api, chainId, [{ tokenIn: USDC[chain], tokenOut: CASHY, amountIn: inputUsdc.toString() }], deps);
  if (!agg?.ok && agg?.reason === "busy" && direct.some((q) => !q?.ok)) throw new QuoteError("busy", QUOTE_MESSAGES.busy);

  const directOk = direct.length === rows.length && direct.every((q): q is QuoteOk => !!q?.ok);
  const directOut = directOk ? (direct as QuoteOk[]).reduce((s, q) => s + BigInt(q.amountOut), 0n) : null;
  const aggOut = agg?.ok ? BigInt(agg.amountOut) : null;
  const path = choosePath(directOut, aggOut, rows.length);
  if (!path) throw new QuoteError("no-route", QUOTE_MESSAGES.noRoute("CASHY"));

  const receive = path === "direct" ? directOut! : aggOut!;
  // Two hops on the USDC path, so slippage applies twice to the guaranteed minimum.
  const minReceive =
    path === "direct" ? minAfterSlippage(receive, opts.slippageBps) : minAfterSlippage(minAfterSlippage(receive, opts.slippageBps), opts.slippageBps);
  const impact = priceImpact(receive, inputUsdc, BigInt(ref.amountOut), REFERENCE_BUY_USDC);

  const perGas = usdPerGas(ref.gasUsd, ref.gas);
  let gasUsd: number;
  if (path === "direct") {
    gasUsd = (direct as QuoteOk[]).reduce((s, q, i) => s + q.gasUsd + (rows[i].isNative ? 0 : approveGasUsd(usdPerGas(q.gasUsd, q.gas) || perGas)), 0);
  } else {
    gasUsd =
      freshRows.filter((r) => !isUsdcRow(r)).reduce((s, r) => s + (r.usdcQuote?.gasUsd ?? 0) + (r.isNative ? 0 : approveGasUsd(perGas)), 0) +
      (agg as QuoteOk).gasUsd +
      approveGasUsd(perGas);
  }

  return {
    chain,
    path,
    rows: freshRows,
    sendUsd: Number(inputUsdc) / 10 ** USDC_DECIMALS,
    tokenCount: rows.length,
    receive,
    minReceive,
    inputUsdc,
    impact,
    level: impactLevel(impact, opts.warnImpactBps, opts.maxImpactBps),
    gasUsd,
    ...countTransactions(rows, path),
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
