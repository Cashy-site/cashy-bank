// GET /api/config: the public flags the page needs. No secrets here.
import { api, flag, int, isAddress } from "../_lib/proxy";
import { MAX_SLIPPAGE_BPS } from "../../src/config/rules";

export const onRequest = api("config", ["GET"], async ({ env }) => {
  const feeBps = int(env.INTEGRATOR_FEE_BPS, 0);
  const feeOn = feeBps > 0 && isAddress(env.FEE_RECEIVER);
  return {
    cacheSeconds: 30,
    body: {
      live: flag(env.BASED_BANK_LIVE, false),
      // Fail safe: anything but an explicit "false" keeps the dry-run on.
      quoteOnly: flag(env.QUOTE_ONLY, true),
      chains: {
        base: true,
        arbitrum: flag(env.ENABLE_ARBITRUM, false),
        optimism: flag(env.ENABLE_OPTIMISM, false),
        robinhood: flag(env.ENABLE_ROBINHOOD, false),
      },
      walletConnectProjectId: env.WALLETCONNECT_PROJECT_ID ?? "",
      integratorFeeBps: feeOn ? feeBps : 0,
      maxImpactBps: int(env.MAX_PRICE_IMPACT_BPS, 500),
      warnImpactBps: int(env.WARN_PRICE_IMPACT_BPS, 200),
      defaultSlippageBps: Math.min(int(env.DEFAULT_SLIPPAGE_BPS, 100), MAX_SLIPPAGE_BPS),
    },
  };
});
