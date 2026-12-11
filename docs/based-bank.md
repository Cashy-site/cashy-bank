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
| `src/lib/plan.ts` | Preview: direct vs USDC path, impact, gas, signatures, split, USDC-only |
| `src/lib/execute.ts` | Approve (exact) → swap → buy, sequential or EIP-5792 batch |
| `src/lib/wallet.ts` | The wallet side, using wagmi actions |
| `functions/_lib/proxy.ts` | Upstream host allowlist, CORS, rate limit, logging |
| `functions/api/*.ts` | The six endpoints |
| `dev/harness.html` | Dev-only page: a mock wallet and canned data for clicking through every screen |

## APIs used

| Purpose | Upstream | Notes |
|---|---|---|
| Balances + metadata | Alchemy `eth_getBalance`, `alchemy_getTokenBalances`, `alchemy_getTokenMetadata` | One JSON-RPC batch per step, up to 100 tokens |
| Second price source | Alchemy Prices API `tokens/by-address` | Used only for the "suspicious pricing" check |
| Value, routes, build | KyberSwap Aggregator `routes` and `route/build` | `x-client-id: cashy-based-bank`; the router must be on the allowlist |
| Security | GoPlus `token_security/{chainId}` | Primary. Missing answer = blocked |
| Security (second opinion) | honeypot.is `v2/IsHoneypot` | Only ever adds a block; its errors are ignored |
| CASHY stats | `api.feel.cash/v1/launches/base/<CASHY>` | Price, holders, liquidity, 24h volume, `market.marketFeeBps`, `fees.creatorEffectiveBps` |
| Gas | KyberSwap's `gasUsd` + `l1FeeUsd` per route; approvals estimated at 50k gas | |

Live API details worth knowing:
- The Feel trade fee is at `market.marketFeeBps`, not `fees.marketFeeBps`. The Payday share shown on the Done screen comes from `fees.creatorEffectiveBps` (214 = 2.14%).
- KyberSwap refuses requests without a `User-Agent`. The proxy sends `cashy-based-bank/1.0`.
- KyberSwap's `amountOutUsd` for CASHY uses its own CASHY price, which differs from Feel's. So the token's value uses the route's USDC output (or `amountInUsd`), and price impact is measured against a reference buy (below), not against `amountOutUsd`.

## Rules in the filter

A token is **blocked** (red, never selectable, never quoted, never approved) if any of these is true:

- GoPlus: `is_honeypot`, `cannot_sell_all`, `is_blacklisted`, `transfer_pausable`, `owner_change_balance`, `hidden_owner`, `selfdestruct` or `can_take_back_ownership` is 1
- GoPlus: `sell_tax` or `buy_tax` above 10%
- GoPlus: `is_proxy` = 1 (allowlisted tokens never reach this check)
- GoPlus gave no answer for the token, or the call failed → "couldn't verify" (fails closed)
- GoPlus left out `is_honeypot` (it could not simulate a sell) → "couldn't verify it can be sold"
- honeypot.is says it is a honeypot
- The token's name or symbol contains a link (the scam airdrop pattern)
- A token not on the allowlist uses a known symbol (USDC, WETH, CASHY…) → "not the real X (lookalike)"
- The route pays under 50% of the Alchemy price → "suspicious pricing"

Other states:
- **No route:** KyberSwap has no route, or the token is worth nothing on it. Greyed out.
- **Not worth it (⚠️):** gas above 25% of the value. Unticked, but the user may tick it.
- **Above the limit:** worth more than the dust threshold ($0.50 / $1.00 / $1.50). Hidden, with a count.
- **Safe (✅):** ticked by default.

**Allowlist** (always pass security, on their canonical Base addresses): USDC, USDT, WETH, DAI, cbBTC, NVDAc, CASHY. CASHY is the destination, so it never shows as dust. The Arbitrum and Optimism allowlists are filled in for v2: check them again before enabling those chains.

**Sanitiser:** NFKC folds styled and full-width letters, then everything outside printable ASCII is dropped (lookalikes, zero-width characters, emoji). URLs, bare domains and the words claim / visit / airdrop / reward are removed, and the result is truncated (24 characters for names, 12 for symbols). Token names are always plain text, never links.

## Preview and execution

- **Price impact** = 1 − (CASHY out ÷ CASHY a $0.10 reference buy would give at the same rate). The Feel fee is in both quotes, so it cancels out and gets its own line. Above 2% shows a yellow warning. Above 5% blocks, and the user can pick "Receive USDC instead" (swap to USDC and stop) or "Split into smaller rounds" (the smallest tokens, up to about half the value).
- **Live check (7 Dec 2026, USDC → CASHY on KyberSwap, route USDC → NVDAc on Aerodrome → CASHY in the Feel/Doppler pool).** Feel.cash has no public quote endpoint, so the comparison is against Feel's spot price. The $0.10 reference buy lands 3.12% under spot (the 3% fee plus about 0.1% for the NVDAc hop), which shows the fee is inside every quote. "You receive" is the quote as it stands, and the fee line is display only, so the fee is never counted twice.

  | Buy | KyberSwap CASHY out | At Feel spot, no fee | vs spot | Price impact shown |
  |---|---|---|---|---|
  | $1 | 58,160 | 60,048 | −3.14% | 0.02% |
  | $20 | 1,159,225 | 1,200,951 | −3.47% | 0.36% |
  | $100 | 5,714,792 | 6,004,757 | −4.83% | 1.76% |
