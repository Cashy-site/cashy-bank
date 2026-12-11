import { describe, expect, it } from "vitest";
import { decideTier, GOPLUS_HARD, GOPLUS_POWERS, readSources, sellOutcome, type SellOutcome } from "../../src/lib/security";
import { CASHY, NVDAC, PARTNER_TOKENS, USDC } from "../../src/config/tokens";
import type { SecurityResult } from "../../src/lib/types";

const TOKEN = "0x1111111111111111111111111111111111111111";
const IPOD = "0xa6af0cea8fbc93e1eccc00f1fdd9a0bba251fee1";
const clean = () => ({
  is_honeypot: "0",
  cannot_sell_all: "0",
  sell_tax: "0",
  buy_tax: "0",
  is_blacklisted: "0",
  transfer_pausable: "0",
  owner_change_balance: "0",
  hidden_owner: "0",
  selfdestruct: "0",
  is_proxy: "0",
  can_take_back_ownership: "0",
});
const PASSED: SellOutcome = { kind: "passed", ratio: 0.99 };
const NOT_RUN: SellOutcome = { kind: "not-run" };
const known = (r: Partial<SecurityResult>): SecurityResult => ({ goplus: null, honeypot: null, feel: { launched: false }, down: [], ...r });
const tier = (r: SecurityResult | undefined, sell: SellOutcome = PASSED, names: string[] = [], addr = TOKEN) =>
  decideTier(readSources("base", addr, r), names, sell);

describe("sell test outcome", () => {
  it("passes at the quote and fails closed on errors", () => {
    expect(sellOutcome({ ok: true, received: "990", quoted: "1000" }).kind).toBe("passed");
    expect(sellOutcome({ ok: false, reason: "reverted" }).kind).toBe("failed");
    expect(sellOutcome({ ok: false, reason: "approve-failed" }).kind).toBe("failed");
    expect(sellOutcome({ ok: false, reason: "error" }).kind).toBe("not-run");
    expect(sellOutcome(undefined).kind).toBe("not-run");
  });
  it("fails under 80% of the quote, and flags a loss over 10% as tax", () => {
    expect(sellOutcome({ ok: true, received: "799", quoted: "1000" }).kind).toBe("failed");
    expect(sellOutcome({ ok: true, received: "850", quoted: "1000" })).toEqual({ kind: "taxed", loss: 0.15 });
    expect(sellOutcome({ ok: true, received: "900", quoted: "1000" }).kind).toBe("passed");
  });
});

describe("tiers", () => {
  it("🟢 lists: allowlisted and partner tokens are verified without any source", () => {
    for (const a of [USDC.base, NVDAC, CASHY]) expect(tier(undefined, NOT_RUN, [], a)).toMatchObject({ tier: "verified", checks: ["Known token ✓"] });
    expect(IPOD in PARTNER_TOKENS.base).toBe(true);
    expect(tier(undefined, NOT_RUN, [], IPOD)).toMatchObject({ tier: "verified", checks: ["Partner token ✓"] });
  });

  it("🟢 a Feel.cash launch is known: verified, and its owner powers don't block it", () => {
    const d = tier(known({ goplus: { ...clean(), transfer_pausable: "1" }, feel: { launched: true, priceUsd: 0.0002, url: null } }));
    expect(d).toEqual({ tier: "verified", reasons: [], checks: ["Feel.cash launch ✓", "Sell test passed"] });
    // Even when the sell test couldn't run (Feel.cash itself answered).
    expect(tier(known({ goplus: null, feel: { launched: true, priceUsd: null, url: null } }), NOT_RUN).tier).toBe("verified");
  });

  it("🔴 a Feel.cash launch is still blocked by a honeypot flag or a failed sell test", () => {
    const feel = { launched: true as const, priceUsd: null, url: null };
    expect(tier(known({ goplus: { ...clean(), is_honeypot: "1" }, feel })).tier).toBe("blocked");
    expect(tier(known({ goplus: clean(), feel }), { kind: "failed" }).reasons).toContain("Sell test failed");
  });

  it("🟢 clean GoPlus plus a passing sell test is verified; without the sell test it is blocked", () => {
    expect(tier(known({ goplus: clean() }))).toMatchObject({ tier: "verified", checks: ["GoPlus: no issues", "Sell test passed"] });
    expect(tier(known({ goplus: clean() }), NOT_RUN)).toEqual({ tier: "blocked", reasons: ["Couldn't run the sell test"], checks: [] });
  });

  it("🟡 no database knows it, sell test passed: unverified", () => {
    expect(tier(known({ goplus: null }))).toEqual({ tier: "unverified", reasons: [], checks: ["Sell test passed", "No security data yet"] });
    // GoPlus has an entry but never tested a sell: still "no data".
    expect(tier(known({ goplus: { ...clean(), is_honeypot: "" } })).tier).toBe("unverified");
  });

  it("🔴 an outage is not 'no data': unknown tokens stay blocked when a database is down", () => {
    expect(tier(known({ goplus: null, down: ["goplus"] })).tier).toBe("blocked");
    expect(tier(known({ goplus: null, down: ["honeypot"] })).tier).toBe("blocked");
    // The whole security call failed.
    expect(tier(undefined).tier).toBe("blocked");
  });

  it.each(GOPLUS_HARD)("🔴 blocks on GoPlus %s", (field, reason) => {
    const d = tier(known({ goplus: { ...clean(), [field]: "1" } }));
    expect(d.tier).toBe("blocked");
    expect(d.reasons).toContain(reason);
  });

  it.each(GOPLUS_POWERS)("🔴 blocks unknown tokens on owner power %s", (field, reason) => {
    expect(tier(known({ goplus: { ...clean(), [field]: "1" } })).reasons).toContain(reason);
  });

  it("🔴 tax over 10% from either database, with the number", () => {
    expect(tier(known({ goplus: { ...clean(), sell_tax: "0.4" } })).reasons).toEqual(["Sell tax 40%"]);
    expect(tier(known({ goplus: { ...clean(), buy_tax: "0.11" } })).reasons).toEqual(["Buy tax 11%"]);
    const hp = { isHoneypot: false, buyTax: 0, sellTax: 0.25, flags: [] };
    expect(tier(known({ goplus: clean(), honeypot: hp })).reasons).toEqual(["Sell tax 25% (Honeypot.is)"]);
    expect(tier(known({ goplus: clean() }), { kind: "taxed", loss: 0.15 }).reasons).toEqual(["Sell test: about 15% lost when selling (tax over 10%)"]);
  });

  it("🔴 Honeypot.is saying honeypot blocks, even with clean GoPlus", () => {
    const d = tier(known({ goplus: clean(), honeypot: { isHoneypot: true, buyTax: 0, sellTax: 1, flags: [] } }));
    expect(d.tier).toBe("blocked");
    expect(d.reasons).toContain("Honeypot: can't sell (Honeypot.is)");
  });

  it("🔴 name flags block whatever the databases say", () => {
    expect(tier(known({ goplus: clean() }), PASSED, ["Not the real USDC (lookalike)"]).tier).toBe("blocked");
  });
});
