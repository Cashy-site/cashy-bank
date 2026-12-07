// Scan: balances → security → routes to USDC → one row per token, already sorted into
// Safe / Not worth it / Blocked / No route. Pure apart from the ApiPort, so it is tested end to end.
import { ALLOWLIST, CASHY, CHAIN_IDS, NATIVE, USDC, USDC_DECIMALS, isAllowlisted, type ChainKey } from "../config/tokens";
import { MIN_QUOTE_TO_NOMINAL } from "../config/rules";
import { approveGasUsd, convertibleEth, gasNotWorthIt, isDust, toNumber, usdPerGas } from "./math";
import { sanitizeLabel, sanitizeSymbol } from "./sanitize";
import { assessSecurity } from "./security";
import type { ApiPort, QuoteOk, QuoteResult, SecurityResult, TokenBalance, VaultRow } from "./types";

/** Symbols of known tokens (and ETH). A different contract using one of them is a lookalike. */
const KNOWN_SYMBOLS = new Set(
  [...Object.values(ALLOWLIST).flatMap((m) => Object.values(m)), "ETH", "USDBC", "EURC"].map((s) => s.toUpperCase()),
);

interface ClassifyInput {
  chain: ChainKey;
  token: TokenBalance & { isNative?: boolean; amountIn?: bigint };
  security: SecurityResult | undefined;
  quote: QuoteResult | null; // null for USDC itself
  thresholdUsd: number;
  perGasFallback: number;
}

export function classifyToken({ chain, token, security, quote, thresholdUsd, perGasFallback }: ClassifyInput): VaultRow {
  const sym = sanitizeSymbol(token.symbol);
  const name = sanitizeLabel(token.name);
  const balance = BigInt(token.balance);
  const amountIn = token.amountIn ?? balance;
  const isUsdc = token.address.toLowerCase() === USDC[chain];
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
    reasons: [],
    checked: false,
    usdcQuote: null,
  };

  // 1. Security first: nothing is selectable before it passes.
  if (!token.isNative) {
    const verdict = assessSecurity(chain, token.address, security);
    const reasons = verdict.safe ? [] : [...verdict.reasons];
    if (!isAllowlisted(chain, token.address)) {
      if (sym.hadLink || name.hadLink) reasons.push("link in token name (scam airdrop pattern)");
      if (KNOWN_SYMBOLS.has(sym.text.toUpperCase())) reasons.push(`not the real ${sym.text} (lookalike)`);
    }
    if (reasons.length) return { ...base, status: "blocked", reasons };
  }

  // 2. A route (or USDC itself).
  let valueUsd: number;
  let gasUsd: number;
  let usdcQuote: QuoteOk | null = null;
  if (isUsdc) {
    valueUsd = toNumber(amountIn, USDC_DECIMALS);
    gasUsd = approveGasUsd(perGasFallback);
  } else {
    if (amountIn <= 0n) return { ...base, status: "no-route", reasons: ["all of it is kept for gas"] };
    if (!quote || !quote.ok) return { ...base, status: "no-route", reasons: ["no route"] };
    usdcQuote = quote;
    valueUsd = toNumber(BigInt(quote.amountOut), USDC_DECIMALS);
    const perGas = usdPerGas(quote.gasUsd, quote.gas) || perGasFallback;
    gasUsd = quote.gasUsd + (token.isNative ? 0 : approveGasUsd(perGas));
    // 3. Suspicious pricing: the route pays under half what a second price source says.
    if (token.priceUsd && token.priceUsd > 0) {
      const nominal = toNumber(amountIn, token.decimals) * token.priceUsd;
      if (nominal > 0 && valueUsd < MIN_QUOTE_TO_NOMINAL * nominal) {
        return { ...base, valueUsd, status: "blocked", reasons: ["suspicious pricing"] };
      }
    }
  }
  const row: VaultRow = { ...base, valueUsd, gasUsd, netUsd: valueUsd - gasUsd, usdcQuote };

  // 4. Dust threshold.
  if (!isDust(valueUsd, thresholdUsd)) {
    return { ...row, status: valueUsd > thresholdUsd ? "above-limit" : "no-route", reasons: valueUsd > thresholdUsd ? [] : ["worth nothing on the route"] };
  }
  // 5. Gas versus value.
  if (gasNotWorthIt(valueUsd, gasUsd)) {
    return { ...row, status: "not-worth-it", reasons: [`gas is ${Math.round((gasUsd / valueUsd) * 100)}% of the value`] };
  }
  return { ...row, status: "safe", checked: true };
}

const ORDER: Record<VaultRow["status"], number> = { safe: 0, "not-worth-it": 1, "no-route": 2, blocked: 3, "above-limit": 4 };

export async function scanChain(api: ApiPort, chain: ChainKey, address: string, thresholdUsd: number): Promise<VaultRow[]> {
  const chainId = CHAIN_IDS[chain];
  const bal = await api.balances(chainId, address);

  // CASHY is the destination, not dust.
  const tokens = bal.tokens.filter((t) => t.address.toLowerCase() !== CASHY);

  // Security for everything not on the allowlist. If the call fails, every token fails closed.
  const toCheck = tokens.filter((t) => !isAllowlisted(chain, t.address)).map((t) => t.address);
  let security: Record<string, SecurityResult> = {};
  if (toCheck.length) {
    try {
      security = await api.security(chainId, toCheck);
    } catch {
      security = {};
    }
  }

  // Routes to USDC, only for tokens that passed security (saves calls, and blocked ones stay blocked).
  const ethPrice = bal.native.priceUsd;
  const ethAmount = convertibleEth(BigInt(bal.native.balance), ethPrice);
  const candidates: (TokenBalance & { isNative?: boolean; amountIn?: bigint })[] = [...tokens];
  if (BigInt(bal.native.balance) > 0n) {
    candidates.unshift({ address: NATIVE, balance: bal.native.balance, decimals: 18, name: "Ether", symbol: "ETH", priceUsd: ethPrice, isNative: true, amountIn: ethAmount });
  }
  const needsQuote = candidates.filter(
    (t) =>
      t.address.toLowerCase() !== USDC[chain] &&
      (t.isNative ? (t.amountIn ?? 0n) > 0n : assessSecurity(chain, t.address, security[t.address.toLowerCase()]).safe),
  );
  const quotes = new Map<string, QuoteResult>();
  for (let i = 0; i < needsQuote.length; i += 25) {
    const chunk = needsQuote.slice(i, i + 25);
    try {
      const res = await api.quote(
        chainId,
        chunk.map((t) => ({ tokenIn: t.address, tokenOut: USDC[chain], amountIn: (t.amountIn ?? BigInt(t.balance)).toString() })),
      );
      chunk.forEach((t, j) => quotes.set(t.address.toLowerCase(), res[j] ?? { ok: false, reason: "no route" }));
    } catch {
      chunk.forEach((t) => quotes.set(t.address.toLowerCase(), { ok: false, reason: "no route" }));
    }
  }
  const anyOk = [...quotes.values()].find((q): q is QuoteOk => q.ok);
  const perGasFallback = anyOk ? usdPerGas(anyOk.gasUsd, anyOk.gas) : 0;

  return candidates
    .map((t) =>
      classifyToken({
        chain,
        token: t,
        security: security[t.address.toLowerCase()],
        quote: quotes.get(t.address.toLowerCase()) ?? null,
        thresholdUsd,
        perGasFallback,
      }),
    )
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.valueUsd - a.valueUsd);
}
