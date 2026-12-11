import { describe, expect, it } from "vitest";
import { sanitizeLabel, sanitizeSymbol } from "../../src/lib/sanitize";

describe("token name sanitiser", () => {
  it("keeps normal names", () => {
    expect(sanitizeLabel("USD Coin")).toMatchObject({ text: "USD Coin", hadLink: false, changed: false });
    expect(sanitizeSymbol("cbBTC").text).toBe("cbBTC");
  });

  it("strips URLs and flags them", () => {
    const s = sanitizeLabel("Visit https://claim-base.xyz to claim");
    expect(s.hadLink).toBe(true);
    expect(s.text).not.toMatch(/http|xyz|claim|visit/i);
  });

  it("catches bare domains", () => {
    expect(sanitizeLabel("$500 USDC at usdc-gift.com").hadLink).toBe(true);
    expect(sanitizeLabel("www.free-eth").hadLink).toBe(true);
    expect(sanitizeLabel("t.me/scam").hadLink).toBe(true);
  });

  it("removes bait words", () => {
    expect(sanitizeLabel("Airdrop Reward Token").text).toBe("Token");
    expect(sanitizeLabel("CLAIM").text).toBe("Unknown");
  });

  it("folds lookalike letters before checking for links", () => {
    const s = sanitizeLabel("ｗｗｗ.ｃｌａｉｍ.ｃｏｍ");
    expect(s.hadLink).toBe(true);
    expect(s.text).toBe("Unknown");
  });

  it("drops non-ASCII lookalikes and emoji", () => {
    expect(sanitizeLabel("UЅDС 🎁").text).toBe("UD"); // Cyrillic Ѕ and С removed
  });

  it("removes markup characters and truncates", () => {
    expect(sanitizeLabel('<img src="x">')).toMatchObject({ hadLink: false });
    expect(sanitizeLabel('<img src="x">').text).not.toMatch(/[<>"]/);
    expect(sanitizeLabel("A".repeat(40)).text.length).toBe(24);
    expect(sanitizeSymbol("ABCDEFGHIJKLMNOP").text.length).toBe(12);
  });

  it("falls back on empty or non-string input", () => {
    expect(sanitizeLabel(null).text).toBe("Unknown");
    expect(sanitizeSymbol("").text).toBe("???");
  });
});
