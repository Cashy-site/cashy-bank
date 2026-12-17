# Based Bank: Dust → CASHY

Based Bank is Cashy's own interface in Based City. A visitor connects a wallet, sees their small "dust" balances on Base, and converts them into CASHY in a few signatures. CASHY lives on Feel.cash, paired with NVDAc. Based Bank only routes trades to it.

- **Live URL:** https://bank.cashy.world (cashy.world/based-city/based-bank redirects there, and so does the old cashy.world/base-city/based-bank)
- **Repo:** Cashy-site/cashy-bank, deployed to Cloudflare Pages like the other Cashy apps
- **Scope today:** v1, Base only. Arbitrum and Optimism (v2) and Odos/Robinhood (v3) are not built.

## Architecture

```
Browser (bank.cashy.world)                      Cloudflare Pages Functions (/api/*)          Upstreams
────────────────────────────                    ────────────────────────────────────          ─────────
React + wagmi/viem                               config   → flags from env vars
  Lobby  → /api/feel, /api/config                feel     → api.feel.cash (cached 30 s)
  Scan   → /api/balances, /api/security,         balances → Alchemy (balances, metadata, prices)
           /api/quote (token → USDC)             security → GoPlus + honeypot.is
  Preview→ /api/quote (→ CASHY, reference buy)   quote    → KyberSwap routes (out: CASHY or USDC only)
  Execute→ /api/build, then the user's wallet    build    → KyberSwap route/build
           signs approve / swap / buy
```

- **Non-custodial.** No server holds funds or keys, and v1 has no smart contracts. The functions only read data and build unsigned transactions; the user's wallet signs everything.
- **Keys stay server-side.** The Alchemy key exists only as a Cloudflare secret, read by `functions/api/balances.ts`. The browser never sees it, and a test checks `dist/` for it.
- **No addresses are kept.** The wallet address travels in POST bodies (never in URLs), is forwarded to Alchemy and KyberSwap only, and is never logged. Function logs contain the route, status code and latency only. The browser keeps the last run's step labels and tx hashes in `localStorage` so a closed tab can show what happened. It does not store the address.

### Code map

| Path | What it does |
|---|---|
| `src/config/tokens.ts` | CASHY, NVDAc, USDC, allowlist per chain, KyberSwap router allowlist, explorers |
| `src/config/rules.ts` | Thresholds, gas rule, ETH reserve, slippage choices, Payday minimum |
| `src/lib/security.ts` | The security filter (GoPlus fields, fail closed, allowlist) |
| `src/lib/sanitize.ts` | Token name/symbol sanitiser |
| `src/lib/math.ts` | Price impact, gas-vs-value, dust threshold, ETH reserve |
| `src/lib/scan.ts` | Balances → security → routes → one row per token |
| `src/lib/plan.ts` | Preview: each token → CASHY, impact, gas, signatures, split, USDC-only |
| `src/lib/execute.ts` | Approve (exact) → swap → buy, sequential or EIP-5792 batch |
| `src/lib/wallet.ts` | The wallet side, using wagmi actions |
| `functions/_lib/proxy.ts` | Upstream host allowlist, CORS, rate limit, logging, the `QUOTE_ONLY` reading |
| `functions/_lib/stats.ts` | In-memory counters for `/api/health` (route and status class only) |
| `functions/api/*.ts` | The endpoints: balances, security, quote, selltest, build, config, feel, health |
| `scripts/killswitch.mjs` | `npm run pause`: Production back to quote-only (see Kill switch) |
| `dev/harness.html` | Dev-only page: a mock wallet and canned data for clicking through every screen |

## APIs used

