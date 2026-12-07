// GET /api/feel: CASHY stats from the Feel.cash public API, cached for 30 seconds.
import { api, HttpError, upstream } from "../_lib/proxy";
import { CASHY } from "../../src/config/tokens";

const FEEL_URL = `https://api.feel.cash/v1/launches/base/${CASHY}`;

interface FeelLaunch {
  url?: string;
  market?: { marketFeeBps?: number; numeraireSymbol?: string };
  fees?: { creatorEffectiveBps?: number; creatorFeeRecipient?: string };
  metrics?: { priceUsd?: number; liquidityUsd?: number; volume24hUsd?: number; holders?: number; marketCapUsd?: number; lastUpdatedAt?: string };
}

export const onRequest = api("feel", ["GET"], async () => {
  const res = await upstream(FEEL_URL, { headers: { Accept: "application/json" }, cf: { cacheTtl: 30, cacheEverything: true } } as RequestInit);
  if (!res.ok) throw new HttpError(502, "Feel.cash API unavailable");
  const d = (await res.json()) as FeelLaunch;
  const m = d.metrics ?? {};
  return {
    cacheSeconds: 30,
    body: {
      priceUsd: m.priceUsd ?? null,
      liquidityUsd: m.liquidityUsd ?? null,
      volume24hUsd: m.volume24hUsd ?? null,
      holders: m.holders ?? null,
      marketCapUsd: m.marketCapUsd ?? null,
      updatedAt: m.lastUpdatedAt ?? null,
      // The fee prompt says fees.marketFeeBps; the live API puts it under market.
      marketFeeBps: d.market?.marketFeeBps ?? null,
      holderFeeBps: d.fees?.creatorFeeRecipient === "holders" ? (d.fees?.creatorEffectiveBps ?? null) : null,
      numeraire: d.market?.numeraireSymbol ?? "NVDAc",
      feelUrl: d.url ?? "https://feel.cash/cashy-6",
    },
  };
});
