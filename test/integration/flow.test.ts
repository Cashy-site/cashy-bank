// Full flow on Base with mocked APIs and a mocked wallet:
// 3 good dust tokens, 1 honeypot and 1 token with no route.
import { describe, expect, it } from "vitest";
import { decodeFunctionData, erc20Abi, maxUint256 as MAX } from "viem";
import { scanChain } from "../../src/lib/scan";
import { buildPreview, usdcOnly } from "../../src/lib/plan";
import { runPreview, type Call, type Step, type WalletPort } from "../../src/lib/execute";
import { CASHY, KYBER_ROUTERS, USDC } from "../../src/config/tokens";
import type { ApiPort, BuiltTx, QuoteRequest, QuoteResult } from "../../src/lib/types";

const ROUTER = KYBER_ROUTERS[0] as `0x${string}`;
const USER = "0x00000000000000000000000000000000000000aa" as const;
const A = "0xa000000000000000000000000000000000000001";
const B = "0xb000000000000000000000000000000000000002";
const C = "0xc000000000000000000000000000000000000003";
const HONEY = "0xd000000000000000000000000000000000000004";
const NOROUTE = "0xe000000000000000000000000000000000000005";
const E18 = 10n ** 18n;

// USD value per whole token, and so USDC units per token unit.
const VALUE: Record<string, number> = { [A]: 0.8, [B]: 0.6, [C]: 0.9, [HONEY]: 0.5 };
const CASHY_PER_USDC_UNIT = 57_000n * E18 / 1_000_000n; // 57,000 CASHY per $1 at the reference price

const clean = { is_honeypot: "0", cannot_sell_all: "0", sell_tax: "0", buy_tax: "0", is_proxy: "0" };

interface Log {
  quotes: QuoteRequest[];
  builds: Record<string, unknown>[];
  securityCalls: string[][];
  sellTests: string[];
}

function mockApi(
  opts: { securityFails?: boolean; sellTestFails?: boolean; impactPct?: number; revert?: string[]; feel?: string[]; expireBuilds?: number } = {},
): ApiPort & { log: Log } {
  const log: Log = { quotes: [], builds: [], securityCalls: [], sellTests: [] };
  let expired = 0;
  const usdcFor = (token: string, amountIn: bigint) =>
    token === USDC.base ? amountIn : BigInt(Math.round(Number(amountIn / 10n ** 12n) * (VALUE[token] ?? 0)));
  const quoteOne = (q: QuoteRequest): QuoteResult => {
    const tokenIn = q.tokenIn.toLowerCase();
    if (tokenIn === NOROUTE) return { ok: false, reason: "no-route" };
    const amountIn = BigInt(q.amountIn);
    const usdc = usdcFor(tokenIn, amountIn);
    let amountOut = usdc;
    if (q.tokenOut === CASHY) {
      const big = usdc > 200_000n; // bigger than the $0.10 reference buy
      const impact = big ? BigInt(Math.round((opts.impactPct ?? 1) * 100)) : 0n;
      amountOut = (usdc * CASHY_PER_USDC_UNIT * (10_000n - impact)) / 10_000n;
    }
    return {
      ok: true,
      routerAddress: ROUTER,
      amountOut: amountOut.toString(),
      amountInUsd: Number(usdc) / 1e6,
      amountOutUsd: Number(usdc) / 1e6,
      gasUsd: 0.004,
      gas: "200000",
      routeSummary: { tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: amountOut.toString() },
    };
  };
  return {
    log,
    async balances() {
      return {
        native: { balance: "0", priceUsd: 3000 },
        tokens: [
          { address: A, balance: E18.toString(), decimals: 18, name: "Alpha", symbol: "ALP", priceUsd: 0.8 },
          { address: B, balance: E18.toString(), decimals: 18, name: "Beta", symbol: "BET", priceUsd: 0.6 },
          { address: C, balance: E18.toString(), decimals: 18, name: "Gamma", symbol: "GAM", priceUsd: 0.9 },
          { address: HONEY, balance: E18.toString(), decimals: 18, name: "Visit honey-claim.xyz", symbol: "HONEY", priceUsd: 0.5 },
          { address: NOROUTE, balance: E18.toString(), decimals: 18, name: "Lost", symbol: "LOST", priceUsd: null },
        ],
      };
    },
    async security(_chainId, addresses) {
      log.securityCalls.push(addresses);
      if (opts.securityFails) throw new Error("GoPlus down");
      return Object.fromEntries(
        addresses.map((a) => [
          a.toLowerCase(),
          {
            goplus: a === HONEY ? { ...clean, is_honeypot: "1" } : clean,
            honeypot: null,
            feel: opts.feel?.includes(a.toLowerCase()) ? { launched: true as const, priceUsd: null, url: null } : { launched: false as const },
            down: [],
          },
        ]),
      );
    },
    async sellTest(_chainId, _sender, items) {
      log.sellTests.push(...items.map((i) => i.token));
      if (opts.sellTestFails) throw new Error("Alchemy down");
      return items.map((i) =>
        opts.revert?.includes(i.token)
          ? { ok: false as const, reason: "reverted" as const }
          : { ok: true as const, received: String(i.routeSummary.amountOut), quoted: String(i.routeSummary.amountOut) },
      );
    },
    async quote(_chainId, items) {
      log.quotes.push(...items);
      return items.map(quoteOne);
    },
    async build(_chainId, routeSummary): Promise<BuiltTx> {
      // Kyber refusing a route it can no longer build (the proxy answers 409 "expired").
      if (expired < (opts.expireBuilds ?? 0)) {
        expired++;
        throw new Error("expired");
      }
      log.builds.push(routeSummary);
      return {
        to: ROUTER,
        data: "0xdeadbeef",
        value: "0",
        amountIn: String(routeSummary.amountIn),
        amountOut: String(routeSummary.amountOut),
        gas: "200000",
      };
    },
  };
}

