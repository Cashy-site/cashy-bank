// KyberSwap calls with a short back-off on rate limits.
//
// Kyber rate-limits by IP, and Cloudflare's egress IPs are shared with other sites, so a 429 can
// arrive after a handful of calls even when Based Bank itself is quiet (measured 11 Dec 2026:
// a bucket of roughly 15-20 calls that refills within a few seconds). A 429 is "busy", never
// "no route": the page shows the difference and retries.
import { upstream } from "./proxy";
import { countEvent } from "./stats";

export const KYBER_RETRIES = 2;
const BACKOFF_MS = [900, 1800];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch through `upstream`, retrying 429s up to KYBER_RETRIES times. Network errors throw. */
export async function kyberFetch(url: string, init: RequestInit = {}, timeoutMs = 8000, wait = sleep): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await upstream(url, init, timeoutMs);
    if (res.status === 429) countEvent("kyberRateLimited");
    if (res.status !== 429 || attempt >= KYBER_RETRIES) return res;
    await res.body?.cancel();
    await wait(BACKOFF_MS[attempt] + Math.floor(Math.random() * 300));
  }
}

/**
 * Kyber's "there is no route" answers (as opposed to errors). 4008 = route not found,
 * 4009/4010 = amount too small / no eligible pools, 4011 = token not found.
 */
export const KYBER_NO_ROUTE_CODES = new Set([4008, 4009, 4010, 4011]);

export type KyberQuoteFail = { ok: false; reason: "no-route" | "busy" | "unknown router" };

/** Classifies a failed /routes answer. Anything that isn't a clear "no route" is "busy" (retryable). */
export function classifyRouteFailure(status: number, code: number | undefined): KyberQuoteFail["reason"] {
  if (status === 429 || status >= 500) return "busy";
  if (code !== undefined && KYBER_NO_ROUTE_CODES.has(code)) return "no-route";
  if (status === 200 || status === 400 || status === 404 || status === 422) return code === undefined ? "busy" : "no-route";
  return "busy";
}
