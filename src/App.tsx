import { useEffect, useState } from "react";
import { useConnection } from "wagmi";
import { base } from "wagmi/chains";
import type { AppConfig, VaultRow } from "./lib/types";
import type { Preview } from "./lib/plan";
import type { Step } from "./lib/execute";
import type { WagmiConfig } from "./wagmi";
import { Shell } from "./components/Shell";
import { SwitchToBase, WalletChip } from "./components/Connect";
import { Lobby } from "./screens/Lobby";
import { Scan } from "./screens/Scan";
import { Vault } from "./screens/Vault";
import { PreviewScreen } from "./screens/Preview";
import { Execute } from "./screens/Execute";
import { Done } from "./screens/Done";
import { DEFAULT_DUST_THRESHOLD } from "./config/rules";

type Screen = "lobby" | "scan" | "vault" | "preview" | "execute" | "done";

export function App({ cfg, wagmiConfig }: { cfg: AppConfig; wagmiConfig: WagmiConfig }) {
  const { address, isConnected, chainId } = useConnection();
  const [screen, setScreen] = useState<Screen>("lobby");
  const [threshold, setThreshold] = useState<number>(DEFAULT_DUST_THRESHOLD);
  const [rows, setRows] = useState<VaultRow[]>([]);
  const [selected, setSelected] = useState<VaultRow[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [runMessage, setRunMessage] = useState<string | null>(null);

  // Disconnecting always goes back to the lobby.
  const current: Screen = !isConnected || !address ? "lobby" : screen;
  // Each screen starts at the top (phones keep the old scroll position otherwise).
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [current]);

  const wrongChain = isConnected && chainId !== base.id && current !== "lobby";

  return (
    <Shell right={<WalletChip />}>
      {cfg.quoteOnly && <div className="ribbon">Quote only mode: the full flow works, but no transaction is sent.</div>}
      {wrongChain && <SwitchToBase />}
      {current === "lobby" && <Lobby connected={isConnected} onStart={() => setScreen("scan")} />}
      {current === "scan" && address && (
        <Scan
          cfg={cfg}
          address={address}
          threshold={threshold}
          setThreshold={setThreshold}
          onScanned={(r) => {
            setRows(r);
            setScreen("vault");
          }}
        />
      )}
      {current === "vault" && (
        <Vault
          rows={rows}
          threshold={threshold}
          onBack={() => setScreen("scan")}
          onPreview={(sel) => {
            setSelected(sel);
            setPreview(null);
            setScreen("preview");
          }}
        />
      )}
      {current === "preview" && (
        <PreviewScreen
          cfg={cfg}
          rows={selected}
          preview={preview}
          setPreview={setPreview}
          onBack={() => setScreen("vault")}
          onSplit={(sel) => {
            setSelected(sel);
            setPreview(null);
          }}
          onSign={() => {
            setSteps([]);
            setRunMessage(null);
            setScreen("execute");
          }}
        />
      )}
      {current === "execute" && preview && address && (
        <Execute
          cfg={cfg}
          wagmiConfig={wagmiConfig}
          address={address}
          preview={preview}
          steps={steps}
          setSteps={setSteps}
          message={runMessage}
          onFinished={(ok, message) => {
            setRunMessage(message ?? null);
            if (ok) setScreen("done");
          }}
          onRescan={() => setScreen("scan")}
        />
      )}
      {current === "done" && address && <Done address={address} steps={steps} onAgain={() => setScreen("scan")} />}
    </Shell>
  );
}
