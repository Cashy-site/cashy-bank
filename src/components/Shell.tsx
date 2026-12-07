import type { ReactNode } from "react";

export function Shell({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="shell">
      <header className="top">
        <a className="brand" href="https://cashy.world/base-city/" aria-label="Back to Base City">
          <span className="sq" aria-hidden />
          <span>
            <strong>Based Bank</strong>
            <small>Base City</small>
          </span>
        </a>
        {right}
      </header>
      <p className="notice">
        Based Bank is Cashy's own interface. CASHY lives on{" "}
        <a href="https://feel.cash/cashy-6" target="_blank" rel="noreferrer">
          Feel.cash
        </a>
        .
      </p>
      <main>{children}</main>
      <footer className="foot">
        <p>
          We block tokens that fail our safety checks. No filter catches everything; only convert tokens you recognise.
        </p>
        <p>
          Non-custodial: you sign every step in your own wallet, and approvals are for the exact amount only. Cashy is a meme coin.
          Fees are shared with holders in stock; this is not a promised return. Cashy is not affiliated with Nvidia, Coinbase, Base or
          Feel.cash.
        </p>
        <p className="foot-links">
          <a href="https://cashy.world/">cashy.world</a>
          <a href="https://cashy.world/base-city/">Base City</a>
          <a href="https://x.com/cashybase" target="_blank" rel="noreferrer">
            X
          </a>
        </p>
      </footer>
    </div>
  );
}

export function Squares({ n = 3 }: { n?: number }) {
  return (
    <span className="squares" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="sq" />
      ))}
    </span>
  );
}
