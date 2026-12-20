// Public security page (redesigned 2026-12-20).
//
// One request is followed inward through every check, then the page says who
// answers for what, how to keep reviewing it, what the software does in full,
// and what it does not claim. The words are in src/lib/securityPage.ts, with
// the rule they are written under: a claim here is one the code makes.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, ArrowRight, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { ResponsibilityBoard } from "@/components/marketing/ResponsibilityBoard";
import { ReviewLoop } from "@/components/marketing/ReviewLoop";
import { SecurityPlan } from "@/components/marketing/SecurityPlan";
import {
  ARCHITECTURE,
  BOUNDARIES,
  CREDENTIALS,
  GOVERNANCE,
  ISOLATION,
  JOURNEY,
  NOT_CLAIMED,
  type Item,
} from "@/lib/securityPage";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/security")({
  head: () => ({
    meta: [
      { title: "Security — AgentSwarms" },
      {
        name: "description",
        content:
          "How AgentSwarms protects your data, who answers for what between you, your infrastructure provider and AgentSwarms, and how to keep reviewing it. Self-hosted: your infrastructure, your keys, your data.",
      },
    ],
  }),
  component: SecurityPage,
});

const CONTROLS: { title: string; line: string; items: Item[] }[] = [
  { title: "Architecture", line: "Where your data is, and who can reach it.", items: ARCHITECTURE },
  {
    title: "Credentials",
    line: "What happens to the keys and tokens you paste in.",
    items: CREDENTIALS,
  },
  {
    title: "Isolation",
    line: "How one account's data is kept away from another's.",
    items: ISOLATION,
  },
  { title: "Governance", line: "What you can prove after the fact.", items: GOVERNANCE },
];

function Band({ id, ground, children }: { id: string; ground?: string; children: ReactNode }) {
  return (
    <section id={id} className={cn("relative scroll-mt-16 py-20 sm:py-28", ground)}>
      <div className="relative mx-auto max-w-7xl px-6 sm:px-10">{children}</div>
    </section>
  );
}

function BandTitle({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="max-w-3xl">
      <h2 className="text-balance font-display text-3xl font-semibold tracking-[-0.025em] sm:text-[2.75rem] sm:leading-[1.08]">
        {title}
      </h2>
      <p className="mt-4 text-lg leading-relaxed text-muted-foreground">{children}</p>
    </div>
  );
}

