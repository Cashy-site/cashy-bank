// Fixed rules. Numbers the team may tune later live here, not in screens.

/** Dust-threshold choices in USD. A token counts as dust when it is worth this much or less. */
export const DUST_THRESHOLDS = [0.5, 1, 1.5] as const;
export const DEFAULT_DUST_THRESHOLD = 1;

/** Gas above this share of a token's value makes it "not worth it". */
export const MAX_GAS_SHARE = 0.25;

/** ETH kept back on each chain for future gas. */
export const ETH_RESERVE_USD = 0.3;

/** A quote worth less than this share of the second price source is "suspicious pricing". */
export const MIN_QUOTE_TO_NOMINAL = 0.5;

/** Buy or sell tax above this blocks a token. */
export const MAX_TAX = 0.1;

/** Slippage choices in basis points. Default 1%, never above 3%. */
export const SLIPPAGE_CHOICES_BPS = [50, 100, 200, 300] as const;
export const MAX_SLIPPAGE_BPS = 300;

/** Holding at least this much CASHY qualifies for Payday. */
export const PAYDAY_MIN_CASHY = 100_000;

/** Approval gas estimate (an ERC-20 approve is about 46k gas; rounded up). */
export const APPROVE_GAS = 50_000;

/** Size of the tiny reference buy used to measure price impact, in USDC (6 decimals). */
export const REFERENCE_BUY_USDC = 100_000n; // $0.10
