import { describe, expect, it } from "vitest";
import { isRejection, runErrorMessage, type Step } from "../../src/lib/execute";

const step = (status: Step["status"]): Step => ({ id: "x", kind: "swap", label: "x", status });

describe("a rejected signature", () => {
  it("is recognised from the wallet's code, viem's error name or the message, also when wrapped", () => {
    expect(isRejection({ code: 4001 })).toBe(true);
    expect(isRejection({ name: "UserRejectedRequestError" })).toBe(true);
    expect(isRejection(new Error("User rejected the request.\n\nDetails: ..."))).toBe(true);
    expect(isRejection({ message: "Transaction failed", cause: { code: 4001 } })).toBe(true);
    expect(isRejection(new Error("execution reverted"))).toBe(false);
  });

  it("gets one plain sentence that says what was sent", () => {
    expect(runErrorMessage({ code: 4001 }, [step("failed")])).toBe("You rejected the request in your wallet. Nothing was sent.");
    expect(runErrorMessage({ code: 4001 }, [step("done"), step("failed")])).toMatch(/Nothing more was sent; what already went through stays done/);
    expect(runErrorMessage(new Error("first line\nsecond line"), [])).toBe("first line");
  });
});
