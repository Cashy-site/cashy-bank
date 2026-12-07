// The security filter. Defence in depth: a token is blocked if ANY check fails,
// and a missing or failed answer blocks it too ("couldn't verify").
import { isAllowlisted, type ChainKey } from "../config/tokens";
import { MAX_TAX } from "../config/rules";
import type { SecurityResult } from "./types";

export type Verdict = { safe: true; reasons: [] } | { safe: false; reasons: string[] };

const SAFE: Verdict = { safe: true, reasons: [] };

/** GoPlus "1" flags and the reason shown to the user. */
export const GOPLUS_FLAGS: [field: string, reason: string][] = [
  ["is_honeypot", "cannot sell (honeypot)"],
  ["cannot_sell_all", "cannot sell"],
  ["is_blacklisted", "blacklist function"],
  ["transfer_pausable", "transfers can be paused"],
  ["owner_change_balance", "owner can change balances"],
  ["hidden_owner", "hidden owner"],
  ["selfdestruct", "can self-destruct"],
  ["can_take_back_ownership", "owner can take back ownership"],
];

const isOne = (v: unknown) => v === "1" || v === 1;

function tax(v: unknown): number | null {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function assessSecurity(chain: ChainKey, address: string, result: SecurityResult | undefined): Verdict {
  if (isAllowlisted(chain, address)) return SAFE;
  const g = result?.goplus;
  if (!g || typeof g !== "object") return { safe: false, reasons: ["couldn't verify"] };

  const reasons: string[] = [];
  // GoPlus leaves is_honeypot out when it could not simulate a sell. Not knowing is not safe.
  if (!("is_honeypot" in g) || g.is_honeypot === "") reasons.push("couldn't verify it can be sold");
  for (const [field, reason] of GOPLUS_FLAGS) if (isOne(g[field])) reasons.push(reason);
  const sell = tax(g.sell_tax);
  const buy = tax(g.buy_tax);
  if (sell !== null && sell > MAX_TAX) reasons.push(`sell tax ${Math.round(sell * 100)}%`);
  if (buy !== null && buy > MAX_TAX) reasons.push(`buy tax ${Math.round(buy * 100)}%`);
  // Allowlisted tokens returned early, so any proxy here is "not a known token".
  if (isOne(g.is_proxy)) reasons.push("upgradeable proxy contract");
  if (result?.honeypot === true) reasons.push("honeypot (second check)");

  return reasons.length ? { safe: false, reasons: [...new Set(reasons)] } : SAFE;
}
