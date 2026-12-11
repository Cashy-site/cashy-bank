// Scan: balances → security sources → routes to USDC → sell tests → one row per token.
// Each row gets a tier (🟢 verified / 🟡 unverified / 🔴 blocked, see security.ts) and a value
// status (safe / not worth it / above the threshold). Pure apart from the ApiPort, so it is tested
// end to end with mocks.
import { ALLOWLIST, CASHY, CHAIN_IDS, NATIVE, PARTNER_TOKENS, USDC, USDC_DECIMALS, type ChainKey } from "../config/tokens";
import { MAX_SELL_TESTS, MIN_QUOTE_TO_NOMINAL, SELL_TESTS_PER_CALL } from "../config/rules";
import { quoteAll, type QuoteDeps } from "./quotes";
import { approveGasUsd, convertibleEth, gasNotWorthIt, isDust, toNumber, usdPerGas } from "./math";
import { BAIT_REASON, LINK_REASON, sanitizeLabel, sanitizeSymbol } from "./sanitize";
import { decideTier, preBlockReasons, readSources, sellOutcome } from "./security";
import type { ApiPort, QuoteOk, QuoteResult, SecurityResult, SellTestItem, SellTestResult, TokenBalance, VaultRow } from "./types";

/** Symbols of known tokens (and ETH). A different contract using one of them is a lookalike. */
const KNOWN_SYMBOLS = new Set(
  [...Object.values(ALLOWLIST), ...Object.values(PARTNER_TOKENS)]
    .flatMap((m) => Object.values(m))
    .concat(["ETH", "USDBC", "EURC"])
    .map((s) => s.toUpperCase()),
);

type ScanToken = TokenBalance & { isNative?: boolean; amountIn?: bigint };

/** Name and symbol checks: a link or bait wording in the name, or a known symbol on another contract. */
export function nameReasons(token: { symbol: string; name: string }): string[] {
  const sym = sanitizeSymbol(token.symbol);
  const name = sanitizeLabel(token.name);
  const out: string[] = [];
  if (sym.hadLink || name.hadLink) out.push(LINK_REASON);
  if (sym.hadBait || name.hadBait) out.push(BAIT_REASON);
  if (KNOWN_SYMBOLS.has(sym.text.toUpperCase())) out.push(`Not the real ${sym.text} (lookalike)`);
  return out;
}

interface ClassifyInput {
  chain: ChainKey;
  token: ScanToken;
  security: SecurityResult | undefined;
  quote: QuoteResult | null; // null for USDC itself
  sell: SellTestResult | undefined;
  thresholdUsd: number;
  perGasFallback: number;
}

