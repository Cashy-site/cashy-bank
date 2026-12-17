import { describe, expect, it, vi } from "vitest";
import { freshBuild, priceMoved, QuoteError, quoteAll, QUOTE_MESSAGES } from "../../src/lib/quotes";
import { buildPreview } from "../../src/lib/plan";
import type { ApiPort, BuiltTx, QuoteOk, QuoteRequest, QuoteResult, VaultRow } from "../../src/lib/types";
import { CASHY, USDC } from "../../src/config/tokens";

const TOKEN = "0x1111111111111111111111111111111111111111";
const SENDER = "0x9999999999999999999999999999999999999999";
const REQ: QuoteRequest = { tokenIn: TOKEN, tokenOut: USDC.base, amountIn: "1000" };
const noWait = { wait: async () => {}, retryDelayMs: 0 };

let n = 0;
const ok = (amountOut = "500", extra: Partial<QuoteOk> = {}): QuoteOk => ({
  ok: true,
  routerAddress: "0x6131b5fae19ea4f9d964eac0408e4408b66337b5",
  amountOut,
  amountInUsd: 0.5,
  amountOutUsd: 0.5,
  gasUsd: 0.001,
  gas: "100000",
  routeSummary: { id: ++n },
  ...extra,
});
const built = (): BuiltTx => ({ to: "0x6131b5fae19ea4f9d964eac0408e4408b66337b5", data: "0x", value: "0", amountIn: "1000", amountOut: "500", gas: "1" });

function api(quote: (items: QuoteRequest[]) => QuoteResult[], build: (rs: Record<string, unknown>) => BuiltTx = built) {
  const calls = { quote: vi.fn(quote), build: vi.fn(build) };
  const port = {
    quote: async (_c: number, items: QuoteRequest[]) => calls.quote(items),
    build: async (_c: number, rs: Record<string, unknown>) => calls.build(rs),
  } as unknown as ApiPort;
  return { port, calls };
}

describe("freshBuild: never builds from a stale quote", () => {
  it("re-fetches a quote older than 15 s before building", async () => {
    const { port, calls } = api(() => [ok()]);
    const now = 1_000_000;
    const old = ok("500", { fetchedAt: now - 16_000 });
    const r = await freshBuild(port, 8453, REQ, "FOO", SENDER, 100, { ...noWait, now: () => now, quote: old });
    expect(calls.quote).toHaveBeenCalledTimes(1);
    expect(calls.build).toHaveBeenCalledTimes(1);
    expect(calls.build.mock.calls[0][0]).not.toBe(old.routeSummary);
    expect(r.quote.fetchedAt).toBe(now);
  });

  it("uses a quote younger than 15 s as is", async () => {
    const { port, calls } = api(() => [ok()]);
    const now = 1_000_000;
    const recent = ok("500", { fetchedAt: now - 5_000 });
    await freshBuild(port, 8453, REQ, "FOO", SENDER, 100, { ...noWait, now: () => now, quote: recent });
    expect(calls.quote).not.toHaveBeenCalled();
    expect(calls.build.mock.calls[0][0]).toBe(recent.routeSummary);
  });

  it("an expired route is quoted again and rebuilt once, then succeeds", async () => {
    let builds = 0;
    const { port, calls } = api(
      () => [ok()],
      () => {
        if (builds++ === 0) throw new Error("expired");
        return built();
      },
    );
    const onRetry = vi.fn();
    const r = await freshBuild(port, 8453, REQ, "FOO", SENDER, 100, { ...noWait, onRetry });
    expect(r.built.to).toMatch(/^0x6131/);
    expect(calls.quote).toHaveBeenCalledTimes(2);
    expect(calls.build).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledWith(QUOTE_MESSAGES.expired);
  });

  it("gives up after one retry, with a clear message and nothing built", async () => {
    const { port } = api(
      () => [ok()],
      () => {
        throw new Error("expired");
      },
    );
    await expect(freshBuild(port, 8453, REQ, "FOO", SENDER, 100, noWait)).rejects.toMatchObject({ kind: "expired" });
  });

  it("a real no route says so, without retrying", async () => {
    const { port, calls } = api(() => [{ ok: false, reason: "no-route" }]);
    const e = await freshBuild(port, 8453, REQ, "FOO", SENDER, 100, noWait).catch((x) => x);
    expect(e).toBeInstanceOf(QuoteError);
    expect(e.kind).toBe("no-route");
    expect(e.message).toBe("No route for FOO right now");
    expect(calls.quote).toHaveBeenCalledTimes(1);
    expect(calls.build).not.toHaveBeenCalled();
  });
});

