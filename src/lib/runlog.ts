// The last run's steps and transaction links, kept in this browser only, so a closed tab can show
// what already happened. No wallet address is stored. Every step is an independent transaction,
// so "resuming" is simply scanning again: whatever is left in the wallet shows up.
import type { Step } from "./execute";

const KEY = "based-bank:last-run";

export interface RunLog {
  at: number;
  finished: boolean;
  steps: Pick<Step, "label" | "status" | "txHash">[];
}

export function saveRun(steps: Step[], finished: boolean): void {
  try {
    const log: RunLog = { at: Date.now(), finished, steps: steps.map(({ label, status, txHash }) => ({ label, status, txHash })) };
    localStorage.setItem(KEY, JSON.stringify(log));
  } catch {
    // storage unavailable: nothing to do
  }
}

export function loadRun(): RunLog | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const log = JSON.parse(raw) as RunLog;
    // Older than a day is no longer useful.
    return Date.now() - log.at < 86_400_000 ? log : null;
  } catch {
    return null;
  }
}

export function clearRun(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