export function classifyToken({ chain, token, security, quote, sell, thresholdUsd, perGasFallback }: ClassifyInput): VaultRow {
  const sym = sanitizeSymbol(token.symbol);
  const name = sanitizeLabel(token.name);
  const balance = BigInt(token.balance);
  const amountIn = token.amountIn ?? balance;
  const isUsdc = token.address.toLowerCase() === USDC[chain];
  // Value fallback for small tokens: the second price source, or the Feel.cash price for Feel launches.
  const feel = security?.feel;
  const priceUsd = token.priceUsd ?? (feel?.launched ? feel.priceUsd : null);
  const nominalUsd = priceUsd ? toNumber(amountIn, token.decimals) * priceUsd : 0;
  const base: VaultRow = {
    chain,
    address: token.address.toLowerCase(),
    symbol: sym.text,
    name: name.text,
    decimals: token.decimals,
    isNative: !!token.isNative,
    balance,
    amountIn,
    valueUsd: 0,
    gasUsd: 0,
    netUsd: 0,
    status: "blocked",
    tier: "blocked",
    reasons: [],
    checks: [],
    checked: false,
    usdcQuote: null,
  };
  const blocked = (reasons: string[], valueUsd = nominalUsd, status: VaultRow["status"] = "blocked"): VaultRow => ({
    ...base,
    valueUsd,
    status,
    tier: "blocked",
    reasons,
  });

  // 1. Database and name flags first: nothing is selectable before it passes.
  const view = token.isNative ? null : readSources(chain, token.address, security);
  const names = token.isNative ? [] : nameReasons(token);
  if (view) {
    const pre = preBlockReasons(view, names);
    if (pre.length) return blocked(pre);
  }

  // 2. A route (or USDC itself). No route is blocked too: it can't be converted.
  let valueUsd: number;
  let gasUsd: number;
  let usdcQuote: QuoteOk | null = null;
  if (isUsdc) {
    valueUsd = toNumber(amountIn, USDC_DECIMALS);
    gasUsd = approveGasUsd(perGasFallback);
  } else {
    if (amountIn <= 0n) return blocked(["All of it is kept for gas"], 0, "no-route");
    if (!quote || !quote.ok) {
      return blocked([quote && !quote.ok && quote.reason === "busy" ? "Couldn't get a quote right now. Scan again in a moment" : "No route"], nominalUsd, "no-route");
    }
    usdcQuote = quote;
    valueUsd = toNumber(BigInt(quote.amountOut), USDC_DECIMALS);
    const perGas = usdPerGas(quote.gasUsd, quote.gas) || perGasFallback;
    gasUsd = quote.gasUsd + (token.isNative ? 0 : approveGasUsd(perGas));
    // 3. Suspicious pricing: the route pays under half what a second price source says.
    if (nominalUsd > 0 && valueUsd < MIN_QUOTE_TO_NOMINAL * nominalUsd) return blocked(["Suspicious pricing"], valueUsd);
  }
  const row: VaultRow = { ...base, valueUsd, gasUsd, netUsd: valueUsd - gasUsd, usdcQuote };

  // 4. Dust threshold. Bigger tokens are hidden (and not sell-tested).
  if (!isDust(valueUsd, thresholdUsd)) {
    return valueUsd > thresholdUsd
      ? { ...row, status: "above-limit", tier: "blocked", reasons: [] }
      : blocked(["Worth nothing on the route"], valueUsd, "no-route");
  }

  // 5. Tier: lists, Feel.cash, GoPlus and the sell test.
  const decision = token.isNative
    ? { tier: "verified" as const, reasons: [], checks: ["Known token ✓"] }
    : decideTier(view!, names, sellOutcome(sell));
  if (decision.tier === "blocked") return { ...row, status: "blocked", tier: "blocked", reasons: decision.reasons };
  const tiered = { ...row, tier: decision.tier, checks: decision.checks };

  // 6. Gas versus value.
  if (gasNotWorthIt(valueUsd, gasUsd)) {
    return { ...tiered, status: "not-worth-it", reasons: [gasUsd >= valueUsd ? "Gas costs more than it's worth" : `Gas is ${Math.round((gasUsd / valueUsd) * 100)}% of the value`] };
  }
  // Only verified tokens are ticked by default. Unverified ones wait for the user to tick them.
  return { ...tiered, status: "safe", checked: decision.tier === "verified" };
}

const ORDER: Record<VaultRow["tier"], number> = { verified: 0, unverified: 1, blocked: 2 };
const STATUS_ORDER: Record<VaultRow["status"], number> = { safe: 0, "not-worth-it": 1, "no-route": 2, blocked: 3, "above-limit": 4 };

