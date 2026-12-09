import { useQuery } from "@tanstack/react-query";
import { loadFeel } from "../lib/api";
import { price, usdCompact } from "../lib/format";

/** Live CASHY stats from the Feel.cash API. Refreshes every 60 s; the proxy caches for 30 s. */
export function FeelWidget() {
  const { data, isError } = useQuery({ queryKey: ["feel"], queryFn: loadFeel, refetchInterval: 60_000, staleTime: 30_000 });
  const stats: [string, string][] = [
    ["CASHY price", price(data?.priceUsd ?? null)],
    ["Holders", data?.holders?.toLocaleString("en-US") ?? "–"],
    ["Liquidity", usdCompact(data?.liquidityUsd)],
    ["24h volume", usdCompact(data?.volume24hUsd)],
  ];
  return (
    <section className="stats" aria-label="CASHY on Feel.cash">
      <dl>
        {stats.map(([k, v]) => (
          <div key={k} className="card stat">
            <dt>{k}</dt>
            <dd className="mono">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="small muted">
        {isError ? "Feel.cash stats are offline right now. " : "Live from Feel.cash. "}
        The pool is small, so bigger conversions move the price: we show the price impact before every signature.
      </p>
    </section>
  );
}
