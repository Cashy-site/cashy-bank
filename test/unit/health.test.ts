import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequest as health } from "../../functions/api/health";
import { onRequest as build } from "../../functions/api/build";
import { resetStats } from "../../functions/_lib/stats";
import { resetRateLimit } from "../../functions/_lib/proxy";
import { CASHY } from "../../src/config/tokens";
import { runErrorMessage } from "../../src/lib/execute";

const SENDER = "0x1111111111111111111111111111111111111111";
const ctx = (path: string, env: Record<string, string>, body?: unknown) => ({
  request: new Request(`https://bank.cashy.world${path}`, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
  env,
});
const buildBody = { chainId: 8453, routeSummary: { tokenOut: CASHY }, sender: SENDER, slippageBps: 100 };

beforeEach(() => {
  resetStats();
  resetRateLimit();
});
afterEach(() => vi.unstubAllGlobals());

describe("/api/health", () => {
  it("reports mode, key presence and per-route counters, with no secrets", async () => {
    const env = { QUOTE_ONLY: "false", GOPLUS_APP_KEY: "k-secret-value", GOPLUS_APP_SECRET: "s-secret-value" };
    await health(ctx("/api/health", env));
    const res = await health(ctx("/api/health", env));
    const text = await res.text();
    const d = JSON.parse(text);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(d).toMatchObject({ ok: true, mode: "live", keys: { goplus: true, alchemy: false } });
    expect(d.counters.routes.health.ok).toBe(1);
    // The clock starts on first use, never at 1970.
    expect(Date.parse(d.counters.since)).toBeGreaterThan(Date.now() - 60_000);
    expect(text).not.toContain("secret-value");
  });

  it("anything but an explicit false reads as quote-only", async () => {
    for (const QUOTE_ONLY of [undefined, "", "true", "yes", "1", "fasle", "0"]) {
      const env = QUOTE_ONLY === undefined ? {} : { QUOTE_ONLY };
      const d = await (await health(ctx("/api/health", env as Record<string, string>))).json();
      expect(d.mode).toBe("quote-only");
    }
    expect((await (await health(ctx("/api/health", { QUOTE_ONLY: " FALSE " }))).json()).mode).toBe("live");
  });
});

describe("kill switch on /api/build", () => {
  it("refuses to build in quote-only mode, without calling KyberSwap, and counts it", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const env of [{ QUOTE_ONLY: "true" }, {}] as Record<string, string>[]) {
      const res = await build(ctx("/api/build", env, buildBody));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "paused" });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    const d = await (await health(ctx("/api/health", {}))).json();
    expect(d.counters.events.buildsRefusedPaused).toBe(2);
    expect(d.counters.routes.build.clientError).toBe(2);
  });

  it("builds when live (QUOTE_ONLY=false)", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ code: 0, data: { data: "0x12", routerAddress: "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5", amountOut: "1" } }), {
        status: 200,
      }),
    );
    const res = await build(ctx("/api/build", { QUOTE_ONLY: "false" }, buildBody));
    expect(res.status).toBe(200);
    const d = await (await health(ctx("/api/health", {}))).json();
    expect(d.counters.events.buildsServed).toBe(1);
  });

  it("a paused build shows one plain sentence in the app", () => {
    expect(runErrorMessage(new Error("paused"), [])).toBe("Based Bank is paused right now. Nothing was sent.");
    expect(runErrorMessage(new Error("paused"), [{ status: "done" } as never])).toContain("Nothing more was sent");
  });
});
