import { useEffect, useRef } from "react";
import type { AppConfig } from "../lib/types";
import type { Preview } from "../lib/plan";
import { planSteps, runPreview, type Step } from "../lib/execute";
import { httpApi } from "../lib/api";
import { wagmiWallet } from "../lib/wallet";
import { saveRun } from "../lib/runlog";
import { explorerName, txUrl } from "../lib/format";
import type { WagmiConfig } from "../wagmi";
import type { Hex } from "../lib/types";

export function Execute({
  cfg,
  wagmiConfig,
  address,
  preview,
  steps,
  setSteps,
  message,
  onFinished,
  onRescan,
}: {
  cfg: AppConfig;
  wagmiConfig: WagmiConfig;
  address: Hex;
  preview: Preview;
  steps: Step[];
  setSteps: (s: Step[]) => void;
  message: string | null;
  onFinished: (ok: boolean, message?: string) => void;
  onRescan: () => void;
}) {
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const initial = planSteps(preview);
    setSteps(initial);
    saveRun(initial, false);
    runPreview(httpApi, wagmiWallet(wagmiConfig, address), preview, {
      quoteOnly: cfg.quoteOnly,
      slippageBps: preview.slippageBps,
      warnImpactBps: cfg.warnImpactBps,
      maxImpactBps: cfg.maxImpactBps,
      onUpdate: (s) => {
        setSteps(s);
        saveRun(s, false);
      },
    })
      .then((r) => {
        setSteps([...r.steps]);
        saveRun(r.steps, r.ok);
        onFinished(r.ok, r.message);
      })
      .catch((e) => onFinished(false, e instanceof Error ? e.message.split("\n")[0] : "Stopped."));
  }, [preview, wagmiConfig, address, cfg, setSteps, onFinished]);

  const done = message !== null;

  return (
    <section className="panel">
      <h2>
        <span className="sq" aria-hidden /> Converting
      </h2>
      <p className="small muted">Confirm each step in your wallet. Every step is its own transaction, so closing this tab loses nothing.</p>
      <ul className="steps">
        {steps.map((s) => (
          <li key={s.id} className={`step ${s.status}`}>
            <span className="mark" aria-hidden />
            <span>
              {s.label}
              {s.note && <em> · {s.note}</em>}
            </span>
            {s.txHash && (
              <a href={txUrl(preview.chain, s.txHash)} target="_blank" rel="noreferrer">
                {explorerName(preview.chain)}
              </a>
            )}
          </li>
        ))}
      </ul>
      {done && (
        <div className="panel blocked">
          <p>{message}</p>
          <button className="btn" onClick={onRescan}>
            Scan again
          </button>
        </div>
      )}
    </section>
  );
}
