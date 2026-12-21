import { useState } from "react";
import { LayoutGroup, MotionConfig, motion } from "framer-motion";
import { Blocks, Server, UserRound, type LucideIcon } from "lucide-react";
import { Segmented } from "@/components/marketing/Segmented";
import { cn } from "@/lib/utils";
import {
  DUTIES,
  HOSTING,
  PARTIES,
  SHARED,
  dutyOwner,
  type Hosting,
  type Party,
} from "@/lib/securityPage";

// Who answers for what (2026-12-20). Each duty is one tile, and it sits under
// the party that answers for it. Choosing how you host moves the tiles that
// change hands, so the point is seen rather than read: your column never
// empties, whatever you buy.

const ICONS: Record<Party, LucideIcon> = {
  you: UserRound,
  provider: Server,
  agentswarms: Blocks,
};
const ORDER: Party[] = ["you", "provider", "agentswarms"];
const HOSTINGS = Object.keys(HOSTING) as Hosting[];

export function ResponsibilityBoard() {
  const [hosting, setHosting] = useState<Hosting>("managed");
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}>
      <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3">
        <Segmented
          label="How you host it"
          options={HOSTINGS.map((id) => ({ id, name: HOSTING[id].name }))}
          value={hosting}
          onChange={setHosting}
        />
        <p className="max-w-xl text-sm text-muted-foreground" aria-live="polite">
          {HOSTING[hosting].line}
        </p>
      </div>

      <LayoutGroup>
        <div className="mt-8 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          {ORDER.map((party) => {
            const duties = DUTIES.filter((d) => dutyOwner(d, hosting) === party);
            const Icon = ICONS[party];
            return (
              <motion.section
                layout
                key={party}
                aria-label={`${PARTIES[party].name}: ${duties.length} duties`}
                className={cn(
                  "rounded-2xl border p-5 sm:p-6",
                  party === "you"
                    ? "border-primary/40 bg-[color-mix(in_oklab,var(--primary)_9%,var(--card))] sm:col-span-2 lg:col-span-1"
                    : "border-border bg-card",
                )}
              >
                <motion.header layout="position" className="flex items-start gap-3">
                  <Icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0">
                    <h3 className="font-display text-xl font-semibold tracking-tight">
                      {PARTIES[party].name}
                    </h3>
                    <p className="mt-1 text-sm text-muted-foreground">{PARTIES[party].line}</p>
                  </div>
                </motion.header>
                <ul className={cn("mt-4", party === "you" && "grid gap-x-8 sm:grid-cols-2")}>
                  {duties.map((d) => (
                    <motion.li
                      layout
                      layoutId={d.id}
                      key={d.id}
                      className="border-t border-border py-3"
                    >
                      <p className="text-sm font-semibold">{d.name}</p>
                      <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
                        {d.body}
                      </p>
                    </motion.li>
                  ))}
                  {duties.length === 0 ? (
                    <li className="border-t border-border pt-3 text-sm leading-relaxed text-muted-foreground">
                      On your own servers there is nobody here. This part is yours as well.
                    </li>
                  ) : null}
                </ul>
              </motion.section>
            );
          })}
        </div>
      </LayoutGroup>

      <h3 className="mt-16 font-display text-2xl font-semibold tracking-tight">
        Some of it takes all three
      </h3>
      <p className="mt-2 max-w-2xl text-muted-foreground">
        These are never finished by one party. Where one of the three leaves its part out, the other
        two do not cover for it.
      </p>
      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead>
            <tr className="border-b border-foreground/25">
              <th className="w-32 py-3 pr-4 font-medium text-muted-foreground">Together</th>
              {ORDER.map((p) => (
                <th key={p} className="py-3 pr-6 font-semibold">
                  {PARTIES[p].name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SHARED.map((row) => (
              <tr key={row.name} className="border-b border-border align-top">
                <th scope="row" className="py-4 pr-4 font-semibold">
                  {row.name}
                </th>
                {ORDER.map((p) => (
                  <td key={p} className="py-4 pr-6 leading-relaxed text-muted-foreground">
                    {row[p]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </MotionConfig>
  );
}
