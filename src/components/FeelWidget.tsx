import { useQuery } from "@tanstack/react-query";
import { loadFeel } from "../lib/api";
import { price, usdCompact } from "../lib/format";

/** Live CASHY stats from the Feel.cash API. Refreshes every 60 s; the proxy caches for 30 s. */
export function FeelWidget() {
  const { data, isError } = useQuery({ queryKey: ["feel"], queryFn: loadFeel, refetchInterval: 60_000, staleTime: 30_000 });
  const stats: [string, string][] = [
    ["Price", price(data?.priceUsd ?? null)],
    ["Holders", data?.holders?.toLocaleString("en-US") ?? "–"],
    ["Liquidity", usdCompact(data?.liquidityUsd)],
    ["24h volume", usdCompact(data?.volume24hUsd)],
  ];
  return (
    <section className="feel" aria-label="CASHY on Feel.cash">
      <div className="feel-head">
        <span>CASHY on Feel.cash</span>
        <span className={isError ? "live off" : "live"}>{isError ? "offline" : "live"}</span>
      </div>
      <dl>
        {stats.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="small muted">
        The pool is small, so bigger conversions move the price. We show the price impact before every signature.
      </p>
    </section>
  );
}
