import { createConfig, http } from "wagmi";
import { base } from "wagmi/chains";
import { injected } from "wagmi/connectors/injected";
import { baseAccount } from "wagmi/connectors/baseAccount";
import { walletConnect } from "wagmi/connectors/walletConnect";

// Base only in v1. Arbitrum and Optimism join in v2 behind their flags. Never Ethereum mainnet.
export function makeWagmiConfig(walletConnectProjectId: string) {
  const connectors = [
    injected({ shimDisconnect: true }),
    baseAccount({ appName: "Based Bank · Cashy" }),
    ...(walletConnectProjectId
      ? [
          walletConnect({
            projectId: walletConnectProjectId,
            showQrModal: true,
            metadata: {
              name: "Based Bank",
              description: "Cashy's own interface for turning Base dust into CASHY.",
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
