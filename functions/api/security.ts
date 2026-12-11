// POST /api/security {chainId, addresses[]}: what three sources know about each token.
//   GoPlus token security, Honeypot.is (its own sell simulation, with taxes), and Feel.cash
//   (a token launched on Feel.cash counts as known). Only contract addresses go upstream.
// The page decides the tier. A source that fails or has no data answers null, never "safe".
import { api, enabledChain, HttpError, isAddress, pool, readJson, upstream } from "../_lib/proxy";
import { CHAIN_IDS } from "../../src/config/tokens";
import type { FeelData, HoneypotData } from "../../src/lib/types";

const MAX = 60;

export const onRequest = api("security", ["POST"], async ({ request, env }) => {
  const body = await readJson<{ chainId?: unknown; addresses?: unknown }>(request);
  const chain = enabledChain(env, body.chainId);
  if (!Array.isArray(body.addresses) || body.addresses.length > MAX || !body.addresses.every(isAddress)) {
    throw new HttpError(400, "invalid addresses");
  }
  const addresses = [...new Set((body.addresses as string[]).map((a) => a.toLowerCase()))];
  const chainId = CHAIN_IDS[chain];

  // Sources that failed for an address (as opposed to answering "no data"). The page treats a
  // failed source as unknown and never lets that make a token look safer.
  const down: Record<string, Set<"goplus" | "honeypot" | "feel">> = Object.fromEntries(addresses.map((a) => [a, new Set()]));
  const goplus: Record<string, Record<string, unknown>> = {};
  for (let i = 0; i < addresses.length; i += 20) {
    const chunk = addresses.slice(i, i + 20);
    const markDown = () => chunk.forEach((a) => down[a].add("goplus"));
    try {
      const res = await upstream(
        `https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${chunk.join(",")}`,
        { headers: { Accept: "application/json" } },
      );
      if (!res.ok) {
        markDown();
        continue;
      }
      const d = (await res.json()) as { code?: number; result?: Record<string, Record<string, unknown>> };
      if (d.code !== 1 || !d.result) {
        markDown();
        continue;
      }
      for (const [addr, r] of Object.entries(d.result)) if (r && Object.keys(r).length) goplus[addr.toLowerCase()] = r;
    } catch {
      markDown();
    }
  }

  // Honeypot.is: its errors ("pair not found", timeouts) are "no data", never "safe".
  const honeypot: Record<string, HoneypotData> = {};
  await pool(addresses, 5, async (addr) => {
    try {
      const res = await upstream(`https://api.honeypot.is/v2/IsHoneypot?address=${addr}&chainID=${chainId}`, {}, 5000);
      // 4xx is Honeypot.is saying it can't test this token (no data). 5xx and timeouts mean it is down.
      if (res.status >= 500 || res.status === 429) down[addr].add("honeypot");
      if (!res.ok) return;
      const d = (await res.json()) as {
        simulationSuccess?: boolean;
        honeypotResult?: { isHoneypot?: boolean };
        simulationResult?: { buyTax?: number; sellTax?: number };
        flags?: unknown[];
      };
      if (typeof d.honeypotResult?.isHoneypot !== "boolean") return;
      const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v / 100 : null);
      honeypot[addr] = {
        isHoneypot: d.honeypotResult.isHoneypot,
        buyTax: pct(d.simulationResult?.buyTax),
        sellTax: pct(d.simulationResult?.sellTax),
        flags: (Array.isArray(d.flags) ? d.flags : []).filter((f): f is string => typeof f === "string").slice(0, 10),
      };
    } catch {
      down[addr].add("honeypot");
    }
  });

  // Feel.cash: 200 = launched there (known), 404 = not a Feel launch, anything else = no answer.
  const feel: Record<string, FeelData> = {};
  if (chain === "base") {
    await pool(addresses, 5, async (addr) => {
      try {
        const res = await upstream(
          `https://api.feel.cash/v1/launches/base/${addr}`,
          { headers: { Accept: "application/json" }, cf: { cacheTtl: 300, cacheEverything: true } } as RequestInit,
          5000,
        );
        if (res.status === 404) {
          feel[addr] = { launched: false };
          return;
        }
        if (!res.ok) {
          down[addr].add("feel");
          return;
        }
        const d = (await res.json()) as { contractAddress?: string; url?: string; metrics?: { priceUsd?: number } };
        if (String(d.contractAddress ?? "").toLowerCase() !== addr) {
          down[addr].add("feel");
          return;
        }
        const price = d.metrics?.priceUsd;
        feel[addr] = {
          launched: true,
          priceUsd: typeof price === "number" && Number.isFinite(price) && price > 0 ? price : null,
          url: typeof d.url === "string" && d.url.startsWith("https://feel.cash/") ? d.url : null,
        };
      } catch {
        down[addr].add("feel");
      }
    });
  }

  return {
    body: {
      results: Object.fromEntries(
        addresses.map((a) => [a, { goplus: goplus[a] ?? null, honeypot: honeypot[a] ?? null, feel: feel[a] ?? null, down: [...down[a]] }]),
      ),
    },
  };
});
