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
}

function mockApi(opts: { securityFails?: boolean; impactPct?: number } = {}): ApiPort & { log: Log } {
  const log: Log = { quotes: [], builds: [], securityCalls: [] };
  const usdcFor = (token: string, amountIn: bigint) =>
    token === USDC.base ? amountIn : BigInt(Math.round(Number(amountIn / 10n ** 12n) * (VALUE[token] ?? 0)));
  const quoteOne = (q: QuoteRequest): QuoteResult => {
    const tokenIn = q.tokenIn.toLowerCase();
    if (tokenIn === NOROUTE) return { ok: false, reason: "no route" };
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
        addresses.map((a) => [a.toLowerCase(), { goplus: a === HONEY ? { ...clean, is_honeypot: "1" } : clean, honeypot: null }]),
      );
    },
    async quote(_chainId, items) {
      log.quotes.push(...items);
      return items.map(quoteOne);
    },
    async build(_chainId, routeSummary): Promise<BuiltTx> {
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
  it("scans: 3 safe, honeypot blocked with reason, no-route greyed out", async () => {
    const api = mockApi();
    const rows = await scanChain(api, "base", USER, 1);
    const by = Object.fromEntries(rows.map((r) => [r.address, r]));
    expect(by[A].status).toBe("safe");
    expect(by[B].status).toBe("safe");
    expect(by[C].status).toBe("safe");
    expect(by[A].checked && by[B].checked && by[C].checked).toBe(true);
    expect(by[HONEY].status).toBe("blocked");
    expect(by[HONEY].checked).toBe(false);
    expect(by[HONEY].reasons).toContain("cannot sell (honeypot)");
    expect(by[HONEY].name).not.toMatch(/xyz|claim|visit/i);
    expect(by[NOROUTE].status).toBe("no-route");
    // Blocked tokens are never quoted.
    expect(api.log.quotes.some((q) => q.tokenIn.toLowerCase() === HONEY)).toBe(false);
  });

  it("fails closed when the security API is down", async () => {
    const rows = await scanChain(mockApi({ securityFails: true }), "base", USER, 1);
    for (const r of rows) {
      expect(r.status).toBe("blocked");
      expect(r.reasons).toContain("couldn't verify");
    }
  });

  it("previews through USDC for 3 tokens and executes with exact approvals only (sequential wallet)", async () => {
    const api = mockApi({ impactPct: 1 });
    const rows = await scanChain(api, "base", USER, 1);
    const selected = rows.filter((r) => r.checked);
    const preview = await buildPreview(api, selected, OPTS);
    expect(preview.path).toBe("usdc");
    expect(preview.tokenCount).toBe(3);
    expect(preview.sendUsd).toBeCloseTo(2.3, 6);
    expect(preview.impact).toBeCloseTo(0.01, 3);
    expect(preview.level).toBe("ok");
    expect(preview.minReceive < preview.receive).toBe(true);
    expect(preview.transactions).toBe(8);

    const { wallet, sent } = mockWallet(api, false);
    const steps: Step[][] = [];
    const res = await runPreview(api, wallet, preview, runOpts(steps));
    expect(res.ok).toBe(true);
    expect(res.steps.every((s) => s.status === "done")).toBe(true);
    expect(sent).toHaveLength(8);

    const appr = approvals(sent);
    expect(appr).toHaveLength(4);
    for (const a of appr) {
      expect(a.spender).toBe(ROUTER);
      expect(a.amount).not.toBe(MAX);
    }
    // Each token approval is exactly its balance; the USDC approval is exactly what arrived.
    expect(appr.slice(0, 3).map((a) => a.amount)).toEqual([E18, E18, E18]);
    expect(appr[3]).toMatchObject({ token: USDC.base, amount: 2_300_000n });
    // The honeypot and no-route tokens never reach the wallet.
    expect(sent.some((c) => [HONEY, NOROUTE].includes(c.to.toLowerCase()))).toBe(false);
  });

  it("batches into two wallet prompts when the wallet supports EIP-5792", async () => {
    const api = mockApi({ impactPct: 1 });
    const rows = await scanChain(api, "base", USER, 1);
    const preview = await buildPreview(api, rows.filter((r) => r.checked), OPTS);
    const { wallet, batches, sent } = mockWallet(api, true);
    const res = await runPreview(api, wallet, preview, runOpts([]));
    expect(res.ok).toBe(true);
    expect(sent).toHaveLength(0);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(6);
    expect(batches[1]).toHaveLength(2);
  });

  it("blocks above 5% impact, and 'receive USDC instead' stops before the buy", async () => {
    const api = mockApi({ impactPct: 7 });
    const rows = await scanChain(api, "base", USER, 1);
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
    const rows = await scanChain(api, "base", USER, 1);
    expect((await buildPreview(api, rows.filter((r) => r.checked), OPTS)).level).toBe("warn");
  });

  it("quote-only mode never touches the wallet", async () => {
    const api = mockApi();
    const rows = await scanChain(api, "base", USER, 1);
    const preview = await buildPreview(api, rows.filter((r) => r.checked), OPTS);
    const { wallet, sent, batches } = mockWallet(api, true);
    await expect(runPreview(api, wallet, preview, { ...runOpts([]), quoteOnly: true })).rejects.toThrow(/Quote only/);
    expect(sent.length + batches.length).toBe(0);
  });

  it("refuses a built swap that points at an unknown router", async () => {
    const api = mockApi();
    api.build = async (_c, rs) => ({ to: "0x9999999999999999999999999999999999999999", data: "0x", value: "0", amountIn: String(rs.amountIn), amountOut: "1", gas: "1" });
    const rows = await scanChain(api, "base", USER, 1);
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
    const rows = await scanChain(api, "base", USER, 1);
    const by = Object.fromEntries(rows.map((r) => [r.address, r]));
    expect(by[A].status).toBe("blocked");
    expect(by[A].reasons).toContain("not the real USDC (lookalike)");
    expect(by[B].status).toBe("blocked");
    expect(by[C].status).toBe("safe");
  });
});
