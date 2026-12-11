// Execution: approve → swap → buy. Every step is its own signed transaction from the user's wallet,
// so a closed tab loses nothing: the next scan simply finds what is left.
// Approvals are always for the exact amount being swapped. Never unlimited.
import { encodeFunctionData, erc20Abi } from "viem";
import { CASHY, CHAIN_IDS, KYBER_ROUTERS, USDC } from "../config/tokens";
import { REFERENCE_BUY_USDC } from "../config/rules";
import { impactLevel, priceImpact } from "./math";
import { isUsdcRow, type Preview } from "./plan";
import type { ApiPort, BuiltTx, Hex, QuoteOk, VaultRow } from "./types";

export interface Call {
  to: Hex;
  data: Hex;
  value: bigint;
}

export interface WalletPort {
  account: Hex;
  /** True when the wallet supports EIP-5792 wallet_sendCalls with atomic batches. */
  supportsBatch(): Promise<boolean>;
  /** Sends one transaction and waits for it. */
  send(call: Call): Promise<{ hash: Hex; ok: boolean }>;
  /** Sends a batch in one wallet prompt and waits for it. */
  sendBatch(calls: Call[]): Promise<{ hashes: Hex[]; ok: boolean }>;
  allowance(token: Hex, spender: Hex): Promise<bigint>;
  balanceOf(token: Hex): Promise<bigint>;
}

export type StepStatus = "pending" | "active" | "done" | "skipped" | "failed";
export interface Step {
  id: string;
  kind: "approve" | "swap" | "buy";
  label: string;
  status: StepStatus;
  txHash?: Hex;
  note?: string;
}

export interface RunOptions {
  quoteOnly: boolean;
  slippageBps: number;
  warnImpactBps: number;
  maxImpactBps: number;
  onUpdate: (steps: Step[]) => void;
}

export interface RunResult {
  ok: boolean;
  steps: Step[];
  message?: string;
}

/** The approve call for exactly `amount`. */
export function exactApproval(token: Hex, spender: Hex, amount: bigint): Call {
  if (amount <= 0n) throw new Error("approval amount must be positive");
  return { to: token, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] }) };
}

/** Refuses a built transaction that is not what we asked for. */
export function checkBuilt(built: BuiltTx, row: { isNative: boolean }, amountIn: bigint): Call {
  const to = built.to.toLowerCase() as Hex;
  if (!KYBER_ROUTERS.includes(to)) throw new Error("Unexpected router in the swap. Stopped for safety.");
  if (BigInt(built.amountIn) !== amountIn) throw new Error("The swap amount changed. Stopped for safety.");
  const value = BigInt(built.value || "0");
  if (row.isNative ? value !== amountIn : value !== 0n) throw new Error("Unexpected ETH value in the swap. Stopped for safety.");
  return { to, data: built.data, value };
}

/** Initial step list for the progress screen. */
export function planSteps(preview: Preview): Step[] {
  const steps: Step[] = [];
  const tokens = preview.path === "direct" ? preview.rows : preview.rows.filter((r) => !isUsdcRow(r));
  const target = preview.path === "direct" ? "CASHY" : "USDC";
  for (const r of tokens) {
    if (!r.isNative) steps.push({ id: `approve-${r.address}`, kind: "approve", label: `Approve ${r.symbol} (exact amount)`, status: "pending" });
    steps.push({ id: `swap-${r.address}`, kind: "swap", label: `Swap ${r.symbol} → ${target}`, status: "pending" });
  }
  if (preview.path === "usdc" && !preview.usdcOnly) {
    steps.push({ id: "approve-usdc", kind: "approve", label: "Approve USDC (exact amount)", status: "pending" });
    steps.push({ id: "buy", kind: "buy", label: "Buy CASHY with USDC", status: "pending" });
  }
  return steps;
}

interface Prepared {
  stepIds: string[];
  calls: Call[];
}

async function prepareSwap(
  api: ApiPort,
  wallet: WalletPort,
  row: Pick<VaultRow, "address" | "isNative">,
  amountIn: bigint,
  tokenOut: string,
  slippageBps: number,
  approveId: string,
  swapId: string,
  skip: (id: string) => void,
): Promise<Prepared & { quote: QuoteOk }> {
  const [q] = await api.quote(CHAIN_IDS.base, [{ tokenIn: row.address, tokenOut, amountIn: amountIn.toString() }]);
  if (!q?.ok) throw new Error("A route disappeared. Nothing was sent for that token.");
  const built = await api.build(CHAIN_IDS.base, q.routeSummary, wallet.account, slippageBps);
  const swap = checkBuilt(built, row, amountIn);
  const out: Prepared = { stepIds: [], calls: [] };
  if (!row.isNative) {
    const current = await wallet.allowance(row.address as Hex, swap.to);
    if (current >= amountIn) {
      skip(approveId);
    } else {
      out.stepIds.push(approveId);
      out.calls.push(exactApproval(row.address as Hex, swap.to, amountIn));
    }
  }
  out.stepIds.push(swapId);
  out.calls.push(swap);
  return { ...out, quote: q };
}

