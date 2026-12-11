import { useCallback, useEffect, useRef, useState } from "react";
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
import { DEFAULT_DUST_THRESHOLD, DUST_THRESHOLDS } from "./config/rules";
import { clearRunState, loadSavedRun, loadSelection, saveThreshold } from "./lib/session";

type Screen = "lobby" | "scan" | "vault" | "preview" | "execute" | "done";

// Each screen has its own URL, so a refresh or a shared deep link lands in the right place.
// public/_redirects serves index.html for these paths.
const PATHS: Record<Screen, string> = { lobby: "/", scan: "/scan", vault: "/vault", preview: "/preview", execute: "/execute", done: "/done" };
const screenFromPath = (p: string): Screen =>
  (Object.entries(PATHS).find(([, path]) => path !== "/" && (p === path || p === `${path}/`))?.[0] as Screen | undefined) ?? "lobby";

/** After a refresh: rescan (read-only), then return to this screen with the saved selection. */
type Resume = { to: "vault" | "preview"; picked: string[] | null } | null;

export function App({ cfg, wagmiConfig }: { cfg: AppConfig; wagmiConfig: WagmiConfig }) {
  const { address, isConnected, chainId, status } = useConnection();
  const saved = useRef(loadSelection());
  // The screen the URL asked for, waiting for the wallet to reconnect (or for the user to connect).
  const [pending, setPending] = useState<Screen | null>(() => {
    const s = screenFromPath(window.location.pathname);
    return s === "lobby" ? null : s;
  });
  const [screen, setScreen] = useState<Screen>("lobby");
  const [threshold, setThresholdState] = useState<number>(() => {
    const t = saved.current?.threshold;
    return t !== undefined && (DUST_THRESHOLDS as readonly number[]).includes(t) ? t : DEFAULT_DUST_THRESHOLD;
  });
  const setThreshold = useCallback((t: number) => {
    setThresholdState(t);
    saveThreshold(t);
  }, []);
  const [rows, setRows] = useState<VaultRow[]>([]);
  const [selected, setSelected] = useState<VaultRow[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [runMessage, setRunMessage] = useState<string | null>(null);
  const [restoredRun, setRestoredRun] = useState(false);
  const [resume, setResume] = useState<Resume>(null);
  const [vaultPicked, setVaultPicked] = useState<string[] | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [scanAfterConnect, setScanAfterConnect] = useState(false);
  const closePicker = useCallback(() => setPickerOpen(false), []);

  const reconnecting = status === "reconnecting" || status === "connecting";
  // Disconnecting always goes back to the lobby.
  const current: Screen = !isConnected || !address ? "lobby" : screen;

  // Keep the URL in step with the screen (replace, so Back still leaves the app as before).
  useEffect(() => {
    if (pending) return;
    if (window.location.pathname !== PATHS[current]) window.history.replaceState(null, "", PATHS[current]);
  }, [current, pending]);

  // Each screen starts at the top (phones keep the old scroll position otherwise).
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [current]);

  // Resume the screen from the URL once a wallet is connected. Never sends anything by itself.
  useEffect(() => {
    if (!pending || !isConnected || !address) return;
    const target = pending;
    setPending(null);
    if (target === "execute" || target === "done") {
      const run = loadSavedRun();
      if (run) {
        setSteps(run.steps.map((s) => ({ ...s })));
        setRunMessage(run.message);
        setRestoredRun(true);
        setScreen(target === "done" && run.finished ? "done" : "execute");
        return;
      }
      setScreen("scan");
      return;
    }
    if (target === "vault" || target === "preview") setResume({ to: target, picked: saved.current?.picked ?? null });
    setScreen("scan");
  }, [pending, isConnected, address]);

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
  const startOver = () => {
    clearRunState();
    setRestoredRun(false);
    setResume(null);
    setScreen("scan");
  };

  return (
    <Shell quoteOnly={cfg.quoteOnly} actions={<WalletButton onConnect={() => setPickerOpen(true)} />}>
      <ConnectModal open={pickerOpen} onClose={closePicker} />
      {current === "lobby" && reconnecting && pending && (
        <section className="panel">
          <p className="muted">Reconnecting your wallet…</p>
        </section>
      )}
      {current === "lobby" && !(reconnecting && pending) && (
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
              autoRun={resume !== null}
              onScanned={(r) => {
                setRows(r);
                if (resume) {
                  const pickedSet = resume.picked ? new Set(resume.picked) : null;
                  const sel = r.filter((x) => x.tier !== "blocked" && (x.status === "safe" || x.status === "not-worth-it") && (pickedSet ? pickedSet.has(x.address) : x.checked));
                  setVaultPicked(resume.picked);
                  setResume(null);
                  if (resume.to === "preview" && sel.length) {
                    setSelected(sel);
                    setPreview(null);
                    setScreen("preview");
                    return;
                  }
                } else {
                  setVaultPicked(null);
                }
                setScreen("vault");
              }}
            />
          )}
          {current === "vault" && (
            <Vault
              rows={rows}
              threshold={threshold}
              initialPicked={vaultPicked}
              onBack={() => setScreen("scan")}
              onPreview={(sel) => {
                setSelected(sel);
                setVaultPicked(sel.map((r) => r.address));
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
                setRestoredRun(false);
                setScreen("execute");
              }}
            />
          )}
          {current === "execute" && address && (preview || restoredRun) && (
            <Execute
              cfg={cfg}
              wagmiConfig={wagmiConfig}
              address={address}
              preview={restoredRun ? null : preview}
              restored={restoredRun}
              steps={steps}
              setSteps={setSteps}
              message={runMessage}
              onFinished={(ok, message) => {
                setRunMessage(message ?? null);
                if (ok) setScreen("done");
              }}
              onRescan={startOver}
              onDone={() => setScreen("done")}
            />
          )}
          {current === "done" && address && <Done address={address} steps={steps} onAgain={startOver} />}
        </div>
      )}
    </Shell>
  );
}
