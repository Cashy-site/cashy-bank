import { useReadContract } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import { erc20Abi } from "viem";
import { base } from "wagmi/chains";
import { CASHY, CASHY_DECIMALS } from "../config/tokens";
import { PAYDAY_MIN_CASHY } from "../config/rules";
import { toNumber } from "../lib/math";
import { loadFeel } from "../lib/api";
import { bps, txUrl } from "../lib/format";
import type { Step } from "../lib/execute";
import type { Hex } from "../lib/types";
import { Squares } from "../components/Shell";

export function Done({ address, steps, onAgain }: { address: Hex; steps: Step[]; onAgain: () => void }) {
  const { data: raw } = useReadContract({ chainId: base.id, address: CASHY, abi: erc20Abi, functionName: "balanceOf", args: [address] });
  const { data: feel } = useQuery({ queryKey: ["feel"], queryFn: loadFeel, staleTime: 30_000 });
  const held = raw === undefined ? null : toNumber(raw, CASHY_DECIMALS);
  const usdcOnly = steps.length > 0 && !steps.some((s) => s.kind === "buy") && steps.some((s) => s.label.endsWith("→ USDC"));
  const share = feel?.holderFeeBps ? bps(feel.holderFeeBps) : null;
  const paidIn = feel?.numeraire ?? "NVDAc";

  return (
    <section className="hero">
      <Squares />
      <h1>{usdcOnly ? "Your dust is now USDC" : "Done"}</h1>
      {held !== null && (
        <p className="lead">
          You now hold <strong>{Math.floor(held).toLocaleString("en-US")} CASHY</strong>.
        </p>
      )}
      {held !== null &&
        (held >= PAYDAY_MIN_CASHY ? (
          <p className="panel ok">
            You qualify for Payday{share ? ` (${share} of every trade, paid in ${paidIn})` : ""}.
          </p>
        ) : (
          <p className="panel">
            {Math.ceil(PAYDAY_MIN_CASHY - held).toLocaleString("en-US")} more CASHY and you qualify for Payday (hold at least{" "}
            {PAYDAY_MIN_CASHY.toLocaleString("en-US")} CASHY).
          </p>
        ))}
      <ul className="steps">
        {steps
          .filter((s) => s.txHash)
          .map((s) => (
            <li key={s.id} className={`step ${s.status}`}>
              <span className="mark" aria-hidden />
              <span>{s.label}</span>
              <a href={txUrl("base", s.txHash!)} target="_blank" rel="noreferrer">
                BaseScan
              </a>
            </li>
          ))}
      </ul>
      <div className="bar-actions">
        <button className="btn" onClick={onAgain}>
          Scan again
        </button>
        <a className="btn ghost" href="https://feel.cash/cashy-6" target="_blank" rel="noreferrer">
          CASHY on Feel.cash
        </a>
      </div>
    </section>
  );
}
