import { useQuery } from "@tanstack/react-query";
import { loadFeel } from "../lib/api";
import { bps } from "../lib/format";
import { CashyStage } from "../components/CashyStage";
import { FeelWidget } from "../components/FeelWidget";
import { LockIcon, PlusIcon, ShieldIcon } from "../components/Shell";
import { LastRun } from "./LastRun";

export function Lobby({ onScan }: { onScan: () => void }) {
  // Same query key as the stats widget, so this is one request.
  const { data: feel } = useQuery({ queryKey: ["feel"], queryFn: loadFeel, refetchInterval: 60_000, staleTime: 30_000 });
  const fee = feel?.marketFeeBps ? `${bps(feel.marketFeeBps)} trade fee` : "trade fee";

  return (
    <>
      <section className="hero split">
        <div className="hero-copy">
          <p className="eyebrow">DUST → $CASHY · BUILT ON BASE</p>
          <h1>Turn forgotten dust into $CASHY.</h1>
          <p className="lead">
            Those $0.43 leftovers you never touch: Based Bank finds them on Base, filters out the scams and converts the rest into CASHY
            in a few signatures. You sign everything in your own wallet.
          </p>
          <div className="hero-actions">
            <button className="btn" onClick={onScan}>
              Scan my wallet
            </button>
            <a className="btn ghost" href="#how">
              How it works
            </a>
          </div>
          <ul className="trust">
            <li>
              <LockIcon /> Non-custodial
            </li>
            <li>
              <ShieldIcon /> Scam tokens blocked
            </li>
            <li>
              <PlusIcon /> Exact-amount approvals
            </li>
          </ul>
        </div>
        <CashyStage />
      </section>

      <FeelWidget />
      <LastRun />

      <section className="how" id="how" aria-labelledby="how-title">
        <h2 id="how-title">Three steps. All in your wallet.</h2>
        <ol className="how-cards">
          <li className="card">
            <span className="num">01</span>
            <h3>Scan</h3>
            <p>Pick a threshold ($0.50, $1 or $1.50). We list every token on Base worth less than that.</p>
          </li>
          <li className="card">
            <span className="num">02</span>
            <h3>Filter</h3>
            <p>Honeypots, lookalikes and taxed tokens are blocked and flagged. Dust not worth the gas stays unticked.</p>
          </li>
          <li className="card">
            <span className="num">03</span>
            <h3>Convert</h3>
            <p>See the {fee}, price impact and gas up front. Sign, and the CASHY lands in your wallet.</p>
          </li>
        </ol>

        <div className="safety">
          <div>
            <h3 className="safety-title">
              <ShieldIcon size={24} /> Based Bank can't take anything.
            </h3>
            <p>
              It has no access to your wallet and holds no funds. It can't withdraw, move or freeze anything. It only prepares the
              transactions; your wallet shows each one, and nothing happens unless you sign it.
            </p>
          </div>
          <div>
            <p className="eyebrow">YOUR WALLET ONLY ASKS FOR</p>
            <ul className="asks">
              <li>An approval for the exact amount of each dust token. Never unlimited.</li>
              <li>The swap of that dust into CASHY, sent straight to your own wallet.</li>
            </ul>
            <p className="small muted">If any site asks for an unlimited approval or access to all your tokens in our name, it isn't us.</p>
          </div>
        </div>
      </section>
    </>
  );
}
