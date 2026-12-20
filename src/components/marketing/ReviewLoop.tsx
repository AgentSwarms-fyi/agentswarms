import { useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CADENCE, FRAMEWORKS, REVIEW, reviewChecklist } from "@/lib/securityPage";

// The review that does not end (2026-12-20): four stations on one circle, and
// the work at the station you pick beside it. The last one points back to the
// first, on the drawing as in the list.

const R = 150;
const MID = 200;
/** Where each station sits: top, right, bottom, left. */
const SPOTS = [
  { left: "50%", top: `${((MID - R) / (MID * 2)) * 100}%` },
  { left: `${((MID + R) / (MID * 2)) * 100}%`, top: "50%" },
  { left: "50%", top: `${((MID + R) / (MID * 2)) * 100}%` },
  { left: `${((MID - R) / (MID * 2)) * 100}%`, top: "50%" },
];

/** The quarter circle from station `i` to the next, stopping short of both. */
function arc(i: number): string {
  const point = (deg: number) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return `${(MID + R * Math.cos(a)).toFixed(1)} ${(MID + R * Math.sin(a)).toFixed(1)}`;
  };
  return `M${point(i * 90 + 26)}A${R} ${R} 0 0 1 ${point(i * 90 + 64)}`;
}

export function ReviewLoop() {
  const [at, setAt] = useState(0);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const step = REVIEW[at];

  async function copy() {
    try {
      await navigator.clipboard.writeText(reviewChecklist());
      setCopied("yes");
    } catch {
      setCopied("no");
    }
    setTimeout(() => setCopied(null), 2500);
  }

  return (
    <>
      <div className="mt-12 grid items-center gap-10 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] lg:gap-16">
        <div className="relative mx-auto aspect-square w-full max-w-[25rem]">
          <svg viewBox={`0 0 ${MID * 2} ${MID * 2}`} className="size-full" aria-hidden>
            <defs>
              <marker
                id="review-arrow"
                viewBox="0 0 10 10"
                refX="6"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M1 1.5 7 5 1 8.5" className="fill-none stroke-primary" strokeWidth="1.8" />
              </marker>
            </defs>
            {REVIEW.map((r, i) => (
              <path
                key={r.id}
                d={arc(i)}
                className={cn("sec-arc fill-none stroke-primary", i === at && "sec-arc-on")}
                markerEnd="url(#review-arrow)"
              />
            ))}
          </svg>
          <p className="pointer-events-none absolute inset-0 m-auto flex h-24 w-40 flex-col items-center justify-center text-center">
            <span className="font-display text-xl font-semibold tracking-tight sm:text-2xl">
              Every quarter
            </span>
            <span className="mt-1 text-sm text-muted-foreground">then again</span>
          </p>
          <div role="tablist" aria-label="The review, step by step">
            {REVIEW.map((r, i) => (
              <button
                key={r.id}
                type="button"
                role="tab"
                id={`review-tab-${r.id}`}
                aria-selected={i === at}
                aria-controls="review-panel"
                onClick={() => setAt(i)}
                style={SPOTS[i]}
                className={cn(
                  "absolute -translate-x-1/2 -translate-y-1/2 rounded-full border px-4 py-2.5 text-sm font-semibold shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                  i === at
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-foreground hover:border-primary",
                )}
              >
                {r.name}
              </button>
            ))}
          </div>
        </div>

        <div id="review-panel" role="tabpanel" aria-labelledby={`review-tab-${step.id}`}>
          <h3 className="font-display text-3xl font-semibold tracking-tight">{step.name}</h3>
          <p className="mt-3 max-w-xl text-lg leading-relaxed text-muted-foreground">{step.line}</p>
          <ul className="mt-6 space-y-3">
            {step.tasks.map((t) => (
              <li key={t} className="flex gap-3 leading-relaxed">
                <span
                  aria-hidden
                  className="mt-1.5 size-4 shrink-0 rounded-[5px] border-2 border-primary/70"
                />
                {t}
              </li>
            ))}
          </ul>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Button type="button" onClick={copy}>
              {copied === "yes" ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied === "yes" ? "Copied" : "Copy the checklist"}
            </Button>
            <span className="text-sm text-muted-foreground" role="status">
              {copied === "no"
                ? "Your browser did not allow copying on this page."
                : "All four steps, to paste into whatever you track work in."}
            </span>
          </div>
        </div>
      </div>

      <dl className="mt-16 grid gap-x-8 gap-y-6 border-t border-primary/25 pt-8 sm:grid-cols-2 lg:grid-cols-5">
        {CADENCE.map((c) => (
          <div key={c.when}>
            <dt className="text-sm font-semibold">{c.when}</dt>
            <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{c.what}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="text-muted-foreground">The frameworks to review against:</span>
        {FRAMEWORKS.map((f) => (
          <a
            key={f.url}
            href={f.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
          >
            {f.name}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </a>
        ))}
      </p>
    </>
  );
}
