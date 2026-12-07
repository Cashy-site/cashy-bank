// Small pure rules: price impact, gas versus value, dust threshold, ETH reserve, slippage.
import { APPROVE_GAS, ETH_RESERVE_USD, MAX_GAS_SHARE } from "../config/rules";

/** Token units → decimal number (for display and USD maths only, never for amounts sent). */
export function toNumber(amount: bigint, decimals: number): number {
  if (amount === 0n) return 0;
  const s = amount.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals, s.length - decimals + 12);
  return Number(`${whole}.${frac || "0"}`);
}

/**
 * Price impact of receiving `out` CASHY for an input worth `inputUsdc` (USDC units, 6 decimals),
 * measured against a tiny reference buy (`refOut` CASHY for `refIn` USDC) at today's pool price.
 * The Feel fee is in both, so it cancels out and is shown on its own line.
 * Returns a fraction: 0.031 = 3.1%. Missing data counts as maximum impact.
 */
export function priceImpact(out: bigint, inputUsdc: bigint, refOut: bigint, refIn: bigint): number {
  if (out <= 0n || inputUsdc <= 0n || refOut <= 0n || refIn <= 0n) return 1;
  const expected = (refOut * inputUsdc) / refIn;
  if (expected <= 0n) return 1;
  // ppm precision
  const ratio = Number((out * 1_000_000n) / expected) / 1_000_000;
  return Math.min(1, Math.max(0, 1 - ratio));
}

export type ImpactLevel = "ok" | "warn" | "blocked";

export function impactLevel(impact: number, warnBps: number, maxBps: number): ImpactLevel {
  const bps = impact * 10_000;
  if (bps > maxBps) return "blocked";
  if (bps > warnBps) return "warn";
  return "ok";
}

/** USD cost of one gas unit, from a route's own gas figures. */
export function usdPerGas(gasUsd: number, gas: string | number): number {
  const g = Number(gas);
  return g > 0 && gasUsd > 0 ? gasUsd / g : 0;
}

export function approveGasUsd(perGas: number): number {
  return APPROVE_GAS * perGas;
}

/** Gas above 25% of the value: not worth converting. */
export function gasNotWorthIt(valueUsd: number, gasUsd: number): boolean {
  return gasUsd > MAX_GAS_SHARE * valueUsd;
}

/** Dust = worth something, and no more than the chosen threshold. */
export function isDust(valueUsd: number, thresholdUsd: number): boolean {
  return valueUsd > 0 && valueUsd <= thresholdUsd;
}

/** ETH that may be converted: the balance minus a $0.30 reserve for future gas. */
export function convertibleEth(balanceWei: bigint, ethPriceUsd: number | null): bigint {
  if (!ethPriceUsd || ethPriceUsd <= 0) return 0n;
  const reserveWei = BigInt(Math.ceil((ETH_RESERVE_USD / ethPriceUsd) * 1e18));
  return balanceWei > reserveWei ? balanceWei - reserveWei : 0n;
}

/** Minimum out after slippage, rounded down. */
export function minAfterSlippage(amount: bigint, slippageBps: number): bigint {
  return (amount * BigInt(10_000 - slippageBps)) / 10_000n;
}
