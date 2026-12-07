import { Shell, Squares } from "../components/Shell";

/** Shown while BASED_BANK_LIVE=false. */
export function Closed() {
  return (
    <Shell>
      <section className="hero">
        <Squares />
        <h1>The Based Bank is not open yet</h1>
        <p className="lead">Digital banking for Base City citizens is coming soon. Opening news goes out on X first.</p>
        <a className="btn" href="https://cashy.world/base-city/">
          Back to Base City
        </a>
      </section>
    </Shell>
  );
}
