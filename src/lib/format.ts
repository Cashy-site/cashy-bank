import { CASHY_DECIMALS, EXPLORERS, type ChainKey } from "../config/tokens";
import { toNumber } from "./math";

/** "$0.82", "−$0.01" (a real minus sign before the $), and never "$-0.00". */
export const usd = (n: number | null | undefined, digits = 2) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  const rounded = Number(n.toFixed(digits));
  const body = Math.abs(rounded).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return rounded < 0 ? `−$${body}` : `$${body}`;
};

export const usdCompact = (n: number | null | undefined) =>
  n === null || n === undefined || !Number.isFinite(n) ? "–" : `$${Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n)}`;

export const tokenAmount = (amount: bigint, decimals: number) => {
  const n = toNumber(amount, decimals);
  if (n === 0) return "0";
  if (n < 0.0001) return "<0.0001";
  return n.toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 6 : n < 1000 ? 4 : 0 });
};

export const cashy = (amount: bigint) => Math.floor(toNumber(amount, CASHY_DECIMALS)).toLocaleString("en-US");

export const pct = (fraction: number, digits = 2) => `${(fraction * 100).toFixed(digits)}%`;
export const bps = (b: number) => `${(b / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export const txUrl = (chain: ChainKey, hash: string) => `${EXPLORERS[chain]}/tx/${hash}`;
export const explorerName = (chain: ChainKey) => ({ base: "BaseScan", arbitrum: "Arbiscan", optimism: "Optimistic Etherscan" })[chain];

/** Price like 0.00001687 → "$0.00001687". */
export const price = (n: number | null) =>
  n === null || !Number.isFinite(n) ? "–" : `$${n < 0.01 ? n.toPrecision(4) : n.toFixed(4)}`;
