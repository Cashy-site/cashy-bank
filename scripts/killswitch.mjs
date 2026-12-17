#!/usr/bin/env node
// Kill switch: put Based Bank back into quote-only mode (no transactions) in about a minute.
//
//   npm run pause                 Production (bank.cashy.world), from an up-to-date main checkout
//   npm run pause -- --preview    Preview (preview.cashy-bank.pages.dev), for drills
//   npm run resume -- --preview   Preview back to live. Production goes live again only by PR.
//
// It sets QUOTE_ONLY = "true" in wrangler.toml for that environment, builds, deploys straight to
// Cloudflare Pages with your local wrangler login, then waits until /api/config and /api/health
// say quote-only. Afterwards: commit the wrangler.toml change to main (PR), or the next merge
// to main turns Production live again. See docs/based-bank.md, "Kill switch".
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const ACCOUNT_ID = "493f6dc047d64ba3860ab10cedfb89bc";
const args = process.argv.slice(2);
const action = args.find((a) => a === "pause" || a === "resume");
const preview = args.includes("--preview");
const target = preview ? "preview" : "production";
const site = preview ? "https://preview.cashy-bank.pages.dev" : "https://bank.cashy.world";
const branch = preview ? "preview" : "main";
const want = action === "pause" ? "true" : "false";

const die = (msg) => {
  console.error(`\n✋ ${msg}\n`);
  process.exit(1);
};
const sh = (cmd, opts = {}) => execSync(cmd, { stdio: "inherit", ...opts });
const out = (cmd) => execSync(cmd, { encoding: "utf8" }).trim();

if (!action) die("Say pause or resume, e.g. npm run pause");
if (action === "resume" && !preview) die("Production goes live again only through a PR that sets QUOTE_ONLY = \"false\" (CI, review, merge).");

if (!preview) {
  // Deploy exactly what is live on main, only with the flag changed.
  out("git fetch -q origin main");
  if (out("git rev-parse --abbrev-ref HEAD") !== "main") die("Check out main first: git checkout main && git pull");
  if (out("git rev-parse HEAD") !== out("git rev-parse origin/main")) die("Your main differs from origin/main. Run git pull (and set aside local commits) first.");
  const dirty = out("git status --porcelain").split("\n").filter((l) => l && !l.endsWith("wrangler.toml"));
  if (dirty.length) die(`Uncommitted changes besides wrangler.toml:\n${dirty.join("\n")}`);
}

// 1. Flip the flag in [env.<target>.vars] only.
const toml = readFileSync("wrangler.toml", "utf8");
const header = `[env.${target}.vars]`;
// The section header on a line of its own (the file's comments mention the same names).
const headerAt = new RegExp(`^\\[env\\.${target}\\.vars\\][ \\t]*$`, "m").exec(toml);
if (!headerAt) die(`${header} not found in wrangler.toml`);
const start = headerAt.index;
const nextBlock = toml.indexOf("\n[", start + header.length);
const end = nextBlock < 0 ? toml.length : nextBlock;
const block = toml.slice(start, end);
if (!/^QUOTE_ONLY = "[^"]*"$/m.test(block)) die(`QUOTE_ONLY not found in ${header}`);
writeFileSync("wrangler.toml", toml.slice(0, start) + block.replace(/^QUOTE_ONLY = "[^"]*"$/m, `QUOTE_ONLY = "${want}"`) + toml.slice(end));
console.log(`\n1/3 wrangler.toml: ${header} QUOTE_ONLY = "${want}"`);

// 2. Build and deploy.
const t0 = Date.now();
console.log("2/3 Building and deploying…");
sh("npm run build --silent");
sh(
  `npx wrangler pages deploy --project-name cashy-bank --branch ${branch} --commit-dirty=true --commit-message "kill switch: ${action} ${target}"`,
  { env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID } },
);

// 3. Wait until the site itself says so.
console.log(`3/3 Waiting for ${site} to report ${action === "pause" ? "quote-only" : "live"}…`);
const deadline = Date.now() + 180_000;
for (;;) {
  try {
    const bust = `t=${Date.now()}`;
    const cfg = await (await fetch(`${site}/api/config?${bust}`, { cache: "no-store" })).json();
    const health = await (await fetch(`${site}/api/health?${bust}`, { cache: "no-store" })).json();
    if (String(cfg.quoteOnly) === want && health.mode === (want === "true" ? "quote-only" : "live")) break;
  } catch {
    // not up yet
  }
  if (Date.now() > deadline) die(`${site} still doesn't report the new mode after 3 minutes. Check the Cloudflare dashboard.`);
  await new Promise((r) => setTimeout(r, 3000));
}
const secs = Math.round((Date.now() - t0) / 1000);
console.log(`\n✅ ${target} is ${action === "pause" ? "QUOTE-ONLY (paused)" : "LIVE"} after ${secs} s. /api/build ${action === "pause" ? "now refuses every swap" : "builds again"}.`);
if (!preview) {
  console.log("\nNext: commit wrangler.toml and merge it to main (PR), or the next merge turns Production live again.");
}
