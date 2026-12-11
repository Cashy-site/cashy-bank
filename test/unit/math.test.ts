import { describe, expect, it } from "vitest";
import {
  convertibleEth,
  gasNotWorthIt,
  impactLevel,
  isDust,
  minAfterSlippage,
  priceImpact,
  toNumber,
} from "../../src/lib/math";
import { choosePath, countTransactions, firstRound } from "../../src/lib/plan";
import type { VaultRow } from "../../src/lib/types";

const E18 = 10n ** 18n;

describe("price impact", () => {
  // Reference: $0.10 (100_000 USDC units) buys 5,700 CASHY.
  const refIn = 100_000n;
  const refOut = 5_700n * E18;

  it("is 0 at the reference price", () => {
    expect(priceImpact(57_000n * E18, 1_000_000n, refOut, refIn)).toBeCloseTo(0, 6);
  });

  it("measures the shortfall against the reference", () => {
    // $1 should buy 57,000; getting 54,150 is 5% impact.
    expect(priceImpact(54_150n * E18, 1_000_000n, refOut, refIn)).toBeCloseTo(0.05, 6);
  });

  it("leaves out the Feel fee: a 3% fee in both the reference and the quote cancels out", () => {
    // Both quotes come from the pool after its 3% fee. Only the extra shortfall is impact.
    const feeRefOut = (refOut * 97n) / 100n;
    expect(priceImpact((57_000n * E18 * 97n) / 100n, 1_000_000n, feeRefOut, refIn)).toBeCloseTo(0, 6);
    expect(priceImpact((54_150n * E18 * 97n) / 100n, 1_000_000n, feeRefOut, refIn)).toBeCloseTo(0.05, 6);
  });

  it("never goes negative", () => {
    expect(priceImpact(60_000n * E18, 1_000_000n, refOut, refIn)).toBe(0);
  });

  it("treats missing data as maximum impact", () => {
    expect(priceImpact(0n, 1_000_000n, refOut, refIn)).toBe(1);
    expect(priceImpact(1n, 1_000_000n, 0n, refIn)).toBe(1);
  });

  it("warns above 2% and blocks above 5%", () => {
    expect(impactLevel(0.02, 200, 500)).toBe("ok");
    expect(impactLevel(0.0201, 200, 500)).toBe("warn");
    expect(impactLevel(0.05, 200, 500)).toBe("warn");
    expect(impactLevel(0.0501, 200, 500)).toBe("blocked");
  });
});

describe("gas versus value", () => {
  it("flags gas above 25% of the value", () => {
    expect(gasNotWorthIt(1, 0.25)).toBe(false);
    expect(gasNotWorthIt(1, 0.26)).toBe(true);
    expect(gasNotWorthIt(0.5, 0.02)).toBe(false);
  });
});

describe("dust threshold", () => {
  it.each([
    [0.49, 0.5, true],
    [0.5, 0.5, true],
    [0.51, 0.5, false],
    [1, 1, true],
    [1.2, 1, false],
    [1.5, 1.5, true],
    [0, 1, false],
  ])("%s USD with threshold %s → %s", (value, threshold, expected) => {
    expect(isDust(value, threshold)).toBe(expected);
  });
});

describe("ETH reserve", () => {
  it("keeps $0.30 of ETH back", () => {
    // ETH at $3,000: $0.30 = 0.0001 ETH. 0.0005 ETH → 0.0004 convertible.
    expect(convertibleEth(5n * 10n ** 14n, 3000)).toBe(4n * 10n ** 14n);
  });
  it("converts nothing when the balance is below the reserve or the price is unknown", () => {
    expect(convertibleEth(5n * 10n ** 13n, 3000)).toBe(0n);
    expect(convertibleEth(E18, null)).toBe(0n);
  });
});

describe("helpers", () => {
  it("minAfterSlippage rounds down", () => {
    expect(minAfterSlippage(10_000n, 100)).toBe(9_900n);
    expect(minAfterSlippage(999n, 100)).toBe(989n);
  });
  it("toNumber", () => {
    expect(toNumber(1_500_000n, 6)).toBe(1.5);
    expect(toNumber(1n, 18)).toBeCloseTo(1e-18);
  });
  it("choosePath takes more CASHY, and USDC on a tie with more than 2 tokens", () => {
    expect(choosePath(10n, 9n, 3)).toBe("direct");
    expect(choosePath(9n, 10n, 1)).toBe("usdc");
    expect(choosePath(10n, 10n, 3)).toBe("usdc");
    expect(choosePath(10n, 10n, 2)).toBe("direct");
    expect(choosePath(null, 10n, 1)).toBe("usdc");
    expect(choosePath(null, null, 1)).toBe(null);
  });
  it("counts transactions and batched prompts", () => {
    const row = (address: string, isNative = false) => ({ address, isNative, chain: "base" }) as VaultRow;
    const rows = [row("0xaa"), row("0xbb", true), row("0x833589fcd6edb6e08f4c7c32d4f71b54bda02913")];
    expect(countTransactions(rows, "direct")).toEqual({ transactions: 5, batchedPrompts: 1 });
    expect(countTransactions(rows, "usdc")).toEqual({ transactions: 5, batchedPrompts: 2 });
  });
  it("firstRound picks about half the value", () => {
    const r = (v: number) => ({ valueUsd: v }) as VaultRow;
    expect(firstRound([r(1), r(1), r(1), r(1)]).length).toBe(2);
    expect(firstRound([r(1)]).length).toBe(1);
  });
});
