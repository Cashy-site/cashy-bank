// POST /api/security {chainId, addresses[]}: GoPlus token security, plus honeypot.is as a second opinion.
// Only contract addresses go upstream. The page decides; a missing GoPlus answer means "blocked".
import { api, enabledChain, HttpError, isAddress, pool, readJson, upstream } from "../_lib/proxy";
import { CHAIN_IDS } from "../../src/config/tokens";

const MAX = 60;

export const onRequest = api("security", ["POST"], async ({ request, env }) => {
  const body = await readJson<{ chainId?: unknown; addresses?: unknown }>(request);
  const chain = enabledChain(env, body.chainId);
  if (!Array.isArray(body.addresses) || body.addresses.length > MAX || !body.addresses.every(isAddress)) {
    throw new HttpError(400, "invalid addresses");
  }
  const addresses = [...new Set((body.addresses as string[]).map((a) => a.toLowerCase()))];
  const chainId = CHAIN_IDS[chain];

  const goplus: Record<string, Record<string, unknown>> = {};
  for (let i = 0; i < addresses.length; i += 20) {
    const chunk = addresses.slice(i, i + 20);
    try {
      const res = await upstream(
        `https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${chunk.join(",")}`,
        { headers: { Accept: "application/json" } },
      );
      if (!res.ok) continue;
      const d = (await res.json()) as { code?: number; result?: Record<string, Record<string, unknown>> };
      if (d.code !== 1 || !d.result) continue;
      for (const [addr, r] of Object.entries(d.result)) goplus[addr.toLowerCase()] = r;
    } catch {
      // Left out of the answer: the page fails closed for these tokens.
    }
  }

  // honeypot.is: a second opinion only. Its errors (e.g. "pair not found") never unblock anything.
  const honeypot: Record<string, boolean> = {};
  await pool(addresses, 5, async (addr) => {
    try {
      const res = await upstream(`https://api.honeypot.is/v2/IsHoneypot?address=${addr}&chainID=${chainId}`, {}, 5000);
      if (!res.ok) return;
      const d = (await res.json()) as { honeypotResult?: { isHoneypot?: boolean } };
      if (typeof d.honeypotResult?.isHoneypot === "boolean") honeypot[addr] = d.honeypotResult.isHoneypot;
    } catch {
      // ignore
    }
  });

  return {
    body: {
      results: Object.fromEntries(
        addresses.map((a) => [a, { goplus: goplus[a] ?? null, honeypot: a in honeypot ? honeypot[a] : null }]),
      ),
    },
  };
});