| Purpose | Upstream | Notes |
|---|---|---|
| Balances + metadata | Alchemy `eth_getBalance`, `alchemy_getTokenBalances`, `alchemy_getTokenMetadata` | One JSON-RPC batch per step, up to 100 tokens |
| Second price source | Alchemy Prices API `tokens/by-address` | Used only for the "suspicious pricing" check |
| Value, routes, build | KyberSwap Aggregator `routes` and `route/build` | `x-client-id: cashy-based-bank`; the router must be on the allowlist |
| Security | GoPlus `token_security/{chainId}` | An outage counts as "down", never as "no data" |
| Security (second opinion) | honeypot.is `v2/IsHoneypot` | Only ever adds a block. 4xx = no data, 5xx/timeout = down. Taxes come in percent |
| Known launches | `api.feel.cash/v1/launches/base/<token>` | 200 with a matching `contractAddress` = Feel.cash launch; 404 = not one. Its price is used when Alchemy has none |
| Sell test | Kyber `route/build` + Alchemy `eth_call` with a state override | `POST /api/selltest`. Nothing is sent: see below |
| CASHY stats | `api.feel.cash/v1/launches/base/<CASHY>` | Price, holders, liquidity, 24h volume, `market.marketFeeBps`, `fees.creatorEffectiveBps` |
| Gas | KyberSwap's `gasUsd` + `l1FeeUsd` per route; approvals estimated at 50k gas | |

Live API details worth knowing:
- The Feel trade fee is at `market.marketFeeBps`, not `fees.marketFeeBps`. The Payday share shown on the Done screen comes from `fees.creatorEffectiveBps` (214 = 2.14%).
- KyberSwap refuses requests without a `User-Agent`. The proxy sends `cashy-based-bank/1.0`.
- KyberSwap's `amountOutUsd` for CASHY uses its own CASHY price, which differs from Feel's. So the token's value uses the route's USDC output (or `amountInUsd`), and price impact is measured against a reference buy (below), not against `amountOutUsd`.

## Rules in the filter

Every token gets one of three tiers, with the reason in plain words on its row.

- 🟢 **Verified**, ticked by default: on the allowlist ("Known token ✓") or the partner list ("Partner token ✓"), a Feel.cash launch ("Feel.cash launch ✓"), or a clean GoPlus result ("GoPlus: no issues") plus a passing sell test.
- 🟡 **Unverified**, selectable but never ticked for the user: GoPlus and Honeypot.is both answered and neither knows the token, the sell test passed, tax is 10% or less, and there's no name or lookalike flag. The row says: "Unverified token: our sell test passed, but no security database knows it yet. Only convert tokens you recognise."
- 🔴 **Blocked**, never selectable, never approved:
  - GoPlus `is_honeypot` ("Honeypot: can't sell"), `cannot_sell_all` or `is_blacklisted`, or Honeypot.is says honeypot
  - sell or buy tax above 10% (GoPlus or Honeypot.is), or the sell test loses more than 10%
  - owner powers on a token that is not a Feel.cash launch or listed: `transfer_pausable`, `owner_change_balance`, `hidden_owner`, `selfdestruct`, `can_take_back_ownership`, `is_proxy`. Stricter than the minimum on purpose: these let an owner freeze or take balances later, which a one-off sell test can't see
  - a link, or "claim" / airdrop wording, in the name; a known symbol on another address ("Not the real USDC (lookalike)")
  - the sell test failed, or couldn't run for an unlisted token that isn't a Feel.cash launch
  - a security source was down for an unknown token ("Security check unavailable right now"): an outage is never read as "no data", so everything fails closed
  - no route, or the route pays under 50% of the Alchemy price ("Suspicious pricing")

Listed tokens skip the security sources and the sell test entirely (they still need a route).

**Sell test.** For each unlisted token with a route (the 20 largest by value per scan), `/api/selltest` builds the exact Kyber swap for the user's real amount (slippage 20%, so only a real failure reverts) and runs it with `eth_call`. A state override puts the `SellProbe` bytecode (`contracts/SellProbe.sol`, never deployed) at the user's own address, so the call approves the router for the exact amount and swaps as the user, then reports the USDC received. Nothing is signed or sent and no real allowance changes. The test fails if the call reverts, the approve fails, or it returns under 80% of the quote (`SELL_TEST_MIN_RATIO`). It checks the built router against the allowlist like a real swap.

**Value for small tokens:** when Alchemy has no price, the value comes from the Kyber quote, or from the Feel.cash price for Feel launches.

Other states:
- **Not worth it (⚠️):** gas above 25% of the value. Unticked, but the user may tick it (unless it is blocked).
- **Above the limit:** worth more than the dust threshold ($0.50 / $1.00 / $1.50). Hidden, with a count.