function mockWallet(api: ReturnType<typeof mockApi>, batch: boolean) {
  const sent: Call[] = [];
  const batches: Call[][] = [];
  let usdc = 0n;
  let n = 0;
  const apply = (c: Call) => {
    // A swap to USDC credits the wallet with the routed amount.
    if (c.to === ROUTER) {
      const rs = api.log.builds[n++];
      if (rs?.tokenOut === USDC.base) usdc += BigInt(String(rs.amountOut));
    }
  };
  const wallet: WalletPort = {
    account: USER,
    supportsBatch: async () => batch,
    async send(c) {
      sent.push(c);
      apply(c);
      return { hash: `0x${sent.length.toString(16).padStart(64, "0")}`, ok: true };
    },
    async sendBatch(calls) {
      batches.push(calls);
      calls.forEach(apply);
      return { hashes: calls.map((_, i) => `0x${(batches.length * 100 + i).toString(16).padStart(64, "0")}` as `0x${string}`), ok: true };
    },
    allowance: async () => 0n,
    balanceOf: async () => usdc,
  };
  return { wallet, sent, batches };
}

/** No real waiting between retries in tests. */
const FAST = { wait: async () => {}, retryDelayMs: 0 };
const OPTS = { slippageBps: 100, warnImpactBps: 200, maxImpactBps: 500 };
const runOpts = (steps: Step[][]) => ({ ...OPTS, quoteOnly: false, onUpdate: (s: Step[]) => steps.push(s) });

function approvals(calls: Call[]) {
  return calls
    .filter((c) => c.to !== ROUTER)
    .map((c) => {
      const d = decodeFunctionData({ abi: erc20Abi, data: c.data });
      expect(d.functionName).toBe("approve");
      const [spender, amount] = d.args as [string, bigint];
      return { token: c.to.toLowerCase(), spender: spender.toLowerCase(), amount };
    });
}

