// The landing page's backdrop (2026-12-17): folds of silk sweeping across
// the page, behind everything, as the public site's front page has. Drawn
// rather than shipped as a photo, so it is a few hundred bytes, needs no
// download, and follows the theme: its colours are the --silk-* custom
// properties set on `.landing-silk` in styles.css, pale in light and nearly
// black in dark. Each fold is a wide blurred shadow under a narrower
// blurred sheen, which is what reads as cloth.
const FOLDS: { d: string; w: number; dy: number }[] = [
  { d: "M1720 -260 C 1420 40, 1260 190, 960 250 S 300 410, -120 560", w: 170, dy: 30 },
  { d: "M1720 -100 C 1320 200, 1110 350, 720 420 S 120 600, -120 900", w: 230, dy: 38 },
  { d: "M1720 110 C 1360 330, 1160 470, 820 560 S 220 760, -120 1060", w: 200, dy: 34 },
  { d: "M1680 390 C 1420 520, 1260 650, 1010 770 S 520 990, 300 1120", w: 180, dy: 30 },
  { d: "M880 -120 C 1010 140, 1260 250, 1720 300", w: 120, dy: 22 },
];

export function SilkBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <svg
        className="h-full w-full"
        viewBox="0 0 1600 1000"
        preserveAspectRatio="xMidYMid slice"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <filter id="silk-shadow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="28" />
          </filter>
          <filter id="silk-sheen" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="14" />
          </filter>
          <radialGradient id="silk-vignette" cx="35%" cy="30%" r="85%">
            <stop offset="55%" style={{ stopColor: "var(--silk-edge)", stopOpacity: 0 }} />
            <stop offset="100%" style={{ stopColor: "var(--silk-edge)" }} />
          </radialGradient>
        </defs>
        <rect width="1600" height="1000" fill="var(--silk-base)" />
        {FOLDS.map((f) => (
          <g key={f.d} fill="none" strokeLinecap="round">
            <path
              d={f.d}
              stroke="var(--silk-lo)"
              strokeWidth={f.w}
              filter="url(#silk-shadow)"
              transform={`translate(0 ${f.dy})`}
            />
            <path
              d={f.d}
              stroke="var(--silk-hi)"
              strokeWidth={f.w * 0.42}
              filter="url(#silk-sheen)"
            />
          </g>
        ))}
        <rect width="1600" height="1000" fill="url(#silk-vignette)" />
      </svg>
    </div>
  );
}