**Allowlist** (on their canonical Base addresses): USDC, USDT, WETH, DAI, cbBTC, NVDAc, CASHY. CASHY is the destination, so it never shows as dust. **Partner list** (`PARTNER_TOKENS` in `src/config/tokens.ts`, checked by hand, must also be listed on /security): IPOD `0xA6af0cEa8FBC93E1eCcC00f1FdD9a0BBa251FeE1`. The Arbitrum and Optimism allowlists are filled in for v2: check them again before enabling those chains.

**Sanitiser:** NFKC folds styled and full-width letters, then everything outside printable ASCII is dropped (lookalikes, zero-width characters, emoji). URLs, bare domains and the words claim / visit / airdrop / reward are removed, and the result is truncated (24 characters for names, 12 for symbols). Token names are always plain text, never links.

## Preview and execution

- **Under Sign:** "New service: start with small amounts." is always shown.
- **Price impact** = 1 − (CASHY out ÷ CASHY a $0.10 reference buy would give at the same rate). The Feel fee is in both quotes, so it cancels out and gets its own line. Above 2% shows a yellow warning. Above 5% blocks, and the user can pick "Receive USDC instead" (swap to USDC and stop) or "Split into smaller rounds" (the smallest tokens, up to about half the value).
- **Live check (7 Dec 2026, USDC → CASHY on KyberSwap, route USDC → NVDAc on Aerodrome → CASHY in the Feel/Doppler pool).** Feel.cash has no public quote endpoint, so the comparison is against Feel's spot price. The $0.10 reference buy lands 3.12% under spot (the 3% fee plus about 0.1% for the NVDAc hop), which shows the fee is inside every quote. "You receive" is the quote as it stands, and the fee line is display only, so the fee is never counted twice.

  | Buy | KyberSwap CASHY out | At Feel spot, no fee | vs spot | Price impact shown |
  |---|---|---|---|---|
  | $1 | 58,160 | 60,048 | −3.14% | 0.02% |
  | $20 | 1,159,225 | 1,200,951 | −3.47% | 0.36% |
  | $100 | 5,714,792 | 6,004,757 | −4.83% | 1.76% |
