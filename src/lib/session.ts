// Keeps the user's place across a refresh, in this tab only (sessionStorage). Never a wallet
// address, never anything that could send a transaction by itself:
//   - the dust threshold and which tokens are ticked (token contract addresses)
//   - the run in progress: its steps, what each step needs on chain, and the tx hashes
// Every access is wrapped: private mode or a full storage must never break the app.
import type { Step } from "./execute";
import type { Hex } from "./types";

const SELECTION = "based-bank:selection";
const RUN = "based-bank:run";

function read<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): void {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable: the app works, it just won't remember
  }
}
function drop(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export interface SavedSelection {
  threshold: number;
  /** Token contract addresses the user ticked. */
  picked: string[] | null;
}

export function loadSelection(): SavedSelection | null {
  const s = read<SavedSelection>(SELECTION);
  return s && typeof s.threshold === "number" ? { threshold: s.threshold, picked: Array.isArray(s.picked) ? s.picked.map(String) : null } : null;
}
export function saveThreshold(threshold: number): void {
  write(SELECTION, { ...(loadSelection() ?? { picked: null }), threshold });
}
export function savePicked(threshold: number, picked: string[]): void {
  write(SELECTION, { threshold, picked });
}

/** What the chain must show for a step to count as done, when there is no tx hash for it. */
export type StepCheck =
  | { kind: "allowance"; token: Hex; spender: Hex; amount: string }
  | { kind: "spent"; token: Hex; balanceBefore: string; amount: string }
  | { kind: "none" };

export interface SavedRun {
  at: number;
  chain: "base";
  finished: boolean;
  message: string | null;
  steps: Pick<Step, "id" | "kind" | "label" | "status" | "txHash" | "note">[];
  checks: Record<string, StepCheck>;
}

export function loadSavedRun(): SavedRun | null {
  const r = read<SavedRun>(RUN);
  // A run from more than a day ago is not "in progress" any more.
  return r && Array.isArray(r.steps) && Date.now() - r.at < 86_400_000 ? r : null;
}
export function saveRunState(run: Omit<SavedRun, "at">): void {
  write(RUN, { ...run, at: Date.now() });
}
export function clearRunState(): void {
  drop(RUN);
}
