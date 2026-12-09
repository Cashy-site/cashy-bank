import { useEffect, useRef } from "react";
import { useConnect, useConnection, useConnectors, useDisconnect, useSwitchChain } from "wagmi";
import { base } from "wagmi/chains";
import { shortAddress } from "../lib/format";

export function ConnectButtons() {
  const connectors = useConnectors();
  const { mutate: connect, isPending, error, variables } = useConnect();
  // Hide duplicate generic "Injected" when a named browser wallet is detected.
  const list = connectors.filter((c, _i, all) => !(c.id === "injected" && all.some((o) => o.type === "injected" && o.id !== "injected")));
  return (
    <div className="connect">
      {list.map((c) => (
        <button key={c.uid} className="btn ghost wallet-option" disabled={isPending} onClick={() => connect({ connector: c, chainId: base.id })}>
          {isPending && variables?.connector === c ? "Connecting…" : c.id === "injected" ? "Browser wallet" : c.name}
        </button>
      ))}
      {error && <p className="err">{error.message.split("\n")[0]}</p>}
    </div>
  );
}

/** Wallet picker as a modal. Native <dialog>: Esc closes it and focus stays inside. */
export function ConnectModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { isConnected } = useConnection();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // Close once a wallet is connected.
  useEffect(() => {
    if (open && isConnected) onClose();
  }, [open, isConnected, onClose]);

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="connect-title"
      onClose={onClose}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself) closes it.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-body">
        <div className="modal-head">
          <h2 id="connect-title">Connect a wallet</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <p className="small muted">Based Bank only reads your balances. Nothing moves unless you sign it in your wallet.</p>
        {open && <ConnectButtons />}
      </div>
    </dialog>
  );
}

/** Header button: "Connect wallet" when disconnected, the short address (tap to disconnect) when connected. */
export function WalletButton({ onConnect }: { onConnect: () => void }) {
  const { address, isConnected } = useConnection();
  const { mutate: disconnect } = useDisconnect();
  if (!isConnected || !address) {
    return (
      <button className="btn small" onClick={onConnect}>
        Connect wallet
      </button>
    );
  }
  return (
    <button className="chip wallet-chip" onClick={() => disconnect()} title="Disconnect">
      <span className="sq" aria-hidden /> <span className="mono">{shortAddress(address)}</span>
    </button>
  );
}

export function SwitchToBase() {
  const { mutate, isPending } = useSwitchChain();
  return (
    <div className="panel warn">
      <p>Your wallet is on another network. Based Bank works on Base.</p>
      <button className="btn" disabled={isPending} onClick={() => mutate({ chainId: base.id })}>
        Switch to Base
      </button>
    </div>
  );
}