export async function runPreview(api: ApiPort, wallet: WalletPort, preview: Preview, opts: RunOptions): Promise<RunResult> {
  if (opts.quoteOnly) throw new Error("Quote only mode: no transaction is sent.");
  if (preview.level === "blocked") throw new Error("Price impact is too high.");
  if (preview.chain !== "base") throw new Error("Only Base is open for now.");

  const steps = planSteps(preview);
  const update = (id: string, patch: Partial<Step>) => {
    const s = steps.find((x) => x.id === id);
    if (s) Object.assign(s, patch);
    opts.onUpdate(steps.map((x) => ({ ...x })));
  };
  const skip = (id: string) => update(id, { status: "skipped", note: "allowance already enough" });
  const batch = await wallet.supportsBatch();

  const send = async (p: Prepared): Promise<boolean> => {
    if (!p.calls.length) return true;
    if (batch) {
      p.stepIds.forEach((id) => update(id, { status: "active" }));
      const r = await wallet.sendBatch(p.calls);
      p.stepIds.forEach((id, i) => update(id, { status: r.ok ? "done" : "failed", txHash: r.hashes[i] ?? r.hashes[r.hashes.length - 1] }));
      return r.ok;
    }
    for (let i = 0; i < p.calls.length; i++) {
      update(p.stepIds[i], { status: "active" });
      const r = await wallet.send(p.calls[i]);
      update(p.stepIds[i], { status: r.ok ? "done" : "failed", txHash: r.hash });
      if (!r.ok) return false;
    }
    return true;
  };

  const fail = (message: string): RunResult => ({ ok: false, steps, message });

  try {
    if (preview.path === "direct") {
      const all: Prepared = { stepIds: [], calls: [] };
      for (const r of preview.rows) {
        const p = await prepareSwap(api, wallet, r, r.amountIn, CASHY, opts.slippageBps, `approve-${r.address}`, `swap-${r.address}`, skip);
        if (batch) {
          all.stepIds.push(...p.stepIds);
          all.calls.push(...p.calls);
        } else if (!(await send(p))) {
          return fail(`A transaction for ${r.symbol} failed. Tokens not yet swapped are still in your wallet.`);
        }
      }
      if (batch && !(await send(all))) return fail("The batch failed. Your tokens are still in your wallet.");
      return { ok: true, steps };
    }

    // USDC path: everything to USDC first, then one CASHY buy with what actually arrived.
    const usdc = USDC.base;
    const before = await wallet.balanceOf(usdc);
    const usdcHeld = preview.rows.filter(isUsdcRow).reduce((s, r) => s + r.amountIn, 0n);
    const phase1: Prepared = { stepIds: [], calls: [] };
    for (const r of preview.rows.filter((x) => !isUsdcRow(x))) {
      const p = await prepareSwap(api, wallet, r, r.amountIn, usdc, opts.slippageBps, `approve-${r.address}`, `swap-${r.address}`, skip);
      if (batch) {
        phase1.stepIds.push(...p.stepIds);
        phase1.calls.push(...p.calls);
      } else if (!(await send(p))) {
        return fail(`A transaction for ${r.symbol} failed. Anything already swapped is in your wallet as USDC.`);
      }
    }
    if (batch && !(await send(phase1))) return fail("The batch failed. Your tokens are still in your wallet.");
    if (preview.usdcOnly) return { ok: true, steps };

    const after = await wallet.balanceOf(usdc);
    const gained = after > before ? after - before : 0n;
    const buyAmount = gained + usdcHeld > after ? after : gained + usdcHeld;
    if (buyAmount <= 0n) return fail("No USDC arrived to buy CASHY with.");

    // Re-check impact with what actually arrived, before the buy is signed.
    const [ref, q] = await api.quote(CHAIN_IDS.base, [
      { tokenIn: usdc, tokenOut: CASHY, amountIn: REFERENCE_BUY_USDC.toString() },
      { tokenIn: usdc, tokenOut: CASHY, amountIn: buyAmount.toString() },
    ]);
    if (!ref?.ok || !q?.ok) return fail("CASHY has no route right now. Your USDC is in your wallet.");
    const impact = priceImpact(BigInt(q.amountOut), buyAmount, BigInt(ref.amountOut), REFERENCE_BUY_USDC);
    if (impactLevel(impact, opts.warnImpactBps, opts.maxImpactBps) === "blocked") {
      update("approve-usdc", { status: "skipped" });
      update("buy", { status: "skipped", note: "price impact too high" });
      return fail(`Price impact is now ${(impact * 100).toFixed(1)}%, so the buy stopped. Your USDC is in your wallet.`);
    }
    const built = await api.build(CHAIN_IDS.base, q.routeSummary, wallet.account, opts.slippageBps);
    const buy = checkBuilt(built, { isNative: false }, buyAmount);
    const phase2: Prepared = { stepIds: [], calls: [] };
    if ((await wallet.allowance(usdc, buy.to)) >= buyAmount) {
      skip("approve-usdc");
    } else {
      phase2.stepIds.push("approve-usdc");
      phase2.calls.push(exactApproval(usdc, buy.to, buyAmount));
    }
    phase2.stepIds.push("buy");
    phase2.calls.push(buy);
    if (!(await send(phase2))) return fail("The CASHY buy failed. Your USDC is in your wallet.");
    return { ok: true, steps };
  } catch (e) {
    const active = steps.find((s) => s.status === "active");
    if (active) update(active.id, { status: "failed" });
    return fail(e instanceof Error ? e.message : "Something went wrong. Nothing more was sent.");
  }
}
