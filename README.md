# Based Bank

Turn your dust into CASHY. Based Bank is Cashy's own interface in Based City: connect a wallet, see small token balances on Base, and convert them into CASHY in a few signatures. CASHY lives on [Feel.cash](https://feel.cash/cashy-6).

Runs at **https://bank.cashy.world** on Cloudflare Pages, like the other Cashy apps. Vite + React + wagmi/viem for the page, and Pages Functions (`functions/api/*`) as a small read-only proxy that keeps API keys server-side.

**Full docs:** [docs/based-bank.md](docs/based-bank.md) (architecture, APIs, filter rules, flags, failure modes, how to turn it off).

## Rules this app follows

- 100% non-custodial: the user signs every step. No backend funds or keys, and no custom contracts.
- Exact-amount approvals only.
- Base only for now. Never Ethereum mainnet.
- Flagged tokens are blocked before anything is selectable.
- No secrets in the page or in git. No wallet addresses logged or stored server-side.
- No return promises in the copy. The Feel trade fee and price impact are shown before every signature.

## What it does, and what it doesn't

**It does:**
- Read the token balances of the wallet you connect, on Base only.
- Drop unsafe tokens (honeypots or tokens that can't be sold, high buy or sell tax, blacklists, pausable transfers, owner balance control, hidden owners, upgradeable proxies that aren't known tokens, suspicious pricing). If the safety check can't answer, the token is blocked before you can select them.
- Get a KyberSwap quote for the rest and show the CASHY you'd receive, the fee, the price impact and the gas, before anything is signed.
- Ask your wallet for one exact-amount `approve` per token, then the swap. You sign each step in your own wallet.

**It doesn't:**
- Hold, move or touch your funds. There is no backend wallet, no custom contract and no Cashy key that can spend anything.
- Ask for unlimited approvals, `permit`/`Permit2`, `setApprovalForAll` or off-chain signatures (`eth_sign`, `personal_sign`, typed data). A test (`test/guards/wallet-hygiene.test.ts`) fails the build if any of these appear.
- Ask for anything when the page loads. On connect it requests only your address (`eth_requestAccounts`). It asks to switch to Base only right before a transaction.
- Log or store wallet addresses. The `/api` proxy logs only status codes and timings.
- Work on Ethereum mainnet or any chain other than Base yet.

## Contracts on Base

| What | Address |
|---|---|
| Spender for every approval: KyberSwap MetaAggregationRouterV2 (the only allowed router) | [`0x6131B5fae19EA4f9D964eAc0408E4408b66337b5`](https://basescan.org/address/0x6131B5fae19EA4f9D964eAc0408E4408b66337b5) |
| CASHY | [`0x5cE0352bf2E6d98569D7b9cC5a968aE17757fEe1`](https://basescan.org/token/0x5cE0352bf2E6d98569D7b9cC5a968aE17757fEe1) |
| USDC (dust, and "Receive USDC instead") | [`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`](https://basescan.org/token/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913) |

The full list, with the allowlisted tokens, is on [bank.cashy.world/security](https://bank.cashy.world/security). It's checked against `src/config/tokens.ts` by a test.

## Develop

```bash
npm ci
npm run dev        # http://localhost:5180, then open /dev/harness.html for a mock wallet
npm run dev:full   # page + /api with wrangler (copy .dev.vars.example to .dev.vars first)
npm run lint && npm test && npm run build && npm run test:secrets
```

## Deploy

A merge to `main` runs lint, tests, build and the secret check, then `wrangler pages deploy` to the `cashy-bank` Pages project. Pull requests run the checks only.

One-time setup (Cloudflare dashboard):
1. Create the Pages project `cashy-bank` (direct upload) in the Cashy account and add the custom domain `bank.cashy.world`.
2. Add the secrets `ALCHEMY_API_KEY` and `WALLETCONNECT_PROJECT_ID` with `wrangler pages secret put NAME --project-name cashy-bank`, once plain and once with `--env preview`.
3. Plain variables are in `wrangler.toml` (`[env.preview.vars]` and `[env.production.vars]`), not the dashboard. Both start with `BASED_BANK_LIVE=true` and `QUOTE_ONLY=true`; only exactly `"false"` turns quote-only off.
4. Add the repo secret `CLOUDFLARE_API_TOKEN` (Pages edit).
5. Add a WAF rate-limiting rule: `bank.cashy.world/api/*`, 60 requests per minute per IP.

Preview for testing before launch (uses `[env.preview.vars]` from `wrangler.toml`):

```bash
npm run build && npx wrangler pages deploy --project-name cashy-bank --branch preview
```

That serves the page at `https://preview.cashy-bank.pages.dev`.

**Kill switch:** `npm run pause` puts Production back into quote-only mode in about a minute (from an up-to-date `main`). `GET /api/health` shows the mode and request counters. Both are described in `docs/based-bank.md`.

## Licence

[MIT](LICENSE), © 2026 Cashy contributors. Report security problems as described on [/security](https://bank.cashy.world/security) and in [`/.well-known/security.txt`](public/.well-known/security.txt).
