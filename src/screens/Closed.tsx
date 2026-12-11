import { Shell } from "../components/Shell";
import { CashyStage } from "../components/CashyStage";

/** Shown while BASED_BANK_LIVE=false. */
export function Closed() {
  return (
    <Shell>
      <section className="hero split">
        <div className="hero-copy">
          <p className="eyebrow">BASED CITY · BASED BANK</p>
          <h1>The Based Bank is not open yet.</h1>
          <p className="lead">Digital banking for Based City citizens is coming soon. Opening news goes out on X first.</p>
          <div className="hero-actions">
            <a className="btn" href="https://cashy.world/based-city/">
              Back to Based City
            </a>
          </div>
        </div>
        <CashyStage card={false} />
      </section>
    </Shell>
  );
}
