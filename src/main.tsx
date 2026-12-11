import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { loadConfig } from "./lib/api";
import { makeWagmiConfig } from "./wagmi";
import { App } from "./App";
import { Closed } from "./screens/Closed";
import "@fontsource-variable/inter-tight";
import "@fontsource-variable/jetbrains-mono";
import "./styles/app.css";

const root = createRoot(document.getElementById("root")!);

loadConfig().then((cfg) => {
  if (!cfg.live) {
    root.render(<StrictMode><Closed /></StrictMode>);
    return;
  }
  const wagmiConfig = makeWagmiConfig(cfg.walletConnectProjectId);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });
  root.render(
    <StrictMode>
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <App cfg={cfg} wagmiConfig={wagmiConfig} />
        </QueryClientProvider>
      </WagmiProvider>
    </StrictMode>,
  );
});
