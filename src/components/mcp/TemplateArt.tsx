// A drawing of what each MCP Builder template makes, for its Start row
// (2026-12-17), so no two tiles share a picture. Plain shapes in the theme's
// colours, as the other Start drawings (src/components/list/StartRow.tsx).
import { CodeArt } from "@/components/list/StartRow";

const LINK = { fill: "none", stroke: "var(--muted-foreground)", strokeOpacity: 0.45 } as const;

/** A REST call on the left, typed tools on the right. */
function HttpApi() {
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      <rect
        x="6"
        y="18"
        width="34"
        height="28"
        rx="4"
        fill="var(--card)"
        className="stroke-border"
      />
      <text
        x="23"
        y="37"
        textAnchor="middle"
        className="fill-primary font-mono"
        fontSize="14"
        fontWeight="600"
      >
        {"{ }"}
      </text>
      <path d="M40 32 C 50 32, 50 16, 60 16 M40 32 H 60 M40 32 C 50 32, 50 48, 60 48" {...LINK} />
      {[10, 26, 42].map((y) => (
        <g key={y}>
          <rect
            x="60"
            y={y}
            width="30"
            height="12"
            rx="3"
            className="fill-primary/15 stroke-primary/50"
          />
          <rect x="65" y={y + 5} width="16" height="2.5" rx="1" className="fill-primary/70" />
        </g>
      ))}
    </svg>
  );
}

/** Documents, searched. */
function Knowledge() {
  return (
    <svg viewBox="0 0 96 64" className="h-full w-full" aria-hidden>
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect
            x={14 + i * 8}
            y={8 + i * 5}
            width="30"
            height="38"
            rx="3"
            fill="var(--card)"
            className="stroke-border"
          />
          {[0, 1, 2, 3].map((l) => (
            <rect
              key={l}
              x={19 + i * 8}
              y={16 + i * 5 + l * 6}
              width={l === 0 ? 14 : 20}
              height="2.5"
              rx="1"
              className={l === 0 ? "fill-primary/60" : "fill-muted-foreground/30"}
            />
          ))}
        </g>
      ))}
      <circle
        cx="68"
        cy="38"
        r="11"
        fill="var(--card)"
        className="stroke-primary"
        strokeWidth="3"
      />
      <path d="M76 46 L86 56" className="stroke-primary" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

/** The drawing for one template in src/lib/mcpTemplates.ts. */
export function McpTemplateArt({ id }: { id: string }) {
  if (id === "http-api") return <HttpApi />;
  if (id === "knowledge") return <Knowledge />;
  return <CodeArt />;
}
