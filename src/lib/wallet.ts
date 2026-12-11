// WalletPort backed by wagmi. Everything is signed in the user's own wallet.
import { erc20Abi } from "viem";
import {
  getCapabilities,
  getConnection,
  readContract,
  sendCalls,
  sendTransaction,
  switchChain,
  waitForCallsStatus,
  waitForTransactionReceipt,
} from "wagmi/actions";
import { base } from "wagmi/chains";
import type { WagmiConfig } from "../wagmi";
import type { Call, WalletPort } from "./execute";
import type { Hex } from "./types";

export function wagmiWallet(config: WagmiConfig, account: Hex): WalletPort {
  // The only place Based Bank asks the wallet to change network: right before the first
  // transaction, after the user pressed Sign. Never on page load or on connect.
  const ensureBase = async () => {
    if (getConnection(config).chainId !== base.id) await switchChain(config, { chainId: base.id });
  };
  return {
    account,
    async supportsBatch() {
      try {
        const caps = (await getCapabilities(config, { account, chainId: base.id })) as Record<string, { status?: string } | undefined> & {
          atomic?: { status?: string };
          atomicBatch?: { supported?: boolean };
        };
        const atomic = caps.atomic?.status;
        return atomic === "supported" || atomic === "ready" || caps.atomicBatch?.supported === true;
      } catch {
        return false;
      }
    },
    async send(call: Call) {
      await ensureBase();
      const hash = await sendTransaction(config, { account, chainId: base.id, to: call.to, data: call.data, value: call.value });
      const receipt = await waitForTransactionReceipt(config, { hash, chainId: base.id });
      return { hash, ok: receipt.status === "success" };
    },
    async sendBatch(calls: Call[]) {
      await ensureBase();
      const { id } = await sendCalls(config, {
        account,
        chainId: base.id,
        calls: calls.map((c) => ({ to: c.to, data: c.data, value: c.value })),
        forceAtomic: true,
      });
      const res = await waitForCallsStatus(config, { id, timeout: 180_000 });
      const hashes = (res.receipts ?? []).map((r) => r.transactionHash as Hex);
      return { hashes, ok: res.status === "success" };
    },
    allowance: (token, spender) =>
      readContract(config, { chainId: base.id, address: token, abi: erc20Abi, functionName: "allowance", args: [account, spender] }),
    balanceOf: (token) => readContract(config, { chainId: base.id, address: token, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
  };
}
