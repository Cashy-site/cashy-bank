import type { CSSProperties } from "react";

/** Broom head position (where dust ends up and bills pop out), in SVG units. */
const HEAD = { x: 372, y: 488 };

const BILLS = [
  { x: 330, y: 430, dx: -40, delay: 0 },
  { x: 356, y: 410, dx: 10, delay: 1.3 },
  { x: 312, y: 452, dx: -70, delay: 2.6 },
];

const MOTES = [
  { x: 70, y: 486, r: 3, delay: 0 },
  { x: 118, y: 470, r: 2.5, delay: 0.7 },
  { x: 150, y: 494, r: 2, delay: 1.4 },
  { x: 96, y: 456, r: 2, delay: 2.1 },
  { x: 250, y: 498, r: 2.5, delay: 2.8 },
  { x: 40, y: 470, r: 2, delay: 3.5 },
];

const vars = (v: Record<string, string>) => v as CSSProperties;

/**
 * Hero stage: Cashy (the "point" pose from the Cashy character SVG, pointer wand removed)
 * sweeping dust with a broom held in his right fist. Dust drifts into the broom and green
 * "8453" bills pop up. All motion is CSS (see .stage-* in app.css) and stops under
 * prefers-reduced-motion. Decorative only: hidden from screen readers.
 */