/** The six doors, one at a time, with the plan beside them following along. */
function Journey() {
  const [active, setActive] = useState(0);
  const steps = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    // A step is the current one while it crosses the middle of the window.
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.step));
        }
      },
      { rootMargin: "-48% 0px -48% 0px" },
    );
    for (const el of steps.current) if (el) seen.observe(el);
    return () => seen.disconnect();
  }, []);

  return (
    <div className="mt-12 grid gap-12 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] lg:gap-20">
      <div className="hidden lg:block">
        <div className="sec-paper sticky top-[max(5rem,calc(50vh-18rem))]">
          <SecurityPlan active={active} className="w-full max-w-[38rem]" />
        </div>
      </div>
      <ol className="lg:py-[14vh]">
        {JOURNEY.map((s, i) => (
          <li
            key={s.title}
            data-step={i}
            ref={(el) => {
              steps.current[i] = el;
            }}
            className={cn(
              "flex flex-col justify-center border-t border-border py-10 first:border-t-0 lg:min-h-[52vh] lg:border-t-0 lg:py-0",
            )}
          >
            <p
              className={cn(
                "text-sm font-semibold transition-colors duration-500",
                i === active ? "lg:text-primary" : "lg:text-muted-foreground",
                "text-primary",
              )}
            >
              {i + 1} of {JOURNEY.length}: {BOUNDARIES[s.ring]}
            </p>
            <h3 className="mt-3 text-balance font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              {s.title}
            </h3>
            <p className="mt-3 max-w-xl text-lg leading-relaxed text-muted-foreground">{s.body}</p>
            <p className="mt-5 max-w-xl overflow-x-auto rounded-lg border border-border bg-card px-4 py-3 font-mono text-[13px] leading-relaxed">
              {s.proof}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function SecurityPage() {
  return (
    <div className="landing-silk min-h-screen overflow-x-clip text-foreground">
      {/* No box of its own, so the bar still sticks to the page; it lends the
          bar the dark ground's colours. */}
      <div className="landing-band-ink sec-bar contents">
        <SiteHeader />
      </div>
      <main>
        {/* One dark ground for the opening and the walk inward, so the plan
            in the first screen is the plan the steps then follow. */}
        <div className="landing-band-ink relative -mt-[4.1rem] overflow-x-clip pt-[4.1rem]">
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-6 pb-12 pt-14 sm:px-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-10 lg:pt-10">
            <div>
              <p className="font-semibold text-primary">Security first</p>
              <h1 className="mt-4 text-balance font-display text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-6xl">
                Built so you do not have to take our word for it.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
                AgentSwarms runs on your infrastructure, under your keys, and no copy of your data
                comes to us. Six checks stand between a request and that data, each one inside the
                last.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button asChild size="lg">
                  <a href="#responsibility">
                    Who answers for what
                    <ArrowDown aria-hidden />
                  </a>
                </Button>
                <Button asChild size="lg" variant="outline" className="bg-transparent">
                  <a href="#limits">What we do not claim</a>
                </Button>
              </div>
            </div>
            <div className="sec-paper mx-auto w-full max-w-[34rem] lg:-my-6 lg:-mr-12 lg:ml-0 lg:w-[calc(100%+3rem)] lg:max-w-none xl:-mr-24 xl:w-[calc(100%+6rem)]">
              <SecurityPlan className="w-full" />
            </div>
          </div>
          <Band id="inside">
            <BandTitle title="Follow one question all the way in">
              Somebody opens a dashboard and asks an agent about last month. This is what happens to
              that request, in order, and what you would see if you looked.
            </BandTitle>
            <Journey />
          </Band>
        </div>

        <Band id="responsibility" ground="landing-band-plain">
          <BandTitle title="Security is shared between three of us">
            You, the provider your servers run on, and AgentSwarms each answer for a part of it. The
            line moves with how you host. Choose, and watch what changes hands, and what stays with
            you whatever you buy.
          </BandTitle>
          <ResponsibilityBoard />
        </Band>

        <Band id="review" ground="landing-band-tint">
          <BandTitle title="Secure is something you keep doing">
            People join, data grows, and attackers learn. Review your deployment against your
            provider&rsquo;s Well-Architected Framework, its security pillar first, on a date in the
            calendar and not after an incident. Learn, assess, improve, and go round again.
          </BandTitle>
          <ReviewLoop />
        </Band>

        <Band id="controls" ground="landing-band-plain">
          <BandTitle title="What the software does, in full">
            For the reviewer with a questionnaire. Each line here is something the code does today,
            and the source is there to check it against.
          </BandTitle>
          <div className="mt-12">
            {CONTROLS.map((g) => (
              <section
                key={g.title}
                className="grid gap-x-12 gap-y-6 border-t border-foreground/20 py-10 lg:grid-cols-[14rem_minmax(0,1fr)]"
              >
                <div className="self-start lg:sticky lg:top-24">
                  <h3 className="font-display text-2xl font-semibold tracking-tight">{g.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{g.line}</p>
                </div>
                <dl className="grid gap-x-12 gap-y-8 sm:grid-cols-2">
                  {g.items.map((i) => (
                    <div key={i.title}>
                      <dt className="font-semibold">{i.title}</dt>
                      <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                        {i.body}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </Band>

        <Band id="limits">
          <BandTitle title="What we do not claim">
            You should learn the limits from us and not from a surprise. A security page that
            overstates one thing is worth nothing on the rest.
          </BandTitle>
          <dl className="landing-panel mt-12 grid gap-x-12 gap-y-9 p-6 sm:grid-cols-2 sm:p-10">
            {NOT_CLAIMED.map((i) => (
              <div key={i.title}>
                <dt className="font-semibold">{i.title}</dt>
                <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{i.body}</dd>
              </div>
            ))}
          </dl>
        </Band>

        <Band id="report" ground="landing-cta">
          <div className="grid items-end gap-10 lg:grid-cols-[minmax(0,1fr)_auto]">
            <BandTitle title="Found something? Tell us first.">
              Please write to us in private and not in a public issue. Say what you did, what you
              expected and what happened; a small proof of concept helps. We acknowledge it, keep
              you informed while we look, and credit you when the fix ships, unless you would rather
              we did not.
            </BandTitle>
            <div className="flex flex-wrap gap-3">
              <Button asChild size="lg" className="bg-white text-slate-900 hover:bg-white/90">
                <a href="mailto:hello@agentswarms.fyi?subject=Security%20report">
                  <Mail aria-hidden />
                  Report a vulnerability
                </a>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="border-white/50 bg-transparent text-white hover:bg-white/10 hover:text-white"
              >
                <Link to="/docs/keys">
                  How the keys work
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            </div>
          </div>
        </Band>
      </main>
      <SiteFooter />
    </div>
  );
}
