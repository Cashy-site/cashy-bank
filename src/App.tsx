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
import { clearRunState, loadSavedRun, loadSelection, savePicked, saveThreshold } from "./lib/session";

type Screen = "lobby" | "scan" | "vault" | "preview" | "execute" | "done";

// Each screen has its own URL, so a refresh, a deep link or the browser's back/forward lands in the
// right place. public/_redirects serves the app for these paths; anything else gets the 404 page.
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
  const [autoScan, setAutoScan] = useState(false);
  const [vaultPicked, setVaultPicked] = useState<string[] | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [scanAfterConnect, setScanAfterConnect] = useState(false);
  const closePicker = useCallback(() => setPickerOpen(false), []);
  // True from Sign until the run ends: Back can't leave the progress screen meanwhile.
  const runActive = useRef(false);
  // The last screen change came from the browser's back/forward (so the URL is already right).
  const fromPop = useRef(false);

  const reconnecting = status === "reconnecting" || status === "connecting";
  // Disconnecting always goes back to the lobby.
  const current: Screen = !isConnected || !address ? "lobby" : screen;

  // Keep the URL in step with the screen. Moving forward pushes a history entry, so the browser's
  // Back button walks back through the screens.
  useEffect(() => {
    if (pending) return;
    const want = PATHS[current];
    if (window.location.pathname === want) {
      fromPop.current = false;
      return;
    }
    if (fromPop.current || current === "lobby") window.history.replaceState(null, "", want);
    else window.history.pushState(null, "", want);
    fromPop.current = false;
  }, [current, pending]);

  // Each screen starts at the top (phones keep the old scroll position otherwise).
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [current]);

  /** Opens a saved run read-only (statuses rebuilt from the chain). Never sends anything. */
  const openSavedRun = useCallback((wantDone: boolean): Screen | null => {
    const run = loadSavedRun();
    if (!run) return null;
    setSteps(run.steps.map((s) => ({ ...s })));
    setRunMessage(run.message);
    setRestoredRun(true);
    return wantDone && run.finished ? "done" : "execute";
  }, []);

  // Browser back/forward between screens.
  useEffect(() => {
    const onPop = () => {
      const target = screenFromPath(window.location.pathname);
      if (runActive.current) {
        // A run is waiting on the wallet: stay on the progress screen.
        window.history.pushState(null, "", PATHS.execute);
        return;
      }
      fromPop.current = true;
      let next: Screen = target;
      if (target === "vault" && !rows.length) next = "scan";
      if (target === "preview") {
        if (selected.length) setPreview(null);
        else next = rows.length ? "vault" : "scan";
      }
      // Coming back to the progress screen only ever shows it; it never starts a run again.
      if (target === "execute" || target === "done") next = openSavedRun(target === "done") ?? "scan";
      setScreen(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [rows.length, selected.length, openSavedRun]);

  // Resume the screen from the URL once a wallet is connected. Never sends anything by itself.
  useEffect(() => {
    if (!pending || !isConnected || !address) return;
    const target = pending;
    setPending(null);
    fromPop.current = true; // replace, don't push: the URL is where the user already is
    if (target === "execute" || target === "done") {
      setScreen(openSavedRun(target === "done") ?? "scan");
      return;
    }
    if (target === "vault" || target === "preview") setResume({ to: target, picked: saved.current?.picked ?? null });
    setScreen("scan");
  }, [pending, isConnected, address, openSavedRun]);

  // Another account in the wallet: everything shown belonged to the old one, so start again.
  const lastAddress = useRef(address);
  useEffect(() => {
    const prev = lastAddress.current;
    lastAddress.current = address;
    if (!prev || !address || prev === address) return;
    runActive.current = false;
    clearRunState();
    savePicked(threshold, []);
    saved.current = null;
    setRows([]);
    setSelected([]);
    setPreview(null);
    setSteps([]);
    setRunMessage(null);
    setRestoredRun(false);
    setResume(null);
    setVaultPicked(null);
    setAutoScan(false);
    setScreen((s) => (s === "lobby" ? "lobby" : "scan"));
  }, [address, threshold]);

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
  /** After a run (or to pick up what's left): scan again straight away so converted tokens drop out. */
  const startOver = () => {
    runActive.current = false;
    clearRunState();
    setRestoredRun(false);
    setResume(null);
    setRows([]);
    setSelected([]);
    setPreview(null);
    setVaultPicked(null);
    setAutoScan(true);
    setScreen("scan");
  };
  const goHome = () => {
    if (runActive.current) return;
    setScreen("lobby");
  };

  return (
    <Shell quoteOnly={cfg.quoteOnly} onHome={goHome} actions={<WalletButton onConnect={() => setPickerOpen(true)} />}>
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
              key={address}
              cfg={cfg}
              address={address}
              threshold={threshold}
              setThreshold={setThreshold}
              autoRun={resume !== null || autoScan}
              onScanned={(r) => {
                setRows(r);
                setAutoScan(false);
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
                runActive.current = true;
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
                runActive.current = false;
                setRunMessage(message ?? null);
                if (ok) setScreen("done");
              }}
              onRescan={startOver}
              onBackToPreview={() => {
                setPreview(null);
                setScreen("preview");
              }}
              onDone={() => setScreen("done")}
            />
          )}
          {current === "execute" && address && !preview && !restoredRun && (
            <section className="panel">
              <p>Nothing is running in this tab.</p>
              <button className="btn" onClick={startOver}>
                Scan my wallet
              </button>
            </section>
          )}
          {current === "done" && address && <Done address={address} steps={steps} onAgain={startOver} />}
        </div>
      )}
    </Shell>
  );
}