describe("full flow on Base (mocked)", () => {
  it("scans: 3 verified (clean GoPlus + sell test), honeypot blocked with reason, no route blocked", async () => {
    const api = mockApi();
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const by = Object.fromEntries(rows.map((r) => [r.address, r]));
    for (const t of [A, B, C]) {
      expect(by[t]).toMatchObject({ status: "safe", tier: "verified", checked: true, checks: ["GoPlus: no issues", "Sell test passed"] });
    }
    expect(by[HONEY]).toMatchObject({ status: "blocked", tier: "blocked", checked: false });
    expect(by[HONEY].reasons).toContain("Honeypot: can't sell");
    expect(by[HONEY].name).not.toMatch(/xyz|claim|visit/i);
    expect(by[NOROUTE]).toMatchObject({ status: "no-route", tier: "blocked", reasons: ["No route"] });
    // Blocked tokens are never quoted or sell-tested.
    expect(api.log.quotes.some((q) => q.tokenIn.toLowerCase() === HONEY)).toBe(false);
    expect(api.log.sellTests).toEqual(expect.arrayContaining([A, B, C]));
    expect(api.log.sellTests).not.toContain(HONEY);
  });

  it("every security source down: everything unlisted stays blocked (fail closed)", async () => {
    const rows = await scanChain(mockApi({ securityFails: true, sellTestFails: true }), "base", USER, 1, FAST);
    for (const r of rows) expect(r.tier).toBe("blocked");
    // Even if the sell test still works, an outage of the databases is not "no data".
    const rows2 = await scanChain(mockApi({ securityFails: true }), "base", USER, 1, FAST);
    for (const r of rows2) expect(r.tier).toBe("blocked");
  });

  it("a token whose simulated sell reverts is blocked as 'Sell test failed'", async () => {
    const rows = await scanChain(mockApi({ revert: [B] }), "base", USER, 1, FAST);
    const b = rows.find((r) => r.address === B)!;
    expect(b).toMatchObject({ tier: "blocked", status: "blocked", checked: false, reasons: ["Sell test failed"] });
  });

  it("previews each token straight to CASHY (no USDC leg) and executes with exact approvals only (sequential wallet)", async () => {
    const api = mockApi({ impactPct: 1 });
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const selected = rows.filter((r) => r.checked);
    const preview = await buildPreview(api, selected, OPTS);
    expect(preview.path).toBe("direct");
    expect(preview.tokenCount).toBe(3);
    expect(preview.sendUsd).toBeCloseTo(2.3, 6);
    expect(preview.impact).toBeCloseTo(0.01, 3);
    expect(preview.level).toBe("ok");
    expect(preview.minReceive < preview.receive).toBe(true);
    expect(preview.transactions).toBe(6); // approve + swap per token, nothing else

    const { wallet, sent } = mockWallet(api, false);
    const steps: Step[][] = [];
    const res = await runPreview(api, wallet, preview, runOpts(steps));
    expect(res.ok).toBe(true);
    expect(res.steps.every((s) => s.status === "done")).toBe(true);
    expect(res.steps.map((s) => s.label).sort()).toEqual([
      "Approve ALP (exact amount)",
      "Approve BET (exact amount)",
      "Approve GAM (exact amount)",
      "Swap ALP → CASHY",
      "Swap BET → CASHY",
      "Swap GAM → CASHY",
    ]);
    expect(sent).toHaveLength(6);
    // Every swap was built for CASHY; no USDC leg and no USDC approval.
    expect(api.log.builds.every((rs) => String(rs.tokenOut).toLowerCase() === CASHY)).toBe(true);

    const appr = approvals(sent);
    expect(appr).toHaveLength(3);
    for (const a of appr) {
      expect(a.spender).toBe(ROUTER);
      expect(a.amount).not.toBe(MAX);
    }
    // Each token approval is exactly its balance.
    expect(appr.map((a) => a.amount)).toEqual([E18, E18, E18]);
    expect(appr.some((a) => a.token === USDC.base)).toBe(false);
    // The honeypot and no-route tokens never reach the wallet.
    expect(sent.some((c) => [HONEY, NOROUTE].includes(c.to.toLowerCase()))).toBe(false);
  });

  it("batches into one wallet prompt when the wallet supports EIP-5792", async () => {
    const api = mockApi({ impactPct: 1 });
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const preview = await buildPreview(api, rows.filter((r) => r.checked), OPTS);
    const { wallet, batches, sent } = mockWallet(api, true);
    const res = await runPreview(api, wallet, preview, runOpts([]));
    expect(res.ok).toBe(true);
    expect(sent).toHaveLength(0);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(6);
  });

  it("blocks above 5% impact, and 'receive USDC instead' stops before the buy", async () => {
    const api = mockApi({ impactPct: 7 });
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const preview = await buildPreview(api, rows.filter((r) => r.checked), OPTS);
    expect(preview.level).toBe("blocked");
    const { wallet } = mockWallet(api, false);
    await expect(runPreview(api, wallet, preview, runOpts([]))).rejects.toThrow(/impact/);

    const fallback = usdcOnly(preview);
    const w2 = mockWallet(api, false);
    const res = await runPreview(api, w2.wallet, fallback, runOpts([]));
    expect(res.ok).toBe(true);
    expect(res.steps.some((s) => s.kind === "buy")).toBe(false);
    expect(w2.sent).toHaveLength(6);
  });

  it("warns between 2% and 5%", async () => {
    const api = mockApi({ impactPct: 3 });
    const rows = await scanChain(api, "base", USER, 1, FAST);
    expect((await buildPreview(api, rows.filter((r) => r.checked), OPTS)).level).toBe("warn");
  });

  it("quote-only mode never touches the wallet", async () => {
    const api = mockApi();
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const preview = await buildPreview(api, rows.filter((r) => r.checked), OPTS);
    const { wallet, sent, batches } = mockWallet(api, true);
    await expect(runPreview(api, wallet, preview, { ...runOpts([]), quoteOnly: true })).rejects.toThrow(/Quote only/);
    expect(sent.length + batches.length).toBe(0);
  });

  it("refuses a built swap that points at an unknown router", async () => {
    const api = mockApi();
    api.build = async (_c, rs) => ({ to: "0x9999999999999999999999999999999999999999", data: "0x", value: "0", amountIn: String(rs.amountIn), amountOut: "1", gas: "1" });
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const preview = await buildPreview(api, rows.filter((r) => r.checked).slice(0, 1), OPTS);
    const { wallet, sent } = mockWallet(api, false);
    const res = await runPreview(api, wallet, preview, runOpts([]));
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/router/);
    expect(sent).toHaveLength(0);
  });
});