export async function scanChain(
  api: ApiPort,
  chain: ChainKey,
  address: string,
  thresholdUsd: number,
  deps: QuoteDeps = {},
): Promise<VaultRow[]> {
  const chainId = CHAIN_IDS[chain];
  const bal = await api.balances(chainId, address);

  // CASHY is the destination, not dust.
  const tokens = bal.tokens.filter((t) => t.address.toLowerCase() !== CASHY);

  // Security sources for everything not on a list, 20 at a time. A failed call fails those tokens closed.
  const toCheck = tokens.map((t) => t.address.toLowerCase()).filter((a) => !(a in ALLOWLIST[chain]) && !(a in PARTNER_TOKENS[chain]));
  const security: Record<string, SecurityResult> = {};
  for (let i = 0; i < toCheck.length; i += 20) {
    try {
      Object.assign(security, await api.security(chainId, toCheck.slice(i, i + 20)));
    } catch {
      // no data for this chunk: those tokens can only be blocked or listed
    }
  }

  // Routes to USDC, only for tokens that passed the database and name checks.
  const ethPrice = bal.native.priceUsd;
  const ethAmount = convertibleEth(BigInt(bal.native.balance), ethPrice);
  const candidates: ScanToken[] = [...tokens];
  if (BigInt(bal.native.balance) > 0n) {
    candidates.unshift({ address: NATIVE, balance: bal.native.balance, decimals: 18, name: "Ether", symbol: "ETH", priceUsd: ethPrice, isNative: true, amountIn: ethAmount });
  }
  const sec = (t: ScanToken) => security[t.address.toLowerCase()];
  const needsQuote = candidates.filter(
    (t) =>
      t.address.toLowerCase() !== USDC[chain] &&
      (t.isNative ? (t.amountIn ?? 0n) > 0n : preBlockReasons(readSources(chain, t.address, sec(t)), nameReasons(t)).length === 0),
  );
  const quotes = new Map<string, QuoteResult>();
  const quoted = await quoteAll(
    api,
    chainId,
    needsQuote.map((t) => ({ tokenIn: t.address, tokenOut: USDC[chain], amountIn: (t.amountIn ?? BigInt(t.balance)).toString() })),
    deps,
  );
  needsQuote.forEach((t, i) => quotes.set(t.address.toLowerCase(), quoted[i]));
  const anyOk = [...quotes.values()].find((q): q is QuoteOk => q.ok);
  const perGasFallback = anyOk ? usdPerGas(anyOk.gasUsd, anyOk.gas) : 0;

  // Sell tests: every unlisted token that would be shown, most valuable first. Nothing is sent.
  const toTest = needsQuote
    .filter((t) => !t.isNative && readSources(chain, t.address, sec(t)).listed === null)
    .map((t) => ({ t, q: quotes.get(t.address.toLowerCase()) }))
    .filter((x): x is { t: ScanToken; q: QuoteOk } => !!x.q?.ok && isDust(toNumber(BigInt(x.q.amountOut), USDC_DECIMALS), thresholdUsd))
    .sort((a, b) => Number(BigInt(b.q.amountOut) - BigInt(a.q.amountOut)))
    .slice(0, MAX_SELL_TESTS);
  const sells = new Map<string, SellTestResult>();
  if (toTest.length) {
    const items: SellTestItem[] = toTest.map(({ t, q }) => ({
      token: t.address.toLowerCase(),
      amountIn: (t.amountIn ?? BigInt(t.balance)).toString(),
      routeSummary: q.routeSummary,
    }));
    const runTests = async (batch: SellTestItem[]) => {
      for (let i = 0; i < batch.length; i += SELL_TESTS_PER_CALL) {
        const chunk = batch.slice(i, i + SELL_TESTS_PER_CALL);
        try {
          const res = await api.sellTest(chainId, address, chunk);
          chunk.forEach((it, j) => res[j] && sells.set(it.token, res[j]));
        } catch {
          // not run: unlisted tokens can't pass without it (Feel.cash launches excepted)
        }
      }
    };
    await runTests(items);
    // "error" means the test couldn't run (usually KyberSwap rate-limiting), not that it failed:
    // one more try after a pause. A test that still can't run keeps the token blocked.
    const again = items.filter((it) => {
      const r = sells.get(it.token);
      return !r || (!r.ok && r.reason === "error");
    });
    if (again.length) {
      await (deps.wait ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))))(deps.retryDelayMs ?? 2500);
      await runTests(again);
    }
  }

  return candidates
    .map((t) =>
      classifyToken({
        chain,
        token: t,
        security: sec(t),
        quote: quotes.get(t.address.toLowerCase()) ?? null,
        sell: sells.get(t.address.toLowerCase()),
        thresholdUsd,
        perGasFallback,
      }),
    )
    .sort((a, b) => ORDER[a.tier] - ORDER[b.tier] || STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.valueUsd - a.valueUsd);
}