- **Path:** each token → CASHY directly, or each token → USDC and then **one** USDC → CASHY buy. The preview quotes both and takes the one with more CASHY. On a tie, more than 2 tokens go through USDC.
- **Slippage:** 0.5 / 1 / 2 / 3%, default 1%. The server refuses anything above 3%. On the USDC path the minimum applies slippage to both hops.
- **Approvals:** always the exact swap amount, to the router named in the build answer, and skipped when the allowance already covers it. The USDC approval for the final buy is exactly the USDC that arrived, read from the wallet balance before and after. Native ETH needs no approval.
- **Safety checks on every built transaction:** the router must be on the allowlist, `amountIn` must equal what we asked for, and the ETH value must be zero (or exactly the amount, for native ETH). Otherwise nothing is sent.
- **Fresh quotes:** each swap is quoted again and built just before signing. On the USDC path, impact is checked again with the USDC that actually arrived. If it is now above 5%, the buy stops and the user keeps the USDC.
- **Batching:** if the wallet reports EIP-5792 atomic support (Coinbase Smart Wallet / Base Account and others), the approve + swap pairs go in one prompt. The USDC path takes two prompts, because the buy amount is only known after the first batch. Otherwise steps run one by one.
- **Resumable:** every step is its own transaction. If the tab closes, nothing is lost. The lobby shows the last run's steps and tx links, and scanning again finds whatever is left, including USDC from finished swaps.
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

Current values: both Preview and Production have `BASED_BANK_LIVE=true` and `QUOTE_ONLY=true`. For the first real $1 run, set `QUOTE_ONLY = "false"` in `[env.preview.vars]` only and redeploy the preview.

| Name | Default | Meaning |
|---|---|---|
| `ALCHEMY_API_KEY` | – | **Secret.** Needed for balances |
| `WALLETCONNECT_PROJECT_ID` | – | Shows the WalletConnect option when set |
| `KYBER_CLIENT_ID` | `cashy-based-bank` | Sent as `x-client-id` |
| `LIFI_INTEGRATOR` | `cashy` | v2 |
| `GOPLUS_APP_KEY` | – | Unused in v1 (public tier). Authenticated GoPlus also needs an app secret: add both if rate limits bite |
| `INTEGRATOR_FEE_BPS` / `FEE_RECEIVER` | `0` / – | Off. When both are set, KyberSwap charges it on the input and the preview shows "Based Bank fee" as its own line |
| `MAX_PRICE_IMPACT_BPS` | `500` | Block above this |
| `WARN_PRICE_IMPACT_BPS` | `200` | Warn above this |
| `DEFAULT_SLIPPAGE_BPS` | `100` | Capped at 300 |
| `ENABLE_ARBITRUM` / `ENABLE_OPTIMISM` | `false` | v2. The proxy refuses those chains while false. Ethereum mainnet is never accepted |
| `ENABLE_ROBINHOOD` | `false` | v3 |
| `BASED_BANK_LIVE` | `false` if unset | `false` = the page shows "not open yet" and does nothing else |
| `QUOTE_ONLY` | `true` | Dry run: the full flow and preview work, and the Sign button becomes "Quote only, no transaction sent". Only an explicit `false` turns it off |

If `/api/config` cannot be reached, the page falls back to closed and quote-only.

## Turning the page off

Set `BASED_BANK_LIVE = "false"` in `[env.production.vars]` of `wrangler.toml`, merge, and let the deploy run (or deploy by hand with `wrangler pages deploy --branch main`). Dashboard edits don't stick: the next deploy overwrites them from `wrangler.toml`. The page then shows "The Based Bank is not open yet". To stop transactions but keep quotes, set `QUOTE_ONLY = "true"` there instead. Based City (cashy-site) links here separately: the bank building opens bank.cashy.world and shows a NOW OPEN · PREVIEW board, set in `public/based-city/` there. Change that too if the bank closes.

## Rate limit and CORS

- 30 requests per minute per IP, counted in memory per Worker isolate. That is a best-effort limit, so also add a Cloudflare WAF rate-limiting rule on `bank.cashy.world/api/*` (30 per minute per IP) for a hard limit. IPs are never logged.
- Browsers may call `/api/*` only from the page's own origin, `https://cashy.world` or `https://bank.cashy.world`. Any other `Origin` gets a 403.
- `quote` and `build` accept only CASHY or the chain's USDC as `tokenOut`, so the proxy cannot be used as a general swap API.

## Known failure modes

| Situation | What happens |
|---|---|
| **Tiny CASHY pool** | Price impact is checked in the preview and again before the final buy. Above 5% the buy is blocked, and the user can take USDC or split into rounds |
| **KyberSwap down / route gone** | Scan shows "no route". Preview shows an error. Mid-run, the step fails, nothing more is sent, and the user keeps what they have (tokens or USDC) |
| **Route changed between quote and build** | `build` returns "The route changed. Refresh the quote and try again." |
| **GoPlus down** | Every non-allowlisted token is blocked as "couldn't verify". Allowlisted tokens still work |
| **honeypot.is down or "pair not found"** | Ignored. It can only add a block |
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
