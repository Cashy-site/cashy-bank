import { useEffect, useRef, useState } from "react";
import { erc20Abi } from "viem";
import { getBalance, getTransactionReceipt, readContract } from "wagmi/actions";
import { base } from "wagmi/chains";
import type { AppConfig } from "../lib/types";
import type { Preview } from "../lib/plan";
import { planSteps, runPreview, type Step } from "../lib/execute";
import { httpApi } from "../lib/api";
import { wagmiWallet } from "../lib/wallet";
import { saveRun } from "../lib/runlog";
import { loadSavedRun, saveRunState, type SavedRun, type StepCheck } from "../lib/session";
import { explorerName, txUrl } from "../lib/format";
import { KYBER_ROUTERS, NATIVE } from "../config/tokens";
import type { WagmiConfig } from "../wagmi";
import type { Hex } from "../lib/types";

/** What the chain has to show for each step to count as done, kept so a refresh can check it. */
function stepChecks(preview: Preview): Record<string, StepCheck> {
  const router = KYBER_ROUTERS[0] as Hex;
  const out: Record<string, StepCheck> = {};
  for (const r of preview.rows) {
    out[`approve-${r.address}`] = { kind: "allowance", token: r.address as Hex, spender: router, amount: r.amountIn.toString() };
    out[`swap-${r.address}`] = { kind: "spent", token: r.address as Hex, balanceBefore: r.balance.toString(), amount: r.amountIn.toString() };
  }
  // The USDC approval and the CASHY buy depend on how much USDC arrives, so only their tx hash can prove them.
  out["approve-usdc"] = { kind: "none" };
  out["buy"] = { kind: "none" };
  return out;
}

/** Rebuilds a run's progress from the chain after a refresh. Reads only: nothing is ever resent. */
async function fromChain(config: WagmiConfig, account: Hex, run: SavedRun): Promise<Step[]> {
  const steps = await Promise.all(
    run.steps.map(async (s): Promise<Step> => {
      const step: Step = { id: s.id, kind: s.kind, label: s.label, status: "pending", txHash: s.txHash };
      try {
        if (s.txHash) {
          const rc = await getTransactionReceipt(config, { hash: s.txHash, chainId: base.id }).catch(() => null);
          if (!rc) return { ...step, status: "active", note: "sent, not confirmed yet" };
          return { ...step, status: rc.status === "success" ? "done" : "failed", note: rc.status === "success" ? undefined : "reverted on chain" };
        }
        const c = run.checks[s.id];
        if (c?.kind === "allowance") {
          const a = await readContract(config, { chainId: base.id, address: c.token, abi: erc20Abi, functionName: "allowance", args: [account, c.spender] });
          return a >= BigInt(c.amount) ? { ...step, status: "done", note: "approval found on chain" } : { ...step, note: "not sent" };
        }
        if (c?.kind === "spent") {
          const now =
            c.token === NATIVE
              ? (await getBalance(config, { address: account, chainId: base.id })).value
              : await readContract(config, { chainId: base.id, address: c.token, abi: erc20Abi, functionName: "balanceOf", args: [account] });
          return now <= BigInt(c.balanceBefore) - BigInt(c.amount) ? { ...step, status: "done", note: "tokens left your wallet" } : { ...step, note: "not sent" };
        }
        return { ...step, note: "no transaction found" };
      } catch {
        return { ...step, note: "couldn't check" };
      }
    }),
  );
  // A finished swap uses up its approval, so the allowance reads 0 afterwards: the approval was done.
  const byId = new Map(steps.map((s) => [s.id, s]));
  for (const s of steps) {
    if (s.kind !== "approve" || s.status === "done") continue;
    const next = byId.get(s.id === "approve-usdc" ? "buy" : s.id.replace(/^approve-/, "swap-"));
    if (next?.status === "done") Object.assign(s, { status: "done", note: "used by the swap" });
  }
  return steps;
}

