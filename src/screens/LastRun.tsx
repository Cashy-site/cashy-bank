import { useState } from "react";
import { clearRun, loadRun } from "../lib/runlog";
import { txUrl } from "../lib/format";

/** If a tab was closed mid-run, show what already happened. Scanning again picks up the rest. */
export function LastRun() {
  const [log, setLog] = useState(loadRun);
  if (!log || log.finished) return null;
  return (
    <section className="panel">
      <h2>
        <span className="sq" aria-hidden /> Your last run did not finish
      </h2>
      <p className="small">
        Each step was its own transaction, so nothing is lost. Scan again and whatever is left in your wallet shows up.
      </p>
      <ul className="steps">
        {log.steps.map((s, i) => (
          <li key={i} className={`step ${s.status}`}>
            <span className="mark" aria-hidden />
            <span>{s.label}</span>
            {s.txHash && (
              <a href={txUrl("base", s.txHash)} target="_blank" rel="noreferrer">
                BaseScan
              </a>
            )}
          </li>
        ))}
      </ul>
      <button
        className="btn ghost"
        onClick={() => {
          clearRun();
          setLog(null);
        }}
      >
        Dismiss
      </button>
    </section>
  );
}
