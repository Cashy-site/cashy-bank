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
3. Plain variables are in `wrangler.toml` (`[env.preview.vars]` and `[env.production.vars]`), not the dashboard. Both start with `BASED_BANK_LIVE=true` and `QUOTE_ONLY=true`. For the first real $1 run, flip `QUOTE_ONLY` in the preview block only.
4. Add the repo secret `CLOUDFLARE_API_TOKEN` (Pages edit).
5. Add a WAF rate-limiting rule: `bank.cashy.world/api/*`, 30 requests per minute per IP.

Preview for testing before launch (uses `[env.preview.vars]` from `wrangler.toml`):

```bash
npm run build && npx wrangler pages deploy --project-name cashy-bank --branch preview
```

That serves the page at `https://preview.cashy-bank.pages.dev`.
