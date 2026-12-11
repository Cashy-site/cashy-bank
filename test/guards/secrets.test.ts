// Guard: the built page (dist/) holds no Alchemy key or other server-side secret.
// Runs after `npm run build` (CI: `npm run test:secrets`). Skipped in plain `npm test` when there is no dist/.
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const DIST = "dist";
const required = process.env.REQUIRE_DIST === "1";
const hasDist = existsSync(DIST);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

/** Secret values known locally (.dev.vars) or in CI env, so the test can look for the values themselves. */
function knownSecrets(): string[] {
  const names = ["ALCHEMY_API_KEY", "GOPLUS_APP_KEY", "GOPLUS_APP_SECRET"];
  const vals = names.map((n) => process.env[n]).filter((v): v is string => !!v && v.length >= 8);
  if (existsSync(".dev.vars")) {
    for (const line of readFileSync(".dev.vars", "utf8").split("\n")) {
      const m = line.match(/^(ALCHEMY_API_KEY|GOPLUS_APP_KEY|GOPLUS_APP_SECRET)=(.+)$/);
      if (m && m[2].trim().length >= 8) vals.push(m[2].trim());
    }
  }
  return vals;
}

describe.skipIf(!hasDist && !required)("secret guard (build output)", () => {
  it("dist/ exists", () => {
    expect(hasDist).toBe(true);
  });

  it("contains no ALCHEMY key name, key-bearing Alchemy URL or known secret value", () => {
    const secrets = knownSecrets();
    const hits: string[] = [];
    for (const f of files(DIST)) {
      const text = readFileSync(f, "latin1");
      if (/ALCHEMY_API_KEY|ALCHEMY_KEY/.test(text)) hits.push(`${f}: ALCHEMY key name`);
      if (/g\.alchemy\.com\/(v2|prices\/v1)\/[A-Za-z0-9_-]{16,}/.test(text)) hits.push(`${f}: Alchemy URL with a key`);
      for (const s of secrets) if (text.includes(s)) hits.push(`${f}: secret value`);
    }
    expect(hits).toEqual([]);
  });
});
