import { useCallback, useEffect, useState } from "react";
import { useConnection } from "wagmi";
import { base } from "wagmi/chains";
import type { AppConfig, VaultRow } from "./lib/types";
import type { Preview } from "./lib/plan";
import type { Step } from "./lib/execute";
import type { WagmiConfig } from "./wagmi";
import { Shell } from "./components/Shell";
import { ConnectModal, OtherNetworkNote, WalletButton } from "./components/Connect";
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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [scanAfterConnect, setScanAfterConnect] = useState(false);
  const closePicker = useCallback(() => setPickerOpen(false), []);

  // Disconnecting always goes back to the lobby.
  const current: Screen = !isConnected || !address ? "lobby" : screen;
  // Each screen starts at the top (phones keep the old scroll position otherwise).
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [current]);

  // "Scan my wallet" before connecting: open the picker, then go straight to the scan.
  useEffect(() => {
    if (scanAfterConnect && isConnected && address) {
      setScanAfterConnect(false);
      setScreen("scan");
    }
  }, [scanAfterConnect, isConnected, address]);
  // Closing the picker without connecting cancels that.
  useEffect(() => {
    if (!pickerOpen && !isConnected) setScanAfterConnect(false);
  }, [pickerOpen, isConnected]);

  const wrongChain = isConnected && chainId !== base.id && current !== "lobby";

  return (
    <Shell quoteOnly={cfg.quoteOnly} actions={<WalletButton onConnect={() => setPickerOpen(true)} />}>
      <ConnectModal open={pickerOpen} onClose={closePicker} />
      {current === "lobby" && (
        <Lobby
          onScan={() => {
            if (isConnected && address) setScreen("scan");
            else {
              setScanAfterConnect(true);
              setPickerOpen(true);
            }
          }}
        />
      )}
      {current !== "lobby" && (
        <div className="flow">
          {wrongChain && <OtherNetworkNote />}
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
        </div>
      )}
    </Shell>
  );
}