- **Path:** every token goes straight to CASHY in its own swap; KyberSwap routes inside that swap (e.g. DEGEN → WETH → NVDAc → CASHY). There is no USDC leg. Live check (11 Dec 2026, DEGEN / WETH / AERO, $0.15–0.33 each): direct gave the same CASHY as token → USDC → CASHY within ±0.13%, with less gas per token, because the Feel fee is charged once by the CASHY pool either way. The USDC leg only added a USDC approval and a separate buy (more gas, two more signatures). USDC held in the wallet is swapped to CASHY like any other token.
- **Slippage:** 0.5 / 1 / 2 / 3%, default 1%. The server refuses anything above 3%.
- **Approvals:** always the exact swap amount, to the router named in the build answer, and skipped when the allowance already covers it. The USDC approval for the final buy is exactly the USDC that arrived, read from the wallet balance before and after. Native ETH needs no approval.
- **Safety checks on every built transaction:** the router must be on the allowlist, `amountIn` must equal what we asked for, and the ETH value must be zero (or exactly the amount, for native ETH). Otherwise nothing is sent.
- **Fresh quotes:** nothing is ever built from a quote older than 15 s (`QUOTE_MAX_AGE_MS`). Opening Preview quotes every token again (to USDC and to CASHY), never reusing the scan's routes. The Preview screen refreshes every 15 s while the tab is visible ("Quote updates in Xs"). If a refresh pays less than the quote the user accepted minus their slippage, it shows "Price moved, review the new quote" with the old and new numbers, and Sign stays off until they click "Use the new quote". Pressing Sign quotes each swap again and builds it straight away (`freshBuild` in `src/lib/quotes.ts`). If KyberSwap refuses to build (route expired), the step shows "Quote expired, refreshing…", quotes once more and rebuilds once; a second refusal stops with nothing sent.
- **Three different errors:** "Quote expired, refreshing…" (retried once automatically), "No route for X right now" (KyberSwap answered 4008 / no route), "Price moved, review the new quote". A KyberSwap rate limit is never shown as "no route".
- **A rejected signature** (or a rejected network switch) shows "You rejected the request in your wallet. Nothing was sent." with "Back to the preview" (only when nothing went through) and "Scan again".
- **Batching:** if the wallet reports EIP-5792 atomic support (Coinbase Smart Wallet / Base Account and others), all approve + swap pairs go in one prompt. Otherwise steps run one by one.
- **Resumable:** every step is its own transaction. If the tab closes, nothing is lost. The lobby shows the last run's steps and tx links, and scanning again finds whatever is left, including USDC from finished swaps.
- **Refresh keeps your place.** Each screen has its own URL (`/scan`, `/vault`, `/preview`, `/execute`, `/done`; `public/_redirects` serves the app for them). The threshold and ticked tokens live in `sessionStorage` (this tab only, wrapped in try/catch, never a wallet address). After a refresh on `/vault` or `/preview` the app waits for the wallet to reconnect, scans again (read-only) and returns with the same ticks. On `/execute` it rebuilds progress from Base, never from memory: receipts for the tx hashes it kept, the allowance for approvals, the balance drop for swaps. It never resends anything; the user scans again to pick up the rest.
- **Browser back/forward** walks through the screens (each step forward pushes a history entry). Going back to `/execute` only ever shows the saved run read-only; it can't start a run. While a run waits on the wallet, Back keeps the progress screen. Switching account in the wallet clears the scan, picks and saved run and starts a fresh scan for the new address. After a run, "Scan again" scans straight away so converted tokens drop out.
- **404:** any path that isn't a screen, `/security` or a file gets `404.html` (status 404) with a link back to the lobby. The logo always goes to the lobby; the "Based City" link is the way to the city.
- **ETH:** converts the balance minus $0.30 kept back for gas.
- **Done:** shows the CASHY balance. At 100,000 or more: "You qualify for Payday (2.14% of every trade, paid in NVDAc)", with the share and asset read from the Feel API. Below that, it shows how many more CASHY are needed.

## Wallet warnings (what keeps wallets from flagging the page)

- Connecting asks for the address only: `eth_requestAccounts`. The injected connector runs with `shimDisconnect: false` (otherwise it opens a permissions request), and Base Account goes through a small wrapper (`baseAccountPlain` in `src/wagmi.ts`) instead of the stock `wallet_connect`.
- Nothing asks the wallet to switch network on page load or on connect. If the wallet is on another network the page shows a passive note; `src/lib/wallet.ts` asks for Base right before the first transaction, after the user pressed Sign.
- No `eth_sign`, `personal_sign`, typed data, Permit, Permit2 or `setApprovalForAll` anywhere. `test/guards/wallet-hygiene.test.ts` greps for them, checks the copy has no "claim", "airdrop", "reward" or "free" (the scam filter in `sanitize.ts` is the one exception: it has to name those words to strip them from token names), and checks that `/security` lists exactly the contracts in `src/config/tokens.ts`.
- `/security` (`security.html`, static, no wallet code) lists every contract called per chain, the services behind `/api`, the repo link and how to report a problem. `/.well-known/security.txt` points to @cashybase on X and cashy.world.
- Titles and Open Graph tags say "Based Bank by Cashy".

## Links from Based City

- **City:** https://cashy.world/based-city/. The old `/base-city/...` links redirect there (301).
- **Short link:** https://cashy.world/based-city/based-bank (302 here), and the old https://cashy.world/base-city/based-bank still lands here.
- **On the city side** (cashy-site `public/based-city/`): clicking the bank building opens https://bank.cashy.world in a new tab. Its board reads NOW OPEN · PREVIEW, and the City Guide lists "Based Bank · Now open · Preview · Turn forgotten dust on Base into $CASHY." If this bank closes or leaves preview, change those there too. See cashy-site `docs/based-city.md`.
- **This app's "Based City" links** (header subtitle, header nav, footer, closed screen, `/security`) all point to https://cashy.world/based-city/.
- ⚠️ **The old Base City sync must stay off.** The private repo `nikitaskalinin-maker/cashy-base-city` still has an active "Sync Base City to the site" workflow. It pushes into cashy-site's `public/base-city/` (its target `ivantornado/cashy-site` now redirects to `Cashy-site/cashy-site`). It is harmless only because its `CASHY_SITE_TOKEN` secret isn't set. Don't add that secret; disable the workflow or archive that repo.

