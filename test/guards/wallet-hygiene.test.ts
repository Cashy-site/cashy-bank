// Guard: the app never asks for a message/typed-data signature, a Permit or an operator approval,
// never switches chain outside the Sign path, and its copy has no bait words wallets flag.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CASHY, KYBER_ROUTERS, USDC, ALLOWLIST, PARTNER_TOKENS } from "../../src/config/tokens";

function files(dir: string, ext = /\.(ts|tsx|js)$/): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p, ext) : ext.test(p) ? [p] : [];
  });
}
const CODE = ["src", "functions"].flatMap((d) => files(d));
const read = (f: string) => readFileSync(f, "utf8");

describe("wallet hygiene", () => {
  it("never requests eth_sign, personal_sign, typed data, Permit/Permit2 or setApprovalForAll", () => {
    const FORBIDDEN = [
      /eth_sign\b/,
      /personal_sign/,
      /eth_signTypedData/,
      /signTypedData/,
      /signMessage/,
      /\bpermit2?\b/i,
      /setApprovalForAll/,
      /wallet_requestPermissions/,
    ];
    const hits = CODE.flatMap((f) => FORBIDDEN.filter((re) => re.test(read(f))).map((re) => `${f}: ${re}`));
    expect(hits).toEqual([]);
  });

  it("connects without a chainId (so connecting never switches network)", () => {
    const hits = CODE.filter((f) => /connect\(\s*\{[^}]*chainId/.test(read(f)));
    expect(hits).toEqual([]);
  });

  it("asks for a chain switch only inside the wallet port, right before sending", () => {
    const users = CODE.filter((f) => /\bswitchChain\b|useSwitchChain|wallet_switchEthereumChain/.test(read(f)));
    expect(users).toEqual([join("src", "lib", "wallet.ts")]);
    const w = read(join("src", "lib", "wallet.ts"));
    expect(w).toMatch(/async send\(call: Call\) \{\s*await ensureBase\(\);/);
    expect(w).toMatch(/async sendBatch\(calls: Call\[\]\) \{\s*await ensureBase\(\);/);
  });

  it("keeps the injected connector off wallet_requestPermissions and Base Account on eth_requestAccounts", () => {
    const w = read(join("src", "wagmi.ts"));
    expect(w).toMatch(/injected\(\{ shimDisconnect: false \}\)/);
    expect(w).toMatch(/method: "eth_requestAccounts"/);
    expect(w).not.toMatch(/\bbaseAccount\(\{/);
  });
});

describe("site copy", () => {
  // The scam filter (sanitize.ts) has to name these words to strip them from token names; it is not copy.
  const COPY = [
    ...files("src", /\.tsx$/),
    ...files("src", /\.ts$/).filter((f) => !f.endsWith("sanitize.ts")),
    "index.html",
    "security.html",
    "404.html",
    ...files("public", /\.(txt|html|js|json)$/),
  ];
  it('has no "claim", "airdrop", "reward" or "free"', () => {
    const hits = COPY.flatMap((f) => (read(f).match(/\b(claims?|airdrops?|rewards?|free)\b/gi) ?? []).map((w) => `${f}: ${w}`));
    expect(hits).toEqual([]);
  });

  it('page titles and Open Graph say "Based Bank by Cashy"', () => {
    for (const f of ["index.html", "security.html"]) {
      const h = read(f);
      expect(h).toMatch(/<title>[^<]*Based Bank by Cashy[^<]*<\/title>/);
      expect(h).toMatch(/property="og:title" content="[^"]*Based Bank by Cashy/);
      expect(h).toMatch(/property="og:site_name" content="Based Bank by Cashy"/);
    }
  });
});

describe("404 page", () => {
  it("has no wallet code and links back to the lobby", () => {
    const h = read("404.html");
    expect(h).toContain('src="/src/security.ts"');
    expect(h).not.toMatch(/main\.tsx|wagmi|ethereum/i);
    expect(h).toContain('href="/"');
    expect(h).toMatch(/<title>[^<]*Based Bank by Cashy[^<]*<\/title>/);
  });
});

describe("/security page", () => {
  const page = read("security.html").toLowerCase();
  it("lists the router and every token contract the app can call on Base", () => {
    for (const a of [...KYBER_ROUTERS, CASHY, USDC.base, ...Object.keys(ALLOWLIST.base), ...Object.keys(PARTNER_TOKENS.base)]) expect(page).toContain(a.toLowerCase());
  });
  it("lists no address the app doesn't know", () => {
    const known = new Set([...KYBER_ROUTERS, CASHY, USDC.base, ...Object.keys(ALLOWLIST.base), ...Object.keys(PARTNER_TOKENS.base)].map((a) => a.toLowerCase()));
    const listed = new Set(page.match(/0x[0-9a-f]{40}/g) ?? []);
    expect([...listed].filter((a) => !known.has(a))).toEqual([]);
  });
  it("links the source repo and security.txt exists", () => {
    expect(page).toContain("https://github.com/cashy-site/cashy-bank");
    const txt = read(join("public", ".well-known", "security.txt"));
    expect(txt).toMatch(/^Contact: https:\/\/x\.com\/cashybase$/m);
    expect(txt).toMatch(/^Expires: \d{4}-/m);
  });
});
