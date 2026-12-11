// DEV ONLY. Not part of the production build (vite builds index.html only).
// Open http://localhost:5180/dev/harness.html after `npm run dev` to click through every screen
// with a mock wallet and canned API answers: 3 good dust tokens, a honeypot, a no-route token,
// one above the threshold, and one where gas is more than 25% of the value.
// ?impact=7 makes the preview cross the 5% block; ?impact=3 shows the warning.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, createConfig, http } from "wagmi";
import { base } from "wagmi/chains";
import { mock } from "wagmi/connectors/mock";
import { App } from "../src/App";
import { FALLBACK_CONFIG } from "../src/lib/api";
import { CASHY, KYBER_ROUTERS, NATIVE, USDC } from "../src/config/tokens";
import type { QuoteRequest } from "../src/lib/types";
import type { WagmiConfig } from "../src/wagmi";
import "@fontsource-variable/inter-tight";
import "@fontsource-variable/jetbrains-mono";
import "../src/styles/app.css";

const params = new URLSearchParams(location.search);
const IMPACT = Number(params.get("impact") ?? "1");
const E18 = 10n ** 18n;
const T = {
  A: "0xa000000000000000000000000000000000000001",
  B: "0xb000000000000000000000000000000000000002",
  C: "0xc000000000000000000000000000000000000003",
  H: "0xd000000000000000000000000000000000000004",
  N: "0xe000000000000000000000000000000000000005",
  BIG: "0xf000000000000000000000000000000000000006",
  TINY: "0xf000000000000000000000000000000000000007",
};
const VALUE: Record<string, number> = { [T.A]: 0.8, [T.B]: 0.6, [T.C]: 0.9, [T.H]: 0.5, [T.BIG]: 12, [T.TINY]: 0.03, [NATIVE]: 3000 };

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

function quote(q: QuoteRequest) {
  const tin = q.tokenIn.toLowerCase();
  if (tin === T.N) return { ok: false, reason: "no route" };
  const amountIn = BigInt(q.amountIn);
  const usdc = tin === USDC.base ? amountIn : BigInt(Math.round(Number(amountIn / 10n ** 12n) * (VALUE[tin] ?? 0)));
  let out = usdc;
  if (q.tokenOut === CASHY) {
    const impact = usdc > 200_000n ? BigInt(Math.round(IMPACT * 100)) : 0n;
    out = (usdc * 57_000n * E18 * (10_000n - impact)) / 1_000_000n / 10_000n;
  }
  return { ok: true, routerAddress: KYBER_ROUTERS[0], amountOut: out.toString(), amountInUsd: Number(usdc) / 1e6, amountOutUsd: Number(usdc) / 1e6, gasUsd: 0.012, gas: "200000", routeSummary: { tokenIn: tin, tokenOut: q.tokenOut, amountIn: q.amountIn } };
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, location.href).pathname;
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  await new Promise((r) => setTimeout(r, 350));
  switch (path) {
    case "/api/feel":
      return json({ priceUsd: 1.6872e-5, liquidityUsd: 2993, volume24hUsd: 10, holders: 61, marketCapUsd: 16872, updatedAt: null, marketFeeBps: 300, holderFeeBps: 214, numeraire: "NVDAc", feelUrl: "https://feel.cash/cashy-6" });
    case "/api/balances":
      return json({
        native: { balance: (2n * 10n ** 14n).toString(), priceUsd: 3000 },
        tokens: [
          { address: T.A, balance: E18.toString(), decimals: 18, name: "Alpha", symbol: "ALP", priceUsd: 0.8 },
          { address: T.B, balance: E18.toString(), decimals: 18, name: "Beta Token", symbol: "BETA", priceUsd: 0.6 },
          { address: T.C, balance: E18.toString(), decimals: 18, name: "Gamma", symbol: "GAM", priceUsd: 0.9 },
          { address: T.H, balance: E18.toString(), decimals: 18, name: "Visit https://base-claim.xyz to claim", symbol: "CLAIM-USDC", priceUsd: 0.5 },
          { address: T.N, balance: (5n * E18).toString(), decimals: 18, name: "Lost Coin", symbol: "LOST", priceUsd: null },
          { address: T.BIG, balance: E18.toString(), decimals: 18, name: "Big One", symbol: "BIG", priceUsd: 12 },
          { address: T.TINY, balance: E18.toString(), decimals: 18, name: "Crumbs", symbol: "CRMB", priceUsd: 0.03 },
          { address: USDC.base, balance: "420000", decimals: 6, name: "USD Coin", symbol: "USDC", priceUsd: 1 },
        ],
      });
    case "/api/security": {
      const clean = { is_honeypot: "0", cannot_sell_all: "0", sell_tax: "0", buy_tax: "0" };
      return json({ results: Object.fromEntries((body.addresses as string[]).map((a) => [a, { goplus: a === T.H ? { ...clean, is_honeypot: "1", sell_tax: "0.4" } : clean, honeypot: null }])) });
    }
    case "/api/quote":
      return json({ results: (body.items as QuoteRequest[]).map(quote) });
    default:
      return realFetch(input, init);
  }
};

const config = createConfig({
  chains: [base],
  connectors: [mock({ accounts: ["0x00000000000000000000000000000000000000aa"] })],
  transports: { [base.id]: http() },
}) as unknown as WagmiConfig;

const cfg = { ...FALLBACK_CONFIG, live: true, quoteOnly: params.get("quoteOnly") !== "0" };

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WagmiProvider config={config}>
      <QueryClientProvider client={new QueryClient()}>
        <App cfg={cfg} wagmiConfig={config} />
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);
