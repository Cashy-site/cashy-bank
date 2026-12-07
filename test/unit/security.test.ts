import { describe, expect, it } from "vitest";
import { assessSecurity, GOPLUS_FLAGS } from "../../src/lib/security";
import { ALLOWLIST, CASHY, NVDAC, USDC } from "../../src/config/tokens";

const TOKEN = "0x1111111111111111111111111111111111111111";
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

describe("security filter", () => {
  it("passes a clean token", () => {
    expect(assessSecurity("base", TOKEN, { goplus: clean(), honeypot: false }).safe).toBe(true);
  });

  it.each(GOPLUS_FLAGS)("blocks when %s = 1", (field, reason) => {
    const v = assessSecurity("base", TOKEN, { goplus: { ...clean(), [field]: "1" }, honeypot: null });
    expect(v.safe).toBe(false);
    expect(v.reasons).toContain(reason);
  });

  it("blocks sell tax above 10% and shows it", () => {
    const v = assessSecurity("base", TOKEN, { goplus: { ...clean(), sell_tax: "0.4" }, honeypot: null });
    expect(v).toEqual({ safe: false, reasons: ["sell tax 40%"] });
  });

  it("blocks buy tax above 10%", () => {
    const v = assessSecurity("base", TOKEN, { goplus: { ...clean(), buy_tax: "0.11" }, honeypot: null });
    expect(v.reasons).toContain("buy tax 11%");
  });

  it("allows tax of exactly 10%", () => {
    expect(assessSecurity("base", TOKEN, { goplus: { ...clean(), sell_tax: "0.1", buy_tax: "0.1" }, honeypot: null }).safe).toBe(true);
  });

  it("blocks an unknown proxy", () => {
    const v = assessSecurity("base", TOKEN, { goplus: { ...clean(), is_proxy: "1" }, honeypot: null });
    expect(v.reasons).toContain("upgradeable proxy contract");
  });

  it("fails closed when the API failed (no answer)", () => {
    expect(assessSecurity("base", TOKEN, undefined)).toEqual({ safe: false, reasons: ["couldn't verify"] });
    expect(assessSecurity("base", TOKEN, { goplus: null, honeypot: null })).toEqual({ safe: false, reasons: ["couldn't verify"] });
  });

  it("fails closed when GoPlus could not simulate a sell", () => {
    const g: Record<string, unknown> = clean();
    delete g.is_honeypot;
    expect(assessSecurity("base", TOKEN, { goplus: g, honeypot: null }).safe).toBe(false);
  });

  it("blocks when the second check says honeypot", () => {
    expect(assessSecurity("base", TOKEN, { goplus: clean(), honeypot: true }).reasons).toContain("honeypot (second check)");
  });

  it("passes every allowlisted token even with no answer or bad flags", () => {
    for (const addr of Object.keys(ALLOWLIST.base)) {
      expect(assessSecurity("base", addr, undefined).safe).toBe(true);
      expect(assessSecurity("base", addr, { goplus: { is_proxy: "1" }, honeypot: true }).safe).toBe(true);
    }
    expect(assessSecurity("base", USDC.base.toUpperCase().replace("0X", "0x"), undefined).safe).toBe(true);
    expect(assessSecurity("base", CASHY, undefined).safe).toBe(true);
    expect(assessSecurity("base", NVDAC, undefined).safe).toBe(true);
  });

  it("only allowlists on the canonical chain", () => {
    expect(assessSecurity("arbitrum", NVDAC, undefined).safe).toBe(false);
  });
});
