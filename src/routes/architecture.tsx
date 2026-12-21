// How it is deployed, for the infrastructure reviewer (redesigned 2026-12-20).
//
// The question is "what will this put on my network, what will it talk to, and
// what happens when something breaks", asked before any pilot. So the page opens
// on the highly available design with a switch to break it, walks through its
// parts, and then gives the lists a firewall and a backup plan need. Its words
// are in src/lib/architecturePage.ts; the drawing is inline SVG, so it stays
// sharp at any size and cannot rot into a picture of an older design.
import { useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { SilkBackdrop } from "@/components/marketing/SilkBackdrop";
import { Segmented } from "@/components/marketing/Segmented";
import { useCurrentStep } from "@/components/marketing/useCurrentStep";
import { ZonesPlan } from "@/components/marketing/ZonesPlan";
import {
  EGRESS,
  EVENTS,
  PARTS,
  PLACES,
  SAME_PARTS,
  SCALE,
  STATE,
  type Event,
  type Note,
} from "@/lib/architecturePage";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/architecture")({
  head: () => ({
    meta: [
      { title: "Architecture — AgentSwarms" },
      {
        name: "description",
        content:
          "How AgentSwarms is deployed: two of everything across two zones on AWS, what happens when a machine or a zone is lost, and the same parts on one server or Kubernetes. Every outbound call, every limit, and what to back up.",
      },
    ],
  }),
  component: ArchitecturePage,
});

function Band({ id, ground, children }: { id: string; ground?: string; children: ReactNode }) {
  return (
    <section id={id} className={cn("relative scroll-mt-16 py-20 sm:py-28", ground)}>
      <div className="relative mx-auto max-w-7xl px-6 sm:px-10">{children}</div>
    </section>
  );
}

function BandTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="max-w-3xl">
      <h2 className="text-balance font-display text-3xl font-semibold tracking-[-0.025em] sm:text-[2.75rem] sm:leading-[1.08]">
        {title}
      </h2>
      {children ? (
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground">{children}</p>
      ) : null}
    </div>
  );
}

/** The design with its switch: break it, and read what carries it. */
function Opening() {
  const [event, setEvent] = useState<Event>("running");
  const now = EVENTS.find((e) => e.id === event) ?? EVENTS[0];
  return (
    <div className="mx-auto grid max-w-7xl gap-10 px-6 pb-16 pt-14 sm:px-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:gap-12 lg:pb-24">
      <div className="lg:pt-6">
        <p className="font-semibold text-primary">Architecture</p>
        <h1 className="mt-4 text-balance font-display text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-6xl">
          Two of everything. Go on, break one.
        </h1>
        <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
          This is the highly available design our Terraform builds on AWS. Take a machine or a whole
          zone away from it and see where the work goes.
        </p>
        <Segmented
          label="What happens to it"
          columns={2}
          className="mt-8 sm:rounded-2xl lg:grid lg:w-full lg:max-w-md lg:grid-cols-2 lg:rounded-2xl"
          options={EVENTS}
          value={event}
          onChange={setEvent}
        />
        <div aria-live="polite" className="mt-7 max-w-xl lg:min-h-[11rem]">
          <h2 className="font-display text-2xl font-semibold tracking-tight">{now.title}</h2>
          <p className="mt-2 text-lg leading-relaxed text-muted-foreground">{now.body}</p>
        </div>
      </div>
      <div className="sec-paper self-start lg:-mr-8 xl:-mr-16">
        <ZonesPlan event={event} className="w-full" />
      </div>
    </div>
  );
}

