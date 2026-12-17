// GoPlus token security, with an optional API key.
//
// Without a key GoPlus answers only for the FIRST address in a batch, and rate-limits shared
// IPs (Cloudflare's included) with code 4029. So an unkeyed answer that leaves a token out
// means "not checked", never "no data". With a key, a token left out of the answer means
// GoPlus has no data on it.
//
// Key sign-in (GoPlus docs, "getAccessToken"): POST /api/v1/token
//   {app_key, time (unix seconds), sign: sha1_hex(app_key + time + app_secret)}
// → {code: 1, result: {access_token, expires_in}}. The token goes in the raw `Authorization`
// header (no "Bearer"). It is cached per Worker isolate and never logged.
import { upstream, type Env } from "./proxy";

const BASE = "https://api.gopluslabs.io/api/v1";
/** The docs don't give expires_in's unit, so the token is never kept longer than this. */
const MAX_TOKEN_MS = 30 * 60_000;

let cached: { key: string; token: string; until: number } | null = null;

async function sha1Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** An access token, or null when no key is set or sign-in fails (then calls go unkeyed). */
export async function goplusToken(env: Env, now = Date.now()): Promise<string | null> {
  const key = env.GOPLUS_APP_KEY?.trim();
  const secret = env.GOPLUS_APP_SECRET?.trim();
  if (!key || !secret) return null;
  if (cached && cached.key === key && cached.until > now) return cached.token;
  try {
    const time = Math.floor(now / 1000);
    const res = await upstream(
      `${BASE}/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ app_key: key, time, sign: await sha1Hex(`${key}${time}${secret}`) }),
      },
      5000,
    );
    if (!res.ok) return null;
    const d = (await res.json()) as { code?: number; result?: { access_token?: unknown; expires_in?: unknown } };
    const token = d.result?.access_token;
    if (d.code !== 1 || typeof token !== "string" || !token) return null;
    const exp = Number(d.result?.expires_in);
    // Treat expires_in as seconds, keep a minute's margin, and cap it.
    const ms = Number.isFinite(exp) && exp > 120 ? Math.min((exp - 60) * 1000, MAX_TOKEN_MS) : 5 * 60_000;
    cached = { key, token, until: now + ms };
    return token;
  } catch {
    return null;
  }
}

export function forgetGoplusToken() {
  cached = null;
}

export type GoplusBatch = {
  /** Tokens GoPlus has data on. */
  data: Record<string, Record<string, unknown>>;
  /** Tokens GoPlus did not check (call failed, rate limit, or left out of an unkeyed answer). */
  down: string[];
};

/** One batch (up to 20 lowercase addresses). Never throws. */
export async function goplusBatch(env: Env, chainId: number, chunk: string[]): Promise<GoplusBatch> {
  const fail = (): GoplusBatch => ({ data: {}, down: [...chunk] });
  const call = async (token: string | null) => {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers.Authorization = token;
    const res = await upstream(`${BASE}/token_security/${chainId}?contract_addresses=${chunk.join(",")}`, { headers });
    if (!res.ok) return null;
    return (await res.json()) as { code?: number; result?: Record<string, Record<string, unknown>> };
  };
  try {
    let token = await goplusToken(env);
    let d = await call(token);
    // A rejected token (expired early, or revoked): sign in again once.
    if (token && d && d.code !== 1 && d.code !== 4029) {
      forgetGoplusToken();
      token = await goplusToken(env);
      d = await call(token);
    }
    if (!d || d.code !== 1 || !d.result) return fail();
    const data: Record<string, Record<string, unknown>> = {};
    for (const [addr, r] of Object.entries(d.result)) if (r && Object.keys(r).length) data[addr.toLowerCase()] = r;
    // Unkeyed, GoPlus only checks the first address: anything it left out was not checked.
    const down = token ? [] : chunk.filter((a) => !(a in data));
    return { data, down };
  } catch {
    return fail();
  }
}
