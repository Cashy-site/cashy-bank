import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { forgetGoplusToken, goplusBatch, goplusToken } from "../../functions/_lib/goplus";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const KEYS = { GOPLUS_APP_KEY: "test-app-key", GOPLUS_APP_SECRET: "test-app-secret" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mockFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  forgetGoplusToken();
});

describe("GoPlus key sign-in", () => {
  it("signs sha1(key + time + secret) in seconds and sends the raw token", async () => {
    const calls = mockFetch((url) =>
      url.endsWith("/token") ? json({ code: 1, result: { access_token: "tok-1", expires_in: 7200 } }) : json({ code: 1, result: { [A]: { is_honeypot: "0" }, [B]: { is_honeypot: "0" } } }),
    );
    const now = Date.now();
    expect(await goplusToken(KEYS, now)).toBe("tok-1");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.time).toBe(Math.floor(now / 1000));
    expect(body.sign).toBe(createHash("sha1").update(`test-app-key${body.time}test-app-secret`).digest("hex"));
    // Cached: no second sign-in.
    const b = await goplusBatch(KEYS, 8453, [A, B]);
    expect(calls.filter((c) => c.url.endsWith("/token"))).toHaveLength(1);
    expect(new Headers(calls.at(-1)!.init.headers).get("Authorization")).toBe("tok-1");
    expect(b).toEqual({ data: { [A]: { is_honeypot: "0" }, [B]: { is_honeypot: "0" } }, down: [] });
  });

  it("keyed: a token left out of the answer is 'no data', not down", async () => {
    mockFetch((url) => (url.endsWith("/token") ? json({ code: 1, result: { access_token: "t", expires_in: 7200 } }) : json({ code: 1, result: { [A]: { is_honeypot: "0" } } })));
    expect((await goplusBatch(KEYS, 8453, [A, B])).down).toEqual([]);
  });

  it("no key: only the first token is checked, the rest count as down", async () => {
    const calls = mockFetch(() => json({ code: 1, result: { [A]: { is_honeypot: "0" } } }));
    const b = await goplusBatch({}, 8453, [A, B]);
    expect(b).toEqual({ data: { [A]: { is_honeypot: "0" } }, down: [B] });
    expect(new Headers(calls[0].init.headers).has("Authorization")).toBe(false);
  });

  it("rate limit (4029), HTTP errors and a failed sign-in all fail closed", async () => {
    mockFetch(() => json({ code: 4029, message: "too many requests" }));
    expect((await goplusBatch({}, 8453, [A, B])).down).toEqual([A, B]);
    mockFetch(() => json({}, 503));
    expect((await goplusBatch({}, 8453, [A])).down).toEqual([A]);
    // Sign-in fails → unkeyed call → second token not checked.
    mockFetch((url) => (url.endsWith("/token") ? json({ code: 4012 }) : json({ code: 1, result: { [A]: { is_honeypot: "0" } } })));
    expect((await goplusBatch(KEYS, 8453, [A, B])).down).toEqual([B]);
  });

  it("signs in again once when GoPlus rejects a cached token", async () => {
    let n = 0;
    const calls = mockFetch((url) => {
      if (url.endsWith("/token")) return json({ code: 1, result: { access_token: `tok-${++n}`, expires_in: 7200 } });
      const auth = new Headers(calls.at(-1)!.init.headers).get("Authorization");
      return auth === "tok-1" ? json({ code: 4012, message: "token expired" }) : json({ code: 1, result: { [A]: { is_honeypot: "0" } } });
    });
    const b = await goplusBatch(KEYS, 8453, [A]);
    expect(b.down).toEqual([]);
    expect(b.data[A]).toBeDefined();
  });
});

describe("Kyber failure classes", async () => {
  const { classifyRouteFailure } = await import("../../functions/_lib/kyber");
  it("429 and 5xx are busy; 400 with 4008 is a real no route", () => {
    expect(classifyRouteFailure(429, undefined)).toBe("busy");
    expect(classifyRouteFailure(502, undefined)).toBe("busy");
    expect(classifyRouteFailure(400, 4008)).toBe("no-route");
    expect(classifyRouteFailure(400, 4011)).toBe("no-route");
  });
});