describe("quoteAll", () => {
  it("retries a busy (rate-limited) quote once and keeps a real no route", async () => {
    let round = 0;
    const { port, calls } = api((items) => {
      round++;
      return items.map((it) => (it.tokenIn === TOKEN ? { ok: false, reason: "no-route" } : round === 1 ? { ok: false, reason: "busy" } : ok()));
    });
    const other = { ...REQ, tokenIn: "0x2222222222222222222222222222222222222222" };
    const [a, b] = await quoteAll(port, 8453, [REQ, other], noWait);
    expect(a).toEqual({ ok: false, reason: "no-route" });
    expect(b.ok).toBe(true);
    expect(calls.quote).toHaveBeenCalledTimes(2);
    expect(calls.quote.mock.calls[1][0]).toEqual([other]);
  });

  it("splits big requests into chunks the proxy accepts", async () => {
    const { port, calls } = api((items) => items.map(() => ok()));
    const many = Array.from({ length: 30 }, (_, i) => ({ ...REQ, amountIn: String(i + 1) }));
    const r = await quoteAll(port, 8453, many, noWait);
    expect(r).toHaveLength(30);
    expect(calls.quote.mock.calls.every(([items]) => items.length <= 12)).toBe(true);
  });
});

describe("price moved", () => {
  it("needs a fresh click only when the drop is bigger than the slippage", () => {
    expect(priceMoved(10_000n, 9_950n, 100)).toBe(false); // −0.5% with 1% slippage
    expect(priceMoved(10_000n, 9_899n, 100)).toBe(true); // −1.01%
    expect(priceMoved(10_000n, 12_000n, 100)).toBe(false);
  });
});

describe("Preview quotes fresh, with the right error", () => {
  const row = (over: Partial<VaultRow> = {}): VaultRow => ({
    chain: "base",
    address: TOKEN,
    symbol: "FOO",
    name: "Foo",
    decimals: 18,
    balance: 10n ** 18n,
    amountIn: 10n ** 18n,
    valueUsd: 0.5,
    gasUsd: 0.01,
    netUsd: 0.49,
    status: "safe",
    tier: "verified",
    checks: [],
    reasons: [],
    checked: true,
    isNative: false,
    usdcQuote: ok("123"),
    ...over,
  });

  it("re-quotes each token to USDC instead of using the scan's quote", async () => {
    const { port, calls } = api((items) => items.map((it) => (it.tokenOut === CASHY ? ok("1000000") : ok("400000"))));
    const p = await buildPreview(port, [row()], { slippageBps: 100, warnImpactBps: 200, maxImpactBps: 500 }, noWait);
    expect(p.inputUsdc).toBe(400_000n); // fresh, not the scan's 123
    expect(calls.quote.mock.calls[0][0].some((it) => it.tokenIn === TOKEN && it.tokenOut === USDC.base)).toBe(true);
  });

  it("a token with no route right now is named", async () => {
    const { port } = api((items) => items.map((it) => (it.tokenIn === TOKEN ? { ok: false, reason: "no-route" } : ok())));
    await expect(buildPreview(port, [row()], { slippageBps: 100, warnImpactBps: 200, maxImpactBps: 500 }, noWait)).rejects.toThrow(
      "No route for FOO right now",
    );
  });
});
