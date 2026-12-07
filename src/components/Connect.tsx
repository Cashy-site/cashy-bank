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
        <button key={c.uid} className="btn" disabled={isPending} onClick={() => connect({ connector: c, chainId: base.id })}>
          {isPending && variables?.connector === c ? "Connecting…" : c.id === "injected" ? "Browser wallet" : c.name}
        </button>
      ))}
      {error && <p className="err">{error.message.split("\n")[0]}</p>}
    </div>
  );
}

export function WalletChip() {
  const { address, isConnected } = useConnection();
  const { mutate: disconnect } = useDisconnect();
  if (!isConnected || !address) return null;
  return (
    <button className="chip" onClick={() => disconnect()} title="Disconnect">
      <span className="sq" aria-hidden /> {shortAddress(address)}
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
