import type { ReactNode } from "react";
import { useTheme } from "../lib/theme";

export function Shell({
  children,
  actions,
  quoteOnly,
  onHome,
}: {
  children: ReactNode;
  actions?: ReactNode;
  quoteOnly?: boolean;
  /** The logo goes to the bank lobby (in the app, without reloading). */
  onHome?: () => void;
}) {
  const [theme, toggleTheme] = useTheme();
  return (
    <div className="shell">
      <header className="top">
        <a
          className="brand"
          href="/"
          aria-label="Based Bank by Cashy, home"
          onClick={(e) => {
            if (!onHome || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            onHome();
          }}
        >
          <span className="logo" aria-hidden />
          <span>
            <strong>Based Bank</strong>
            <small>by Cashy</small>
          </span>
        </a>
        <nav className="top-nav" aria-label="Cashy">
          <a href="https://cashy.world/based-city/">Based City</a>
          <a href="/security">Security</a>
          <a href="https://cashy.world/">cashy.world</a>
        </nav>
        <button
          className="theme-toggle"
          onClick={toggleTheme}
          aria-label={theme === "night" ? "Switch to day mode" : "Switch to night mode"}
          title={theme === "night" ? "Day mode" : "Night mode"}
        >
          {theme === "night" ? <SunIcon /> : <MoonIcon />}
        </button>
        {actions}
      </header>
      {quoteOnly && (
        <p className="mode-pill">
          <span className="dot" aria-hidden /> Preview mode: quotes only, no transaction is sent
        </p>
      )}
      <main>{children}</main>
      <footer className="foot">
        <p>
          Based Bank is Cashy's own interface. CASHY lives on{" "}
          <a href="https://feel.cash/cashy-6" target="_blank" rel="noreferrer">
            Feel.cash
          </a>
          .
        </p>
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
          <a href="https://cashy.world/based-city/">Based City</a>
          <a href="/security">Security &amp; contracts</a>
          <a href="https://github.com/Cashy-site/cashy-bank" target="_blank" rel="noreferrer">
            Source code
          </a>
          <a href="https://x.com/cashybase" target="_blank" rel="noreferrer">
            X
          </a>
        </p>
      </footer>
    </div>
  );
}

/** The three squares (blue, mid blue, green) used as a section marker. */
export function Squares({ n = 3 }: { n?: number }) {
  return (
    <span className="squares" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="sq" />
      ))}
    </span>
  );
}

const iconProps = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export const MoonIcon = () => (
  <svg {...iconProps}>
    <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />
  </svg>
);

export const SunIcon = () => (
  <svg {...iconProps}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);

export const LockIcon = () => (
  <svg {...iconProps} width={16} height={16}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

export const ShieldIcon = ({ size = 16 }: { size?: number }) => (
  <svg {...iconProps} width={size} height={size}>
    <path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

export const PlusIcon = () => (
  <svg {...iconProps} width={16} height={16}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