## Look and feel

The reference boards are `docs/design/lobby-day@2x.png` and `docs/design/lobby-night@2x.png`.

- **Fonts:** Inter Tight for text, JetBrains Mono for numbers. Both are self-hosted from the `@fontsource-variable` packages (the CSP allows fonts from our own origin only).
- **Day/night:** follows the system setting until the ☀/☾ toggle is used. The choice is saved in localStorage under `based-bank:theme` (wrapped in try/catch). `public/theme-boot.js` applies it before first paint; it's an external file because the CSP forbids inline scripts. Colour tokens are at the top of `src/styles/app.css`.
- **Stage:** `src/components/CashyStage.tsx` draws Cashy (the "point" pose from the Cashy character SVG, wand removed) holding a broom. The sway, broom swing, dust and bills are CSS animations and stop under `prefers-reduced-motion`. The floating card is labelled "EXAMPLE" ("6 dust tokens → 1 swap → $CASHY") so it never reads as live data.
- **Preview pill:** "Preview mode: quotes only, no transaction is sent" shows only while `QUOTE_ONLY` is true.

## Config flags

Plain variables live in `wrangler.toml`, which Cloudflare treats as the source of truth on deploy (the dashboard shows them read-only): `[env.preview.vars]` for Preview, `[env.production.vars]` for Production, and top-level `[vars]` for local `wrangler pages dev`. Blocks don't inherit from each other, so each lists every variable. Secrets are set with `wrangler pages secret put NAME --project-name cashy-bank` (add `--env preview` for Preview). Locally, use `.dev.vars` (copy `.dev.vars.example`).

Current values: both have `BASED_BANK_LIVE=true`. Both have `QUOTE_ONLY=false`: real swaps. Production went live in December 2026; `npm run pause` puts it back to quote-only.

| Name | Default | Meaning |
|---|---|---|
| `ALCHEMY_API_KEY` | – | **Secret.** Needed for balances |
| `WALLETCONNECT_PROJECT_ID` | – | Shows the WalletConnect option when set |
| `KYBER_CLIENT_ID` | `cashy-based-bank` | Sent as `x-client-id` |
| `LIFI_INTEGRATOR` | `cashy` | v2 |
| `GOPLUS_APP_KEY` | – | **Secret.** GoPlus app key. Without it GoPlus checks only the first token per batch and rate-limits Cloudflare (code 4029), so unknown tokens stay red |
| `GOPLUS_APP_SECRET` | – | **Secret.** Pairs with the key. The proxy signs in (`sha1(key + time + secret)`), caches the access token per isolate for at most 30 minutes, and never logs either |
| `INTEGRATOR_FEE_BPS` / `FEE_RECEIVER` | `0` / – | Off. When both are set, KyberSwap charges it on the input and the preview shows "Based Bank fee" as its own line |
| `MAX_PRICE_IMPACT_BPS` | `500` | Block above this |
| `WARN_PRICE_IMPACT_BPS` | `200` | Warn above this |
| `DEFAULT_SLIPPAGE_BPS` | `100` | Capped at 300 |
| `ENABLE_ARBITRUM` / `ENABLE_OPTIMISM` | `false` | v2. The proxy refuses those chains while false. Ethereum mainnet is never accepted |
| `ENABLE_ROBINHOOD` | `false` | v3 |
| `BASED_BANK_LIVE` | `false` if unset | `false` = the page shows "not open yet" and does nothing else |
| `QUOTE_ONLY` | `true` | Dry run: the full flow and preview work, the Sign button becomes "Quote only, no transaction sent", and `/api/build` refuses every request (`paused`). Only exactly `false` (any case, spaces ignored) turns it off: `1`, `yes`, a typo or a missing value all keep it on |

