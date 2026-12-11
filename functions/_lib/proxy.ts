import { ADDRESS_RE, chainKeyFromId, type ChainKey } from "../../src/config/tokens";
import { countRequest } from "./stats";

// Shared plumbing for every /api function: upstream allowlist, CORS, rate limit, logging.
// Logs carry the route, status and latency only. Never addresses, bodies or keys.

export interface Env {
  ALCHEMY_API_KEY?: string;
  KYBER_CLIENT_ID?: string;
  LIFI_INTEGRATOR?: string;
  GOPLUS_APP_KEY?: string;
  GOPLUS_APP_SECRET?: string;
  WALLETCONNECT_PROJECT_ID?: string;
  INTEGRATOR_FEE_BPS?: string;
  FEE_RECEIVER?: string;
  MAX_PRICE_IMPACT_BPS?: string;
  WARN_PRICE_IMPACT_BPS?: string;
  DEFAULT_SLIPPAGE_BPS?: string;
  ENABLE_ARBITRUM?: string;
  ENABLE_OPTIMISM?: string;
  ENABLE_ROBINHOOD?: string;
  BASED_BANK_LIVE?: string;
  QUOTE_ONLY?: string;
}

/** The only hosts the proxy may call. */
export const UPSTREAM_HOSTS = new Set([
  "base-mainnet.g.alchemy.com",
  "arb-mainnet.g.alchemy.com",
  "opt-mainnet.g.alchemy.com",
  "api.g.alchemy.com",
  "aggregator-api.kyberswap.com",
  "api.gopluslabs.io",
  "api.honeypot.is",
  "api.feel.cash",
  "li.quest",
]);

/** Sites allowed to call the API from a browser (besides the page's own origin). */
export const ALLOWED_ORIGINS = new Set(["https://cashy.world", "https://bank.cashy.world"]);

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** fetch, but only to an allowlisted host over https, with a timeout. */
export async function upstream(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const u = new URL(url);
  if (u.protocol !== "https:" || !UPSTREAM_HOSTS.has(u.hostname)) {
    throw new HttpError(500, "upstream not allowed");
  }
  // Workers send no User-Agent by default, and some upstreams (KyberSwap) refuse that with a 403.
  const headers = new Headers(init.headers);
  if (!headers.has("User-Agent")) headers.set("User-Agent", "cashy-based-bank/1.0");
  return fetch(u.toString(), { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
}

export function flag(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v === "") return fallback;
  return v.trim().toLowerCase() === "true";
}

/** Quote-only (no transactions) unless QUOTE_ONLY is exactly "false": a typo or "1" keeps it safe. */
export function quoteOnly(env: Env): boolean {
  return (env.QUOTE_ONLY ?? "").trim().toLowerCase() !== "false";
}

export function int(v: string | undefined, fallback: number): number {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
}

// ---- Rate limit: 60 requests per minute per IP ----
// Kept in memory per Worker isolate, so it is a best-effort guard. Pair it with a Cloudflare
// rate-limiting rule on /api/* for a hard limit (see docs/based-bank.md). IPs are never logged.
const WINDOW_MS = 60_000;
// 60, not 30: the Preview screen refreshes its quote every 15 s, and a run quotes + builds per token.
export const RATE_LIMIT = 60;
const hits = new Map<string, { start: number; count: number }>();

export function rateLimited(ip: string, now = Date.now()): boolean {
  const h = hits.get(ip);
  if (!h || now - h.start >= WINDOW_MS) {
    hits.set(ip, { start: now, count: 1 });
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (now - v.start >= WINDOW_MS) hits.delete(k);
    }
    return false;
  }
  h.count += 1;
  return h.count > RATE_LIMIT;
}

export function resetRateLimit(): void {
  hits.clear();
}

/** Returns the CORS origin to echo, null for same-origin/no-origin, or false to refuse. */
export function corsOrigin(request: Request): string | null | false {
  const origin = request.headers.get("Origin");
  if (!origin) return null;
  const self = new URL(request.url).origin;
  if (origin === self) return null;
  return ALLOWED_ORIGINS.has(origin) ? origin : false;
}

function json(body: unknown, status: number, origin: string | null, cacheSeconds = 0): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Vary"] = "Origin";
  }
  return new Response(JSON.stringify(body), { status, headers });
}

type Handler = (ctx: { request: Request; env: Env }) => Promise<{ body: unknown; cacheSeconds?: number }>;

/** Wraps a handler with CORS, rate limit, error mapping and status/latency logging. */
export function api(route: string, methods: string[], handler: Handler) {
  return async (context: { request: Request; env: Env }): Promise<Response> => {
    const started = Date.now();
    const { request } = context;
    const origin = corsOrigin(request);
    let res: Response;
    if (origin === false) {
      res = json({ error: "origin not allowed" }, 403, null);
    } else if (request.method === "OPTIONS") {
      res = new Response(null, {
        status: 204,
        headers: origin
          ? {
              "Access-Control-Allow-Origin": origin,
              "Access-Control-Allow-Methods": methods.join(", "),
              "Access-Control-Allow-Headers": "Content-Type",
              "Access-Control-Max-Age": "600",
              Vary: "Origin",
            }
          : {},
      });
    } else if (!methods.includes(request.method)) {
      res = json({ error: "method not allowed" }, 405, origin);
    } else if (rateLimited(request.headers.get("CF-Connecting-IP") ?? "unknown")) {
      res = json({ error: "Too many requests. Wait a minute and try again." }, 429, origin);
    } else {
      try {
        const out = await handler(context);
        res = json(out.body, 200, origin, out.cacheSeconds ?? 0);
      } catch (e) {
        const status = e instanceof HttpError ? e.status : 502;
        const message = e instanceof HttpError ? e.message : "upstream failed";
        res = json({ error: message }, status, origin);
      }
    }
    // Status and latency only.
    const ms = Date.now() - started;
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ route, status: res.status, ms }));
    countRequest(route, res.status, ms);
    return res;
  };
}

/** The chain a request is for, if it is enabled. Ethereum mainnet is never accepted. */
export function enabledChain(env: Env, chainId: unknown): ChainKey {
  const key = typeof chainId === "number" ? chainKeyFromId(chainId) : null;
  if (key === "base") return key;
  if (key === "arbitrum" && flag(env.ENABLE_ARBITRUM, false)) return key;
  if (key === "optimism" && flag(env.ENABLE_OPTIMISM, false)) return key;
  throw new HttpError(400, "chain not enabled");
}

export function isAddress(v: unknown): v is `0x${string}` {
  return typeof v === "string" && ADDRESS_RE.test(v);
}

/** Runs async jobs with at most `limit` in flight. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Reads a JSON body of at most 64 KB. */
export async function readJson<T>(request: Request): Promise<T> {
  const text = await request.text();
  if (text.length > 65_536) throw new HttpError(413, "body too large");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}
