import { createFileRoute } from "@tanstack/react-router";
import {
  Callout,
  DocLink,
  DocsHeader,
  H2,
  NextPrev,
  P,
  Shot,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/agents_/guardrails")({
  head: () => ({
    meta: [
      { title: "Agent Builder · Guardrails — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The checks an agent's input and output pass through: a safety level, personal data, profanity, input and output filters, hallucination and citation checks, turn and rate limits, an approval threshold, and allowed and restricted topics.",
      },
      { property: "og:title", content: "Agent Builder · Guardrails — AgentSwarms Documentation" },
      { property: "og:description", content: "Safety, personal data, filters, limits and topics." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/agents/guardrails" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/agents/guardrails" }],
  }),
  component: AgentsGuardrailsPage,
});

function AgentsGuardrailsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Build"
        title="Agent Builder · Guardrails"
        description="The checks an agent's input and output pass through: a safety level, personal data, profanity, input and output filters, hallucination and citation checks, turn and rate limits, an approval threshold, and allowed and restricted topics."
      />
      <P>
        Part of the <DocLink to="/docs/agents">Agent Builder</DocLink> guide. The policies
        themselves, and what each detector finds, are in{" "}
        <DocLink to="/docs/guardrails">Guardrails &amp; PII</DocLink>.
      </P>

      {/* ── GUARDRAILS ── */}
      <H2 id="guardrails">Tab 5 — Guardrails</H2>
      <P>
        Full detail in <DocLink to="/docs/guardrails">Guardrails &amp; PII</DocLink>. The fields on
        this tab, with their real defaults:
      </P>
      <Table
        headers={["Field", "Default", "Range / values"]}
        rows={[
          ["Safety level", "off", "off / low / medium / high"],
          ["Personal data (PII)", "off", "off / redact / block"],
          ["Applies to", "both", "input / output / both"],
          ["Block profanity", "off", "on / off"],
          ["Enable input filtering", "off", "on / off"],
          ["Max input length", "4000", "100 – 100,000 characters"],
          ["Blocked input patterns", "empty", "one regex per line"],
          ["Enable output filtering", "off", "on / off"],
          ["Hallucination detection", "off", "on / off"],
          ["Citation check", "off", "on / off"],
          ["Custom output filter prompt", "empty", "free text"],
          ["Max turns / conversation", "50", "1 – 500"],
          ["Rate limit", "20 / min", "1 – 1000"],
          ["Require approval above", "0 (disabled)", "tokens"],
          ["Allowed topics", "empty", "one per line"],
          ["Restricted topics", "empty", "one per line"],
        ]}
      />
      <Callout kind="warn" title="Four of these are saved, not enforced">
        <strong>Max turns / conversation</strong>, <strong>Rate limit</strong>,{" "}
        <strong>Require approval above</strong> and the <strong>custom output filter prompt</strong>{" "}
        are kept on the agent for future enforcement, but nothing reads them yet: an agent with a
        rate limit of 5 a minute still answers the sixth request. The tab says so in its own panel,
        under <em>Saved but not yet enforced</em>. For a limit that holds today, use a spend cap in{" "}
        <DocLink to="/docs/budgets">Budgets &amp; cost</DocLink> or a gateway key&apos;s rate limit
        in <DocLink to="/docs/gateway">AI Gateway</DocLink>.
      </Callout>
      <Shot
        src="/docs-shots/agents/guardrails.jpg"
        alt="The Guardrails tab of the Create agent form: a panel saying guardrails are enforced on the server, which settings are actively enforced and which are saved but not yet enforced, then Content safety with the safety level and the personal data setting"
        width={524}
        height={442}
        caption="Build → Agent Builder → New agent → Guardrails. The panel at the top says which settings act today."
      />
      <Callout kind="info">
        Every guardrail ships <strong>off</strong>. A new agent has no filtering at all until you
        turn something on — fine for a private experiment, not fine for anything you embed publicly.
      </Callout>

      <NextPrev current="/docs/agents/guardrails" />
    </>
  );
}
