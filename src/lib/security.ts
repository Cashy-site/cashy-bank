// Token verification: three tiers instead of safe/blocked.
//   🟢 verified    allowlist or partner list, a Feel.cash launch, or a clean GoPlus result plus a passing sell test
//   🟡 unverified  no security database knows it, but our sell test passed and nothing is flagged
//   🔴 blocked     any hard flag, a failed sell test, a sell test we couldn't run, or no route
// Defence in depth: every source can only add reasons to block. A source that fails or has no
// data never makes a token safer. If every source is down, everything except the lists is blocked.
import { isAllowlisted, isPartner, type ChainKey } from "../config/tokens";
import { MAX_TAX, SELL_TEST_MIN_RATIO } from "../config/rules";
import type { SecurityResult, SellTestResult, Tier } from "./types";

/** GoPlus flags that block any token, Feel.cash launches included. */
export const GOPLUS_HARD: [field: string, reason: string][] = [
  ["is_honeypot", "Honeypot: can't sell"],
  ["cannot_sell_all", "Can't sell all of it"],
  ["is_blacklisted", "Blacklist function"],
];

/** Owner powers GoPlus reports. They block unknown tokens; a Feel.cash launch is known, so they don't block it. */
export const GOPLUS_POWERS: [field: string, reason: string][] = [
  ["transfer_pausable", "Transfers can be paused"],
  ["owner_change_balance", "Owner can change balances"],
  ["hidden_owner", "Hidden owner"],
  ["selfdestruct", "Can self-destruct"],
  ["can_take_back_ownership", "Owner can take back ownership"],
  ["is_proxy", "Upgradeable contract"],
];

export const UNVERIFIED_NOTE =
  "Unverified token: our sell test passed, but no security database knows it yet. Only convert tokens you recognise.";

const isOne = (v: unknown) => v === "1" || v === 1;
const pct = (n: number) => `${Math.round(n * 100)}%`;

