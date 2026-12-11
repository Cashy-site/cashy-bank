import { createConfig, createConnector, http } from "wagmi";
import { base } from "wagmi/chains";
import { injected } from "wagmi/connectors/injected";
import { baseAccount } from "wagmi/connectors/baseAccount";
import { walletConnect } from "wagmi/connectors/walletConnect";

export const APP_NAME = "Based Bank by Cashy";

/**
 * Base Account, but connecting with a plain `eth_requestAccounts` (the stock connector sends
 * `wallet_connect`). After that it reuses the stock reconnect path: `eth_accounts` + listeners,
 * no chain switch, nothing to sign.
 */
function baseAccountPlain(params: Parameters<typeof baseAccount>[0]) {
  return createConnector((config) => {
    const inner = baseAccount(params)(config);
    return {
      ...inner,
      async connect(opts: Parameters<typeof inner.connect>[0] = {}) {
        if (!opts.isReconnecting) {
          const provider = await inner.getProvider();
          await provider.request({ method: "eth_requestAccounts" });
        }
        return inner.connect({ withCapabilities: opts.withCapabilities, isReconnecting: true } as Parameters<typeof inner.connect>[0]);
      },
    } as typeof inner;
  });
}

// Base only in v1. Arbitrum and Optimism join in v2 behind their flags. Never Ethereum mainnet.
// Wallet hygiene: connecting asks for accounts only (`eth_requestAccounts`). No chain switch, no
// signature and no approval happens until the user presses Sign on the preview.
export function makeWagmiConfig(walletConnectProjectId: string) {
  const connectors = [
    // shimDisconnect off: otherwise the injected connector opens a permissions request instead of eth_requestAccounts.
    injected({ shimDisconnect: false }),
    baseAccountPlain({ appName: APP_NAME }),
    ...(walletConnectProjectId
      ? [
          walletConnect({
            projectId: walletConnectProjectId,
            showQrModal: true,
            metadata: {
              name: APP_NAME,
              description: "Cashy's own interface for turning Base dust into CASHY. Non-custodial: you sign every step in your wallet.",
              url: "https://bank.cashy.world",
              icons: ["https://bank.cashy.world/cashy-icon.png"],
            },
          }),
        ]
      : []),
  ];
  return createConfig({
    chains: [base],
    connectors,
    transports: { [base.id]: http() },
  });
}

export type WagmiConfig = ReturnType<typeof makeWagmiConfig>;
