// Guard: no unlimited approvals anywhere in the app or the proxy.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src", "functions"];
const FORBIDDEN = [
  /maxUint256/i,
  /MaxUint256/,
  /2n\s*\*\*\s*256n/,
  /2\s*\*\*\s*256/,
  /uint256\)\.max/,
  /0x[fF]{64}/,
  /MAX_UINT/i,
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|js)$/.test(p) ? [p] : [];
  });
}

describe("approval guard", () => {
  it("finds no unlimited-approval constant in src/ or functions/", () => {
    const hits: string[] = [];
    for (const f of ROOTS.flatMap(files)) {
      const text = readFileSync(f, "utf8");
      for (const re of FORBIDDEN) if (re.test(text)) hits.push(`${f}: ${re}`);
    }
    expect(hits).toEqual([]);
  });

  it("only builds approvals through exactApproval", () => {
    const users = ROOTS.flatMap(files).filter((f) => /functionName:\s*"approve"/.test(readFileSync(f, "utf8")));
    expect(users).toEqual([join("src", "lib", "execute.ts")]);
  });
});