/** Its parts, in the order a request meets them, with the drawing following. */
function Walk() {
  const { current, stepRef } = useCurrentStep();
  return (
    <div className="mt-12 grid gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-20">
      <div className="hidden lg:block">
        <div className="sec-paper sticky top-[max(6rem,calc(50vh-17rem))]">
          <ZonesPlan focus={PARTS[current].id} className="w-full max-w-[40rem]" />
        </div>
      </div>
      <ol className="lg:py-[12vh]">
        {PARTS.map((p, i) => (
          <li
            key={p.id}
            ref={stepRef(i)}
            className="flex flex-col justify-center border-t border-border py-10 first:border-t-0 lg:min-h-[52vh] lg:border-t-0 lg:py-0"
          >
            <h3 className="text-balance font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              {p.title}
            </h3>
            <p className="mt-3 max-w-xl text-lg leading-relaxed text-muted-foreground">{p.body}</p>
            <p className="mt-4 max-w-xl border-l-2 border-primary pl-4 text-sm leading-relaxed">
              {p.made}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Register({ title, line, items }: { title: string; line: string; items: Note[] }) {
  return (
    <section className="grid gap-x-12 gap-y-6 border-t border-foreground/20 py-10 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <div className="self-start lg:sticky lg:top-24">
        <h3 className="font-display text-2xl font-semibold tracking-tight">{title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{line}</p>
      </div>
      <dl className="grid gap-x-12 gap-y-8 sm:grid-cols-2">
        {items.map((i) => (
          <div key={i.title}>
            <dt className="font-semibold">{i.title}</dt>
            <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{i.body}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ArchitecturePage() {
  return (
    <div className="landing-silk relative isolate min-h-screen overflow-x-clip text-foreground">
      <SilkBackdrop />
      <SiteHeader over />
      <main className="relative z-10">
        <div className="relative overflow-x-clip pt-[4.75rem] sm:pt-24">
          <Opening />
          <Band id="parts">
            <BandTitle title="What each part is for">
              In the order a request meets them, with what stands there on AWS.
            </BandTitle>
            <Walk />
          </Band>
        </div>

        <Band id="elsewhere" ground="landing-band-plain">
          <BandTitle title="The same parts, wherever you run it">
            The least it needs is one container and one Supabase project. Nothing about the app
            changes when you add the second of everything.
          </BandTitle>
          <div className="mt-10 overflow-x-auto">
            <table className="w-full min-w-[46rem] text-left">
              <thead>
                <tr className="border-b border-foreground/25">
                  <th className="w-44 py-3 pr-6 text-sm font-medium text-muted-foreground">Part</th>
                  {PLACES.map((p) => (
                    <th key={p} className="py-3 pr-8 font-display text-lg font-semibold">
                      {p}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SAME_PARTS.map((row) => (
                  <tr key={row.part} className="border-b border-border align-top">
                    <th scope="row" className="py-4 pr-6 font-semibold">
                      {row.part}
                    </th>
                    {row.by.map((b, i) => (
                      <td
                        key={PLACES[i]}
                        className={cn(
                          "py-4 pr-8 leading-relaxed",
                          i === 1 ? "text-foreground" : "text-muted-foreground",
                        )}
                      >
                        {b}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild>
              <Link to="/docs/self-hosting/aws">
                The AWS guide <ArrowRight aria-hidden />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/docs/self-hosting">One server</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/docs/self-hosting/kubernetes">Kubernetes</Link>
            </Button>
          </div>
        </Band>

        <Band id="details">
          <BandTitle title="For the firewall, the capacity plan and the backups">
            Every way out, what is bounded and by what, and what has to survive.
          </BandTitle>
          <div className="landing-panel mt-12 px-6 sm:px-10 [&>section:first-child]:border-t-0">
            <Register
              title="Ways out"
              line="Every outbound destination, and nothing else."
              items={EGRESS}
            />
            <Register
              title="Limits"
              line="What is bounded, and by what. Every number and the setting that changes it is in docs/SCALE_AND_LIMITS.md."
              items={SCALE}
            />
            <Register
              title="What to back up"
              line="What has to survive, and what is safe to lose."
              items={STATE}
            />
          </div>
        </Band>

        <Band id="next" ground="landing-cta">
          <div className="grid items-end gap-10 lg:grid-cols-[minmax(0,1fr)_auto]">
            <BandTitle title="See who may reach it, next">
              The security page follows one request through every check between the front door and
              your data, and says which part of it is yours.
            </BandTitle>
            <div className="flex flex-wrap gap-3">
              <Button asChild size="lg" className="bg-white text-slate-900 hover:bg-white/90">
                <Link to="/security">
                  Security, step by step <ArrowRight aria-hidden />
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-white/50 bg-transparent text-white hover:bg-white/10 hover:text-white"
              >
                <Link to="/license">Licensing</Link>
              </Button>
            </div>
          </div>
        </Band>
      </main>
      <SiteFooter />
    </div>
  );
}
