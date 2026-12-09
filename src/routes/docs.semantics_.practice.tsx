import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/semantics_/practice")({
  head: () => ({
    meta: [
      { title: "Sharing and certifying a model — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Practical advice for semantic models: sharing with row-level security, and certification, history and dependents.",
      },
      {
        property: "og:title",
        content: "Sharing and certifying a model — AgentSwarms Documentation",
      },
      { property: "og:description", content: "Access, certification, history and dependents." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/semantics/practice" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/semantics/practice" }],
  }),
  component: SemanticsPracticePage,
});

function SemanticsPracticePage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Sharing and certifying a model"
        description="Practical advice for semantic models: sharing with row-level security, and certification, history and dependents."
      />
      <P>
        Part of the <DocLink to="/docs/semantics">Semantic Layer</DocLink> guide. Running a model
        that other people rely on.
      </P>

      <H2 id="practice-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A saved model of your own: sharing, certifying and its history all start from one (
            <DocLink to="/docs/semantics/example">A semantic model, start to finish</DocLink>).
          </>,
          <>
            To share it, a super admin: grants are written under <strong>Admin → IAM</strong>, and
            the <C>{"{{user.<key>}}"}</C> values on that page&apos;s <strong>Attributes</strong>{" "}
            tab.
          </>,
          <>
            To certify it, its source reachable: <strong>Certify</strong> re-runs every check
            against the live table and refuses while one fails.
          </>,
        ]}
      />

      <H2 id="practice">Practical advice</H2>
      <UL>
        <li>
          <strong>Name for the business, not the schema.</strong> <C>net_revenue</C>, not{" "}
          <C>sum_amt_filtered</C>. The name is what people and agents select on.
        </li>
        <li>
          <strong>Write the exclusions into the description.</strong> "Excludes refunds and internal
          test accounts" prevents most of the arguments this layer exists to end.
        </li>
        <li>
          <strong>Start with the contested few.</strong> Five metrics everyone disputes are worth
          more than fifty nobody looks at.
        </li>
        <li>
          <strong>Declare dimensions deliberately.</strong> Every dimension you expose is a slice
          someone will screenshot — leave out the ones where the metric doesn't mean anything.
        </li>
        <li>
          <strong>Changing a definition changes history.</strong> Everything reading the metric
          moves with it. Announce it, and note the change in the description.
        </li>
      </UL>

      <H3 id="access">Access — sharing with row-level security</H3>
      <P>
        Metrics inherit access from the tables underneath them — a user who cannot read the source
        table cannot use a metric built on it. A superadmin can also <strong>share a model</strong>{" "}
        (grant type <em>Semantic model</em> in <DocLink to="/docs/iam">Access control</DocLink>):
        the grantee queries governed numbers computed over the <em>owner&apos;s</em> data, without
        access to the underlying tables. The grant can carry a <strong>row filter</strong>{" "}
        (dimension ∈ values, e.g. <C>region ∈ [EMEA]</C>) and a <strong>field mask</strong> — both
        enforced <em>inside the compiled SQL</em> at the one choke point every consumer uses
        (agents, the runner, BI refresh). A filter naming a dimension the model no longer has{" "}
        <strong>fails closed</strong>. And the restriction is disclosed everywhere: the grantee's
        editor, the runner's results and the agent's tool output all say the numbers are a scoped
        view — a restricted share must never pass for the global truth.
      </P>
      <P>
        A row-filter value can also be the <strong>attribute token</strong>{" "}
        <C>{"{{user.<key>}}"}</C> instead of a literal. It resolves at query time to the{" "}
        <em>calling viewer&apos;s</em> values for that key, set by an admin under{" "}
        <strong>Admin → IAM → Attributes</strong> — so one grant on a group,{" "}
        <C>{"region ∈ [{{user.region}}]"}</C>, scopes every member to their own region. A viewer
        whose account lacks the attribute is <strong>refused with the attribute named</strong> —
        never run unfiltered, never silently empty — and a malformed token is refused when the grant
        is written, using the same grammar the enforcer applies. The disclosure shows the{" "}
        <em>resolved</em> values, so a viewer always knows the scope they are actually seeing.
        Tokens resolve on <strong>every grant surface</strong> — semantic models, BI dashboards
        (stored results and live direct-query) and shared datasets — through the one shared
        resolver, so the same grant means the same rows wherever it is enforced.
      </P>

      <H3 id="certification">Certification, history and dependents</H3>
      <P>
        A model is <C>draft</C>, <C>certified</C> or <C>deprecated</C>. <strong>Certify</strong>{" "}
        re-runs the whole validation pipeline against the live backend and refuses if anything
        fails, then stamps who and when;{" "}
        <strong>editing a certified model&apos;s definition drops it back to draft</strong> (a
        database trigger, so no write path can carry a stale certificate). Agents see{" "}
        <C>[certified]</C> and <C>[DEPRECATED]</C> markers in their catalog. Every change to a saved
        model also snapshots the previous definition — the <strong>History &amp; usage</strong> tab
        shows a field-level diff per version, a restore (itself undoable), and everything that
        depends on the model: metric-backed widgets, agents and swarm nodes that allow-list it, and
        who it is shared with. Deleting a model warns with that list first.
      </P>

      <Shot
        src="/docs-shots/semantics/certify.png"
        alt="The SaaS Sales model's header: a green Validated badge, the status menu open on Draft with Certify and Deprecate below it, a Validate button and Save model"
        width={752}
        height={168}
        caption="The status menu beside Validate. Choosing Certify runs the validation again before it stamps the model; Validated here is the result of the last Validate."
      />

      <NextPrev current="/docs/semantics/practice" />
    </>
  );
}