describe("lookalikes", () => {
  it("blocks a non-allowlisted token whose symbol copies a known one", async () => {
    const api = mockApi();
    const real = api.balances;
    api.balances = async (c, a) => {
      const b = await real(c, a);
      b.tokens[0] = { ...b.tokens[0], symbol: "CLAIM-USDC", name: "USD Coin" };
      b.tokens[1] = { ...b.tokens[1], symbol: "cashy" };
      return b;
    };
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const by = Object.fromEntries(rows.map((r) => [r.address, r]));
    expect(by[A].tier).toBe("blocked");
    expect(by[A].reasons).toContain("Not the real USDC (lookalike)");
    expect(by[A].reasons.some((x) => /airdrop wording/.test(x))).toBe(true);
    expect(by[B].tier).toBe("blocked");
    expect(by[C].tier).toBe("verified");
  });
});

describe("stale routes", () => {
  it("an expired route is quoted again and rebuilt once; the run completes with the same exact approvals", async () => {
    const api = mockApi({ impactPct: 1, expireBuilds: 1 });
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const preview = await buildPreview(api, rows.filter((r) => r.checked), OPTS);
    const { wallet, sent } = mockWallet(api, false);
    const steps: Step[][] = [];
    const quotesBefore = api.log.quotes.length;
    const res = await runPreview(api, wallet, preview, { ...runOpts(steps), quoteDeps: { wait: async () => {}, retryDelayMs: 0 } });
    expect(res.ok).toBe(true);
    expect(sent).toHaveLength(6);
    expect(steps.flat().some((s) => s.note === "Quote expired, refreshing…")).toBe(true);
    // Every swap was quoted at run time (never the preview's route), plus one extra for the retry.
    expect(api.log.quotes.length - quotesBefore).toBe(3 + 1);
    expect(approvals(sent).slice(0, 3).map((a) => a.amount)).toEqual([E18, E18, E18]);
  });
});