If `/api/config` cannot be reached, the page falls back to closed and quote-only.

## Kill switch: Production back to quote-only within 2 minutes

Use it for anything you're unsure about: a bad swap report, a KyberSwap or GoPlus incident, numbers that look wrong. Pausing is always safe. Based Bank holds nothing, users keep their tokens, and quotes keep working; only signing stops.

**From your Mac (tested, about a minute):**

```bash
cd ~/dev/cashy-bank && git checkout main && git pull
```

```bash
npm run pause
```

`scripts/killswitch.mjs` refuses to run unless you're on a clean `main` that matches `origin/main` (so it redeploys exactly what is live). It sets `QUOTE_ONLY = "true"` in `[env.production.vars]`, builds, deploys with your own `wrangler` login (no GitHub, no CI), and waits until `https://bank.cashy.world/api/config` and `/api/health` both say quote-only. It prints how long it took.

What users see:
- New page loads: the Preview pill and a disabled "Quote only, no transaction sent" button.
- Tabs that were already open: `/api/build` refuses every request with `paused`, so pressing Sign shows "Based Bank is paused right now. Nothing was sent." A run that is mid-way stops at its next step ("Nothing more was sent; what already went through stays done."). A transaction the user already signed in their wallet is on Base and can't be recalled by anyone.

**Then make it stick:** commit the `wrangler.toml` change on a branch, open a PR and merge it. Until it is on `main`, the next merge to `main` deploys `QUOTE_ONLY = "false"` again.

**Without your Mac:** Cloudflare dashboard → Workers & Pages → `cashy-bank` → Deployments → the last Production deployment from before go-live (as of 11 Dec 2026: `10533dc2`, from commit `510dba4`, quote-only) → ⋯ → Rollback. That also rolls back any code merged since. This is untested: check `https://bank.cashy.world/api/health` shows `"mode":"quote-only"` afterwards, and make it stick with the same PR.

**Going live again** is a normal PR that sets `QUOTE_ONLY = "false"` (checks, merge, deploy). The script refuses to resume Production.

**Drill on Preview** (the same script against `preview.cashy-bank.pages.dev`; it leaves `wrangler.toml` as it found it):

```bash
npm run pause -- --preview
```

```bash
npm run resume -- --preview
```

Drill, 11 Dec 2026: pause took 20 s from start to the site reporting quote-only, resume 22 s. While paused, `/api/build` answered `403 paused`, new page loads showed the Preview pill, and `wrangler.toml` came back unchanged after resume. Run from a branch other than `main`, `npm run pause` refuses to touch Production.

## Health: `/api/health`

`GET https://bank.cashy.world/api/health` answers with:
- `mode`: `"quote-only"` or `"live"`;
- `chains`: which chains are open;
- `keys`: whether the Alchemy and GoPlus keys are configured (`true`/`false`, never the values);
- `counters`: per endpoint, how many answers were `ok`, `clientError` (4xx), `serverError` (5xx) and `tooMany` (our 429), with the average ms; plus `kyberRateLimited` (429s from KyberSwap, before retries), `buildsServed` (swaps built for a wallet to sign; not proof they were signed) and `buildsRefusedPaused` (Sign pressed while paused).

Counters are kept in memory in one Worker isolate: a sample since `since`, not an all-time total. Cloudflare runs several isolates and recycles them, so two reloads can show different numbers. Use the Pages Functions metrics in the Cloudflare dashboard for totals. The endpoint is `no-store` and rate-limited like the rest. It never shows addresses, IPs, amounts or bodies.

## Turning the page off

Set `BASED_BANK_LIVE = "false"` in `[env.production.vars]` of `wrangler.toml`, merge, and let the deploy run (or deploy by hand with `wrangler pages deploy --branch main`). Dashboard edits don't stick: the next deploy overwrites them from `wrangler.toml`. The page then shows "The Based Bank is not open yet". To stop transactions but keep quotes, use the kill switch above instead. Based City (cashy-site) links here separately: the bank building opens bank.cashy.world and shows a NOW OPEN · PREVIEW board, set in `public/based-city/` there. Change that too if the bank closes.

## Rate limit and CORS