function tax(v: unknown): number | null {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export interface SourceView {
  /** On one of our hand-checked lists. */
  listed: "allowlist" | "partner" | null;
  feelLaunch: boolean;
  /** clean = GoPlus knows the token and found nothing; none = it answered but has no data; down = no answer. */
  goplus: "clean" | "flagged" | "none" | "down";
  honeypotIs: "clean" | "flagged" | "none" | "down";
  /** Hard reasons from the databases: block every token that isn't on a list. */
  hard: string[];
  /** Owner powers: block every token that isn't on a list or a Feel.cash launch. */
  powers: string[];
}

/** What the security sources say, before the sell test. */
export function readSources(chain: ChainKey, address: string, result: SecurityResult | undefined): SourceView {
  const listed = isAllowlisted(chain, address) ? "allowlist" : isPartner(chain, address) ? "partner" : null;
  const hard: string[] = [];
  const powers: string[] = [];

  // No result at all means the security call itself failed: every source counts as down.
  const down = new Set(result ? (result.down ?? []) : ["goplus", "honeypot", "feel"]);
  let goplus: SourceView["goplus"] = down.has("goplus") ? "down" : "none";
  const g = result?.goplus;
  if (g && typeof g === "object") {
    for (const [field, reason] of GOPLUS_HARD) if (isOne(g[field])) hard.push(reason);
    for (const [field, reason] of GOPLUS_POWERS) if (isOne(g[field])) powers.push(reason);
    const sell = tax(g.sell_tax);
    const buy = tax(g.buy_tax);
    if (sell !== null && sell > MAX_TAX) hard.push(`Sell tax ${pct(sell)}`);
    if (buy !== null && buy > MAX_TAX) hard.push(`Buy tax ${pct(buy)}`);
    // GoPlus leaves is_honeypot out when it could not test a sell: that is "no data", not clean.
    const testedSell = "is_honeypot" in g && g.is_honeypot !== "";
    goplus = hard.length || powers.length ? "flagged" : testedSell ? "clean" : "none";
  }

  let honeypotIs: SourceView["honeypotIs"] = down.has("honeypot") ? "down" : "none";
  const h = result?.honeypot;
  if (h) {
    const before = hard.length;
    if (h.isHoneypot) hard.push("Honeypot: can't sell (Honeypot.is)");
    if (h.sellTax !== null && h.sellTax > MAX_TAX) hard.push(`Sell tax ${pct(h.sellTax)} (Honeypot.is)`);
    if (h.buyTax !== null && h.buyTax > MAX_TAX) hard.push(`Buy tax ${pct(h.buyTax)} (Honeypot.is)`);
    honeypotIs = hard.length > before ? "flagged" : "clean";
  }

  return { listed, feelLaunch: result?.feel?.launched === true, goplus, honeypotIs, hard: [...new Set(hard)], powers };
}

/** Reasons that block before any quote or sell test: databases plus the name checks. */
export function preBlockReasons(view: SourceView, nameReasons: string[]): string[] {
  if (view.listed) return [];
  return [...nameReasons, ...view.hard, ...(view.feelLaunch ? [] : view.powers)];
}

export type SellOutcome =
  | { kind: "passed"; ratio: number }
  | { kind: "failed" }
  | { kind: "taxed"; loss: number }
  | { kind: "not-run" };

/** Reads one sell-test answer. Missing or errored answers are "not-run", which never passes. */
export function sellOutcome(r: SellTestResult | undefined): SellOutcome {
  if (!r) return { kind: "not-run" };
  if (!r.ok) return r.reason === "error" ? { kind: "not-run" } : { kind: "failed" };
  const quoted = BigInt(r.quoted);
  if (quoted <= 0n) return { kind: "not-run" };
  const ratio = Number((BigInt(r.received) * 1_000_000n) / quoted) / 1_000_000;
  if (ratio < SELL_TEST_MIN_RATIO) return { kind: "failed" };
  const loss = Math.round((1 - ratio) * 10_000) / 10_000;
  if (loss > MAX_TAX) return { kind: "taxed", loss };
  return { kind: "passed", ratio };
}

export interface Decision {
  tier: Tier;
  reasons: string[];
  checks: string[];
}

/** The tier for a token that has a route. (No route is blocked by the scan before this.) */
export function decideTier(view: SourceView, nameReasons: string[], sell: SellOutcome): Decision {
  if (view.listed) return { tier: "verified", reasons: [], checks: [view.listed === "partner" ? "Partner token ✓" : "Known token ✓"] };

  const reasons = preBlockReasons(view, nameReasons);
  if (sell.kind === "failed") reasons.push("Sell test failed");
  if (sell.kind === "taxed") reasons.push(`Sell test: about ${pct(sell.loss)} lost when selling (tax over 10%)`);
  if (reasons.length) return { tier: "blocked", reasons: [...new Set(reasons)], checks: [] };

  const checks: string[] = [];
  if (view.feelLaunch) checks.push("Feel.cash launch ✓");
  if (view.goplus === "clean") checks.push("GoPlus: no issues");
  if (view.honeypotIs === "clean") checks.push("Honeypot.is: no issues");
  if (sell.kind === "passed") checks.push("Sell test passed");

  if (view.feelLaunch) return { tier: "verified", reasons: [], checks };
  if (sell.kind !== "passed") return { tier: "blocked", reasons: ["Couldn't run the sell test"], checks: [] };
  if (view.goplus === "clean") return { tier: "verified", reasons: [], checks };
  // Unverified needs the databases to have answered "we don't know it". An outage is not "no data".
  if (view.goplus === "down" || view.honeypotIs === "down") {
    return { tier: "blocked", reasons: ["Security check unavailable right now. Try again in a minute"], checks: [] };
  }
  if (view.goplus === "none" && view.honeypotIs === "none") checks.push("No security data yet");
  return { tier: "unverified", reasons: [], checks };
}