export function Execute({
  cfg,
  wagmiConfig,
  address,
  preview,
  restored,
  steps,
  setSteps,
  message,
  onFinished,
  onRescan,
  onBackToPreview,
  onDone,
}: {
  cfg: AppConfig;
  wagmiConfig: WagmiConfig;
  address: Hex;
  /** The preview to run. Null after a refresh: then the screen only reads the chain. */
  preview: Preview | null;
  restored: boolean;
  steps: Step[];
  setSteps: (s: Step[]) => void;
  message: string | null;
  onFinished: (ok: boolean, message?: string) => void;
  onRescan: () => void;
  onBackToPreview: () => void;
  onDone: () => void;
}) {
  const started = useRef(false);
  const [checking, setChecking] = useState(restored);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    if (restored || !preview) {
      // After a refresh: rebuild from the chain, never from memory, and never resend.
      const run = loadSavedRun();
      if (!run) {
        setChecking(false);
        return;
      }
      fromChain(wagmiConfig, address, run)
        .then((s) => {
          setSteps(s);
          saveRunState({ ...run, steps: s });
        })
        .finally(() => setChecking(false));
      return;
    }

    const checks = stepChecks(preview);
    const persist = (s: Step[], finished: boolean, msg: string | null = null) => {
      saveRun(s, finished);
      saveRunState({ chain: "base", finished, message: msg, steps: s.map(({ id, kind, label, status, txHash, note }) => ({ id, kind, label, status, txHash, note })), checks });
    };
    const initial = planSteps(preview);
    setSteps(initial);
    persist(initial, false);
    runPreview(httpApi, wagmiWallet(wagmiConfig, address), preview, {
      quoteOnly: cfg.quoteOnly,
      slippageBps: preview.slippageBps,
      warnImpactBps: cfg.warnImpactBps,
      maxImpactBps: cfg.maxImpactBps,
      onUpdate: (s) => {
        setSteps(s);
        persist(s, false);
      },
    })
      .then((r) => {
        setSteps([...r.steps]);
        persist(r.steps, r.ok, r.message ?? null);
        onFinished(r.ok, r.message);
      })
      .catch((e) => onFinished(false, e instanceof Error ? e.message.split("\n")[0] : "Stopped."));
  }, [preview, restored, wagmiConfig, address, cfg, setSteps, onFinished]);

  const done = message !== null;
  const allDone = steps.length > 0 && steps.every((s) => s.status === "done" || s.status === "skipped");

  return (
    <section className="panel">
      <h2>
        <span className="sq" aria-hidden /> Converting
      </h2>
      {restored ? (
        <p className="small">
          You refreshed the page during the run. Nothing was sent again: this is what Base shows now. If your wallet still shows a request, you
          can confirm or reject it there.
        </p>
      ) : (
        <p className="small muted">Confirm each step in your wallet. Every step is its own transaction, so closing this tab loses nothing.</p>
      )}
      {checking && <p className="muted">Checking Base…</p>}
      {restored && !checking && !steps.length && <p>No run in progress was found in this tab.</p>}
      <ul className="steps">
        {steps.map((s) => (
          <li key={s.id} className={`step ${s.status}`}>
            <span className="mark" aria-hidden />
            <span>
              {s.label}
              {s.note && <em> · {s.note}</em>}
            </span>
            {s.txHash && (
              <a href={txUrl("base", s.txHash)} target="_blank" rel="noreferrer">
                {explorerName("base")}
              </a>
            )}
          </li>
        ))}
      </ul>
      {restored && !checking && (
        <div className="bar-actions">
          {allDone && (
            <button className="btn" onClick={onDone}>
              See the result
            </button>
          )}
          <button className={allDone ? "btn ghost" : "btn"} onClick={onRescan}>
            Scan again to pick up the rest
          </button>
        </div>
      )}
      {done && !restored && (
        <div className="panel blocked" role="alert">
          <p>{message}</p>
          <div className="bar-actions">
            {/* Nothing went through: the same selection can be quoted again. Otherwise rescan for fresh balances. */}
            {!steps.some((s) => s.status === "done") && (
              <button className="btn" onClick={onBackToPreview}>
                Back to the preview
              </button>
            )}
            <button className={steps.some((s) => s.status === "done") ? "btn" : "btn ghost"} onClick={onRescan}>
              Scan again
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