describe("three tiers, end to end", () => {
  const IPOD = "0xa6af0cea8fbc93e1eccc00f1fdd9a0bba251fee1";

  it("IPOD is 🟢 through the partner list, without needing any security source", async () => {
    const api = mockApi({ securityFails: true, sellTestFails: true });
    const real = api.balances;
    api.balances = async (c, a) => {
      const b = await real(c, a);
      b.tokens.push({ address: IPOD, balance: (2n * E18).toString(), decimals: 18, name: "iPod", symbol: "IPOD", priceUsd: null });
      return b;
    };
    VALUE[IPOD] = 0.2;
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const ipod = rows.find((r) => r.address === IPOD)!;
    expect(ipod).toMatchObject({ tier: "verified", status: "safe", checked: true, checks: ["Partner token ✓"] });
    // Listed tokens are not sent to the security sources or the sell test.
    expect(api.log.securityCalls.flat()).not.toContain(IPOD);
    expect(api.log.sellTests).not.toContain(IPOD);
  });

  it("a Feel.cash launch is 🟢 through Feel.cash alone (IPOD's other route to green)", async () => {
    const rows = await scanChain(mockApi({ feel: [A] }), "base", USER, 1, FAST);
    expect(rows.find((r) => r.address === A)).toMatchObject({ tier: "verified", checked: true, checks: ["Feel.cash launch ✓", "GoPlus: no issues", "Sell test passed"] });
  });

  it("an unknown token (no database has data) with a passing sell test is 🟡: selectable, unticked", async () => {
    const api = mockApi();
    api.security = async (_c, addresses) =>
      Object.fromEntries(addresses.map((a) => [a.toLowerCase(), { goplus: null, honeypot: null, feel: { launched: false as const }, down: [] }]));
    const rows = await scanChain(api, "base", USER, 1, FAST);
    const a = rows.find((r) => r.address === A)!;
    expect(a).toMatchObject({ tier: "unverified", status: "safe", checked: false, checks: ["Sell test passed", "No security data yet"] });
    // The honeypot's name still blocks it (link in the name), whatever the databases say.
    expect(rows.find((r) => r.address === HONEY)!.tier).toBe("blocked");
  });

  it("a mock honeypot whose sell simulation reverts is 🔴, even with no database data", async () => {
    const api = mockApi({ revert: [C] });
    api.security = async (_c, addresses) =>
      Object.fromEntries(addresses.map((a) => [a.toLowerCase(), { goplus: null, honeypot: null, feel: { launched: false as const }, down: [] }]));
    const rows = await scanChain(api, "base", USER, 1, FAST);
    expect(rows.find((r) => r.address === C)).toMatchObject({ tier: "blocked", reasons: ["Sell test failed"] });
  });
});

describe("sell tests that couldn't run", () => {
  it("are tried once more; a token whose test then passes is not blocked", async () => {
    const api = mockApi();
    const real = api.sellTest;
    let call = 0;
    api.sellTest = async (c, s, items) => (call++ === 0 ? items.map(() => ({ ok: false as const, reason: "error" as const })) : real(c, s, items));
    const rows = await scanChain(api, "base", USER, 1, FAST);
    expect(rows.find((r) => r.address === A)!.tier).toBe("verified");
    expect(call).toBe(2);
  });

  it("still blocked if the retry can't run either (fail closed)", async () => {
    const api = mockApi();
    api.sellTest = async (_c, _s, items) => items.map(() => ({ ok: false as const, reason: "error" as const }));
    const rows = await scanChain(api, "base", USER, 1, FAST);
    expect(rows.find((r) => r.address === A)).toMatchObject({ tier: "blocked", reasons: ["Couldn't run the sell test"] });
  });
});
