// Quotes that are never stale, and errors that say what actually happened.
//
// - quoteAll: chunks requests, then retries "busy" items (Kyber rate limit or error) once.
// - freshBuild: never builds from a quote older than QUOTE_MAX_AGE_MS. If KyberSwap refuses to
//   build the route (expired), it quotes again and rebuilds once.
// - QuoteError carries the kind, and its message is what the page shows.
import { QUOTE_CHUNK, QUOTE_MAX_AGE_MS } from "../config/rules";
import type { ApiPort, BuiltTx, QuoteOk, QuoteRequest, QuoteResult } from "./types";

export type QuoteErrorKind = "no-route" | "busy" | "expired";

export const QUOTE_MESSAGES = {
  expired: "Quote expired, refreshing…",
  noRoute: (symbol: string) => `No route for ${symbol} right now`,
  moved: "Price moved, review the new quote",
  busy: "Quotes are busy right now. Trying again…",
} as const;

export class QuoteError extends Error {
  constructor(
    readonly kind: QuoteErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "QuoteError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface QuoteDeps {
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  retryDelayMs?: number;
}

/** All quotes, in order, stamped with fetchedAt. "busy" items get one more try after a short wait. */
export async function quoteAll(api: ApiPort, chainId: number, items: QuoteRequest[], deps: QuoteDeps = {}): Promise<QuoteResult[]> {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? sleep;
  const fetchChunked = async (reqs: QuoteRequest[]): Promise<QuoteResult[]> => {
    const out: QuoteResult[] = [];
    for (let i = 0; i < reqs.length; i += QUOTE_CHUNK) {
      const chunk = reqs.slice(i, i + QUOTE_CHUNK);
      try {
        const res = await api.quote(chainId, chunk);
        chunk.forEach((_, j) => out.push(stamp(res[j] ?? { ok: false, reason: "busy" }, now())));
      } catch {
        chunk.forEach(() => out.push({ ok: false, reason: "busy" }));
      }
    }
    return out;
  };
  const results = await fetchChunked(items);
  const retry = results.map((r, i) => (!r.ok && r.reason === "busy" ? i : -1)).filter((i) => i >= 0);
  if (retry.length) {
    await wait(deps.retryDelayMs ?? 1500);
    const again = await fetchChunked(retry.map((i) => items[i]));
    retry.forEach((idx, j) => (results[idx] = again[j]));
  }
  return results;
}

function stamp(r: QuoteResult, at: number): QuoteResult {
  return r.ok ? { ...r, fetchedAt: at } : r;
}

/** Turns a failed quote into the error the page shows. */
export function quoteFailure(r: QuoteResult | undefined, symbol: string): QuoteError {
  if (r && !r.ok && r.reason === "no-route") return new QuoteError("no-route", QUOTE_MESSAGES.noRoute(symbol));
  return new QuoteError("busy", QUOTE_MESSAGES.busy);
}

export const isFresh = (q: QuoteOk, now: number) => q.fetchedAt !== undefined && now - q.fetchedAt <= QUOTE_MAX_AGE_MS;

const buildErrorKind = (e: unknown): "expired" | "busy" | null => {
  const m = e instanceof Error ? e.message : "";
  if (m === "expired") return "expired";
  if (m === "busy" || /\(5\d\d\)|\(429\)/.test(m)) return "busy";
  return null;
};

/**
 * Quote (again if the one given is missing or older than 15 s), then build. If the build is
 * refused because the route expired or Kyber was busy, quote again and rebuild once.
 * `onRetry` lets the screen say "Quote expired, refreshing…" while that happens.
 */
export async function freshBuild(
  api: ApiPort,
  chainId: number,
  req: QuoteRequest,
  symbol: string,
  sender: string,
  slippageBps: number,
  opts: QuoteDeps & { quote?: QuoteOk | null; onRetry?: (message: string) => void } = {},
): Promise<{ quote: QuoteOk; built: BuiltTx }> {
  const now = opts.now ?? Date.now;
  const requote = async (): Promise<QuoteOk> => {
    const [q] = await quoteAll(api, chainId, [req], opts);
    if (!q?.ok) throw quoteFailure(q, symbol);
    return q;
  };
  let quote = opts.quote && isFresh(opts.quote, now()) ? opts.quote : await requote();
  try {
    return { quote, built: await api.build(chainId, quote.routeSummary, sender, slippageBps) };
  } catch (e) {
    const kind = buildErrorKind(e);
    if (!kind) throw e;
    opts.onRetry?.(QUOTE_MESSAGES.expired);
    if (kind === "busy") await (opts.wait ?? sleep)(opts.retryDelayMs ?? 1500);
    quote = await requote();
    try {
      return { quote, built: await api.build(chainId, quote.routeSummary, sender, slippageBps) };
    } catch (e2) {
      if (buildErrorKind(e2)) throw new QuoteError("expired", "The quote expired again before it could be built. Nothing was sent. Try again in a moment.");
      throw e2;
    }
  }
}

/** True when the new quote pays less than the accepted one minus the slippage setting. */
export function priceMoved(accepted: bigint, next: bigint, slippageBps: number): boolean {
  if (accepted <= 0n) return false;
  return next * 10_000n < accepted * BigInt(10_000 - slippageBps);
}