- 60 requests per minute per IP (the Preview screen refreshes every 15 s), counted in memory per Worker isolate. That is a best-effort limit, so also add a Cloudflare WAF rate-limiting rule on `bank.cashy.world/api/*` (60 per minute per IP) for a hard limit. IPs are never logged.
- Browsers may call `/api/*` only from the page's own origin, `https://cashy.world` or `https://bank.cashy.world`. Any other `Origin` gets a 403.
- `quote` and `build` accept only CASHY or the chain's USDC as `tokenOut`, so the proxy cannot be used as a general swap API.

## Known failure modes

| Situation | What happens |
|---|---|
| **Tiny CASHY pool** | Price impact is checked in the preview and again before the final buy. Above 5% the buy is blocked, and the user can take USDC or split into rounds |
| **KyberSwap rate limit (429)** | Kyber limits by IP, and Cloudflare's egress IPs are shared: measured 11 Dec 2026, a bucket of roughly 15-20 calls that refills within seconds. The proxy retries a 429 twice (0.9 s, 1.8 s), the page retries "busy" quotes once more, and sell tests that couldn't run get one more try. What's still busy shows "Couldn't get a quote right now", never "no route". A registered KyberSwap client ID with a higher limit would remove most of this |
| **KyberSwap route gone** | Scan shows "No route". Preview names the token ("No route for X right now"). Mid-run, the step fails, nothing more is sent, and the user keeps what they have (tokens or USDC) |
| **Route changed between quote and build** | `build` returns "The route changed. Refresh the quote and try again." |
| **No GoPlus key** | GoPlus answers only the first token per batch and rate-limits Cloudflare. Every token it didn't check counts as "down", so unknown tokens are red |
| **GoPlus or Honeypot.is down** | Every unknown token is blocked ("Security check unavailable right now"). Allowlisted, partner and Feel.cash-launch tokens still work (a Feel launch is still blocked if its sell test fails) |
| **Alchemy eth_call down (sell test)** | Unlisted tokens that aren't Feel.cash launches are blocked as "Couldn't run the sell test" |
| **Honeypot.is "pair not found" (4xx)** | Counts as "no data", not an outage |
| **Feel.cash API down** | Feel launches are treated like any unknown token for that scan (IPOD stays green through the partner list) |
| **Alchemy down / no key** | Scan fails with a message. Nothing else is affected |
| **Feel API down** | The lobby widget shows "offline". The preview fee line says "3% (couldn't refresh)" |
| **Wallet without EIP-5792** | Steps run one by one. Same result, more prompts |
| **User closes the tab mid-run** | Finished steps stay done on-chain. The lobby shows them, and a new scan picks up the rest |
| **Bridge delay** | v2 only (LI.FI). Not in v1 |
| **Wrong network** | A "Switch to Base" panel. Nothing runs until the wallet is on Base |

## Tests

```bash
npm run lint          # eslint + both typechecks
npm test              # unit, integration (mocked APIs), approval guard
npm run build
npm run test:secrets  # dist/ holds no Alchemy key name, key-bearing URL or known secret value
```

- Unit: the security filter (each flag, fail closed, allowlist), the sanitiser, price impact, gas-vs-value, the threshold, the ETH reserve, path choice.
- Integration: a Base scan with 3 good tokens, 1 honeypot and 1 no-route token. The test runs it through preview and execution, sequential and batched, and checks exact approvals, blocked impact, USDC-only, quote-only and an unknown router.
- Guard: grep for `maxUint256`, `2n ** 256n`, `0xff…ff` and similar in `src/` and `functions/`.

Manual (Nikita): run with `QUOTE_ONLY=true` on the preview URL, then one real $1 conversion on Base.

## Local development

```bash
npm ci
npm run dev                 # page only, http://localhost:5180 (the /api calls need dev:full)
npm run dev:full            # build + wrangler pages dev on :8788 with .dev.vars
open http://localhost:5180/dev/harness.html   # every screen with a mock wallet
```

Keep the repo outside iCloud Drive (e.g. `~/dev/cashy-bank`): iCloud can stall reads inside `node_modules` and offload files from `.git`.