export function CashyStage({ card = true }: { card?: boolean }) {
  return (
    <div className="stage" aria-hidden>
      <div className="stage-floor" />
      <div className="stage-top">
        <span className="squares">
          <span className="sq" />
          <span className="sq" />
          <span className="sq" />
        </span>
        <span className="stage-label">BASED CITY · BASED BANK</span>
      </div>
      {card && (
        <div className="stage-card">
          <span className="stage-card-label">EXAMPLE</span>
          <strong>
            <span className="nowrap">6 dust tokens →</span> <span className="nowrap">straight to $CASHY</span>
          </strong>
        </div>
      )}
      <svg className="stage-art" viewBox="0 0 400 520" overflow="visible">
        {/* Bills popping out behind Cashy, near the broom head. */}
        <g className="bills">
          {BILLS.map((b, i) => (
            <g key={i} className="bill" style={vars({ "--x": `${b.x}px`, "--y": `${b.y}px`, "--dx": `${b.dx}px`, "--delay": `${b.delay}s` })}>
              <rect x="-28" y="-16" width="56" height="32" rx="3" fill="#B3E198" stroke="#2F5A22" strokeWidth="2.5" />
              <text x="0" y="5" textAnchor="middle" fontFamily="Arial, sans-serif" fontWeight="700" fontSize="13" fill="#2F5A22">
                8453
              </text>
            </g>
          ))}
        </g>

        <ellipse cx="200" cy="500" rx="104" ry="11" fill="#000" opacity="0.18" />

        <g className="sway">
          <Body />
          <g className="swing">
            <Broom />
          </g>
          {/* Fist drawn over the broom handle so the handle sits in it. */}
          <circle cx="292" cy="262" r="26" fill="#9FD07F" stroke="#05050A" strokeWidth="5" />
        </g>

        {/* Dust drifting along the floor into the broom head. */}
        <g className="dust">
          {MOTES.map((m, i) => (
            <rect
              key={i}
              className="mote"
              x={m.x - m.r}
              y={m.y - m.r}
              width={m.r * 2}
              height={m.r * 2}
              style={vars({ "--dx": `${HEAD.x - m.x}px`, "--dy": `${HEAD.y - 4 - m.y}px`, "--delay": `${m.delay}s` })}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}

function Broom() {
  // Drawn pointing straight down from the fist, then tilted so the head rests on the floor.
  return (
    <g transform="translate(292 262) rotate(-20)">
      <path d="M0 -34 L0 196" stroke="#05050A" strokeWidth="11" strokeLinecap="round" />
      <path d="M0 -34 L0 196" stroke="#C98A3A" strokeWidth="6" strokeLinecap="round" />
      <rect x="-24" y="190" width="48" height="12" fill="#0000FF" stroke="#05050A" strokeWidth="4" />
      <path d="M-26 202 L26 202 L36 252 L-36 252 Z" fill="#F2CF1D" stroke="#05050A" strokeWidth="4" strokeLinejoin="round" />
      <path d="M-14 214 L-18 242 M0 214 L0 244 M14 214 L18 242" stroke="#B8930C" strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

function Body() {
  return (
    <g>
      {/* Legs and shoes */}
      <g stroke="#05050A" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M152 356 L146 468 L186 468 L196 360 Z" fill="#1B1B26" />
        <path d="M132 462 Q132 448 150 448 L188 448 Q194 466 192 486 L132 490 Q122 488 124 476 Z" fill="#0D0D14" />
        <path d="M130 486 L192 484" stroke="#F2CF1D" strokeWidth="3" />
        <path d="M156 456 L176 452 M158 464 L178 460" stroke="#E6E6FF" strokeWidth="3" />
        <path d="M204 360 L214 468 L254 468 L248 356 Z" fill="#1B1B26" />
        <path d="M212 448 L250 448 Q268 448 268 462 L276 476 Q278 488 268 490 L208 486 Q206 466 212 448 Z" fill="#0D0D14" />
        <path d="M208 484 L270 486" stroke="#F2CF1D" strokeWidth="3" />
        <path d="M224 452 L244 456 M222 460 L242 464" stroke="#E6E6FF" strokeWidth="3" />
      </g>

      {/* Jacket, tee, Base logo, lapels, zip, 8453 badge */}
      <path d="M126 214 Q200 196 274 214 L290 372 Q200 384 110 372 Z" fill="#17171F" stroke="#05050A" strokeWidth="5" strokeLinejoin="round" />
      <path d="M176 212 L224 212 L222 376 L178 376 Z" fill="#0000FF" stroke="#05050A" strokeWidth="4" />
      <circle cx="200" cy="262" r="15" fill="#fff" />
      <circle cx="200" cy="262" r="7" fill="#0000FF" />
      <path d="M176 212 L150 250 L166 262 L172 300" fill="none" stroke="#3A3A4A" strokeWidth="4" strokeLinecap="round" />
      <path d="M224 212 L250 250 L234 262 L228 300" fill="none" stroke="#3A3A4A" strokeWidth="4" strokeLinecap="round" />
      <path d="M174 300 L178 374 M226 300 L222 374" stroke="#C9CCD8" strokeWidth="3" strokeDasharray="4 4" />
      <g transform="rotate(-8 252 296)">
        <rect x="234" y="284" width="40" height="22" rx="4" fill="#E6E6FF" stroke="#05050A" strokeWidth="3" />
        <text x="254" y="300" textAnchor="middle" fontFamily="Arial, sans-serif" fontWeight="700" fontSize="13" fill="#05050A">
          8453
        </text>
      </g>

      {/* Arms: left hangs down, right reaches forward to hold the broom ("point" pose). */}
      <g stroke="#05050A" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M126 222 Q98 280 112 344 L140 342 Q134 290 152 236 Z" fill="#17171F" />
        <circle cx="126" cy="352" r="16" fill="#9FD07F" />
        <path d="M274 222 Q296 240 300 270 L268 282 Q262 256 250 240 Z" fill="#1F1F2A" />
      </g>

      {/* Neck */}
      <path d="M184 196 L184 214 L216 214 L216 196 Z" fill="#7FB862" stroke="#05050A" strokeWidth="4" />

      {/* Head: the banknote, sunglasses on, a small smile */}
      <g transform="rotate(-6 200 120)">
        <path d="M88 44 Q140 30 200 38 Q262 30 312 46 L314 192 Q200 204 86 192 Z" fill="#9FD07F" stroke="#2F5A22" strokeWidth="5" strokeLinejoin="round" />
        <path d="M102 58 Q200 46 298 60 L298 180 Q200 190 102 180 Z" fill="none" stroke="#5E9A45" strokeWidth="2.5" />
        <path d="M88 44 L120 40 L96 70 Z" fill="#C4E8AE" stroke="#2F5A22" strokeWidth="3" strokeLinejoin="round" />
        <text x="110" y="78" fontFamily="Arial, sans-serif" fontWeight="700" fontSize="15" fill="#2F5A22">
          8453
        </text>
        <text x="290" y="176" textAnchor="end" fontFamily="Arial, sans-serif" fontWeight="700" fontSize="15" fill="#2F5A22">
          8453
        </text>
        <circle cx="276" cy="80" r="14" fill="none" stroke="#5E9A45" strokeWidth="2" />
        <path d="M122 110 Q160 92 196 104 L204 104 Q240 92 280 110 L274 132 Q244 140 214 126 L186 126 Q156 140 128 132 Z" fill="#0B0B12" stroke="#05050A" strokeWidth="3" strokeLinejoin="round" />
        <path d="M140 108 L156 104 M224 104 L246 106" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".8" />
        <g fill="none" stroke="#05050A" strokeWidth="6" strokeLinecap="round">
          <path d="M164 164 Q204 176 240 150" />
          <path d="M236 144 L246 152" />
        </g>
      </g>
    </g>
  );
}
