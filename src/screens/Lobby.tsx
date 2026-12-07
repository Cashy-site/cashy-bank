import { ConnectButtons } from "../components/Connect";
import { FeelWidget } from "../components/FeelWidget";
import { Squares } from "../components/Shell";
import { LastRun } from "./LastRun";

export function Lobby({ connected, onStart }: { connected: boolean; onStart: () => void }) {
  return (
    <>
      <section className="hero">
        <Squares />
        <h1>Turn your dust into CASHY</h1>
        <p className="lead">
          Small token balances on Base, gathered up and converted into CASHY in a few signatures. You sign everything in your own
          wallet. Nothing is held for you.
        </p>
        {connected ? (
          <button className="btn big" onClick={onStart}>
            Scan my wallet
          </button>
        ) : (
          <ConnectButtons />
        )}
      </section>
      <FeelWidget />
      <LastRun />
      <section className="how">
        <h2>
          <span className="sq" aria-hidden /> How it works
        </h2>
        <ol>
          <li>Scan: we list your small balances on Base and run safety checks on each token.</li>
          <li>Pick: safe tokens are ticked. Flagged tokens are blocked and can't be picked.</li>
          <li>Preview: see what you send, what you get, the Feel.cash trade fee, price impact and gas.</li>
          <li>Sign: approve the exact amount, swap, and CASHY lands in your wallet.</li>
        </ol>
      </section>
    </>
  );
}
