// GET /api/health: is the service up, which mode it is in, and request counters.
// No secrets: upstream keys show only as configured or not. Counters are per isolate (see _lib/stats.ts).
import { api, flag, quoteOnly } from "../_lib/proxy";
import { statsSnapshot } from "../_lib/stats";

export const onRequest = api("health", ["GET"], async ({ env }) => ({
  body: {
    ok: true,
    service: "based-bank",
    mode: quoteOnly(env) ? "quote-only" : "live",
    chains: {
      base: true,
      arbitrum: flag(env.ENABLE_ARBITRUM, false),
      optimism: flag(env.ENABLE_OPTIMISM, false),
      robinhood: flag(env.ENABLE_ROBINHOOD, false),
    },
    keys: {
      alchemy: !!env.ALCHEMY_API_KEY,
      goplus: !!(env.GOPLUS_APP_KEY && env.GOPLUS_APP_SECRET),
    },
    counters: statsSnapshot(),
  },
}));
