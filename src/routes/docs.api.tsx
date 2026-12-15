import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/api")({
  head: () => ({
    meta: [
      { title: "API & webhooks — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "The POST /api/swarm/run contract: request and response bodies, every status code, idempotency semantics, scopes, and verifying signed webhook callbacks.",
      },
      { property: "og:title", content: "API & webhooks — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Trigger runs from your systems and get signed callbacks.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/api" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/api" }],
  }),
  component: ApiPage,
});

function ApiPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Integrate & ship"
        title="API & webhooks"
        description="Run a swarm, a notebook or an ML model from your own code. POST /api/swarm/run in full: scoped keys, idempotent retries, and signed callbacks for anything slower than a request; the notebook and ML endpoints are summarised at the end."
      />

      <H2 id="api-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            A swarm that works when you run it on the canvas. See{" "}
            <DocLink to="/docs/swarms/running" hash="running">
              Running and observing
            </DocLink>
            .
          </>,
          <>
            Somewhere to keep a secret: the key is shown once, and your code reads it from an
            environment variable or a secret store.
          </>,
          <>
            For a swarm with an approval node, or one slower than a request can wait for: an HTTPS
            endpoint of yours to receive the result. See{" "}
            <DocLink to="/docs/api" hash="webhooks">
              Webhook callbacks
            </DocLink>
            .
          </>,
        ]}
      />

      <H2 id="api-quickstart">Run a swarm from your code</H2>
      <Steps
        items={[
          {
            title: "Create a key",
            body: (
              <>
                On the swarm&apos;s canvas, select <strong>Deploy</strong>, then on{" "}
                <strong>API keys</strong> enter a name and select <strong>Create</strong>. The first
                key publishes the current graph. Copy the key, which starts <C>sk_swarm_</C>; it is
                not shown again.
              </>
            ),
          },
          {
            title: "Call it",
            body: (
              <>
                <C>POST /api/swarm/run</C> with the key as a bearer token and the swarm&apos;s input
                as JSON; <strong>Copy curl</strong> in the dialog gives the exact command. Send an{" "}
                <C>Idempotency-Key</C> so that a retry returns the first result instead of running
                again.
              </>
            ),
          },
          {
            title: "Choose to wait, or to be called back",
            body: (
              <>
                A short swarm can answer in the response. For anything longer, or with an approval,
                send <C>{`"async": true`}</C> and a <C>callback_url</C>, and check the
                callback&apos;s signature when it arrives.
              </>
            ),
          },
          {
            title: "Read the run",
            body: (
              <>
                Every run the key starts is on <strong>Monitoring → Swarm traces</strong>, named
                after the swarm with <C>(api)</C>; see{" "}
                <DocLink to="/docs/api" hash="observability">
                  Seeing what happened
                </DocLink>
                .
              </>
            ),
          },
        ]}
      />

      {/* ── KEYS ── */}
      <H2 id="keys">API keys</H2>
      <P>
        Create one from the swarm's <strong>Deploy</strong> dialog. Keys look like <C>sk_swarm_…</C>{" "}
        and the secret is shown <strong>once</strong> — it is stored hashed and cannot be recovered,
        only rotated. The dialog's fields (name, expiry, Reject approvals) are listed in{" "}
        <DocLink to="/docs/swarms/running" hash="deploy-key-fields">
          API key fields
        </DocLink>
        .
      </P>

      <Shot
        src="/docs-shots/swarms/api-key.png"
        alt="The API keys tab of a swarm's Deploy dialog: Create an API key with Name, Expires 90 days, Reject approvals switched on and a Create button, then an Example request card with a curl command to /api/swarm/run and a Copy curl button"
        width={622}
        height={298}
        caption="The API keys tab of Deploy. The example request is filled in for this install; the key itself replaces sk_swarm_… and is shown once, when you press Create."
      />
      <P>Each request is checked in this order, and the first check that fails answers:</P>
      <Table
        headers={["Check", "Fails with", "Notes"]}
        rows={[
          [
            "A bearer token is present",
            "401 Missing API key",
            <>
              The header is <C key="h">Authorization: Bearer sk_swarm_…</C>.
            </>,
          ],
          [
            "The key exists",
            "401 Invalid or disabled API key",
            "Revoke deletes the key, so a revoked key is simply unknown from the next request on.",
          ],
          [
            "The key is enabled",
            "401 Invalid or disabled API key",
            "Audited as key_disabled, so a disabled key still in use shows in the Audit log.",
          ],
          [
            "The key has not expired",
            "403 This API key has expired.",
            "Expiry is chosen when the key is made: 30 days, 90 days (the default), 1 year or never. Audited as key_expired.",
          ],
          [
            <>
              The key may <C key="r">run</C>
            </>,
            "403 This API key is not allowed to run swarms.",
            <>
              Keys from the Deploy dialog have the <C key="r2">run</C> scope. The only other scope
              the database accepts, <C key="rr">read_runs</C>, opens no endpoint yet, so a key
              holding only that is refused here.
            </>,
          ],
          [
            "Rate and concurrency",
            "429",
            <>
              See{" "}
              <DocLink to="/docs/api" hash="limits">
                Limits
              </DocLink>
              .
            </>,
          ],
          [
            "Spend",
            "402",
            <>
              See <DocLink to="/docs/budgets">Budgets</DocLink>.
            </>,
          ],
        ]}
      />
      <P>
        A key also carries a <strong>webhook signing secret</strong> (<C>whsec_…</C>), shown once
        beside the key, which signs its callbacks. A key can hold a default callback URL, but the
        Deploy dialog has no field for one, so send <C>callback_url</C> with each asynchronous
        request. Each request stamps the key&apos;s last use and the calling IP.{" "}
        <strong>Rotate</strong> makes a replacement and leaves the old key working until you revoke
        it, so callers can move over without downtime.
      </P>

      {/* ── PUBLISHING ── */}
      <H2 id="publishing">Which version your key runs</H2>
      <P>
        The canvas edits a <strong>draft</strong>. API keys and schedules run the{" "}
        <strong>published</strong> snapshot, so saving a half-finished edit cannot change what your
        integration receives. Creating a swarm's first key or schedule publishes the current graph
        automatically — a new deployment is never pointed at nothing.
      </P>
      <P>
        After that, rolling out a change is deliberate: edit and save on the canvas, then press{" "}
        <strong>Publish</strong> in the Deploy dialog. Until you do, the dialog shows{" "}
        <strong>Draft ahead</strong> and deployed callers keep getting the previous version.
        Publishing pins whatever is <em>saved</em>, so save before you publish — the dialog says so
        if the canvas has unsaved edits.
      </P>
      <Table
        headers={["State", "What deployed runs execute"]}
        rows={[
          ["Published", "The pinned snapshot, which currently matches the canvas."],
          [
            "Draft ahead",
            "The pinned snapshot. Your canvas changes are NOT live until you publish.",
          ],
          [
            "Serving the live canvas",
            "The draft itself — every save is immediately live. Only happens on swarms deployed before publishing existed, or if you press Unpin.",
          ],
        ]}
      />
      <P>
        <strong>Unpin</strong> is available if you want the old behaviour, where saves reach
        production immediately. Sub-swarms follow the same rule: an Execute Swarm node inside a
        headless run executes the child's published graph, not its draft.
      </P>

      {/* ── REQUEST ── */}
      <H2 id="request">POST /api/swarm/run</H2>
      <H3 id="req-headers">Headers</H3>
      <Table
        headers={["Header", "Required", "Notes"]}
        rows={[
          [<C key="a">Authorization: Bearer sk_swarm_…</C>, "Yes", "—"],
          [<C key="b">Content-Type: application/json</C>, "Yes", "—"],
          [
            <C key="c">Idempotency-Key</C>,
            "No",
            "Client-chosen. Makes a retry return the original result instead of re-running.",
          ],
        ]}
      />

      <H3 id="req-body">Request body</H3>
      <Table
        headers={["Field", "Type", "Purpose"]}
        rows={[
          [<C key="a">input</C>, "string", "The free-text input for the swarm's input node."],
          [
            <C key="b">inputs</C>,
            "object",
            "For a swarm whose input node declares a typed form: one key per field name.",
          ],
          [
            <C key="c">history</C>,
            "{role, content}[]",
            <>
              Prior turns (<C key="u">user</C> / <C key="v">assistant</C>). This is what turns a
              swarm into a multi-turn chatbot.
            </>,
          ],
          [
            <C key="d">async</C>,
            "boolean",
            "true returns immediately and delivers the result to the callback.",
          ],
          [
            <C key="e">callback_url</C>,
            "url",
            "Overrides the key's default callback for this run.",
          ],
        ]}
      />

      <H3 id="sync-or-async">Which one should you call?</H3>
      <P>
        The run timeout decides it. A synchronous call holds the connection until the swarm finishes
        or the ceiling is hit — <strong>ten minutes</strong> by default (<C>SWARM_RUN_TIMEOUT_MS</C>
        ). Anything that could approach that wants <C>async: true</C>, because the alternative is an
        HTTP client giving up on work that is still running and will still complete, charging you
        for a result nobody collects.
      </P>
      <Table
        headers={["Call it", "When", "Because"]}
        rows={[
          [
            <strong key="a">Synchronously</strong>,
            "A single agent or a short graph, called from something that can wait — a backend handler, a script, a cron job.",
            "You get the output in the response and there is no callback endpoint to build, verify or keep online.",
          ],
          [
            <strong key="b">Asynchronously</strong>,
            "Multi-step graphs, anything with retrieval over large sources, anything with an approval node, and anything called from a request a user is waiting on.",
            "The connection is not held open for minutes, and a swarm parked at an approval may not finish for hours or days — no synchronous call survives that.",
          ],
        ]}
      />
      <Callout kind="warn" title="An approval node ends the call, not the run">
        With <strong>Reject approvals</strong> on (the default), a run that reaches an approval node
        ends there as an error. With it off, the run parks and waits for a person, and your caller
        is answered at once, synchronously or by callback, with <C>status: suspended</C> and the run
        id. The text waiting for approval is never sent, and neither is what the run produces after
        the decision: read that on Swarm traces. See{" "}
        <DocLink to="/docs/api" hash="approvals">
          Runs that hit an approval node
        </DocLink>
        .
      </Callout>
      <P>
        Both forms accept <C>Idempotency-Key</C>, and retrying with the same key returns the
        original run instead of starting a second one. Use it on anything a network retry might
        duplicate — the sync example above does, because a timed-out request that the caller retries
        is the exact case it exists for.
      </P>

      <H3 id="req-sync">Synchronous run</H3>
      <Code lang="bash">{`curl -X POST https://your-instance.example.com/api/swarm/run \\
  -H "Authorization: Bearer $AGENTSWARMS_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-48213-summary" \\
  -d '{
        "input": "Summarise ticket 48213 and suggest a reply",
        "inputs": { "priority": "high" }
      }'`}</Code>
      <Code lang="200 response">{`{
  "output": "The customer reports a faulty hinge …",
  "runId": "5f1c0f0e-…"
}`}</Code>
      <P>
        A run that fails answers <C>400</C> with the error and the run id, so you can open the
        failed run. With <strong>Reject approvals</strong> on, the key&apos;s default, a run that
        reaches an approval step fails like this:
      </P>
      <Code lang="400 response">{`{
  "error": "Stopped at human-approval step \\"Refund check\\": this run has nobody to approve it. That is the safe default. …",
  "runId": "5f1c0f0e-…"
}`}</Code>
      <P>
        With it off, the run parks and the call answers <C>202</C>:
      </P>
      <Code lang="202 response">{`{
  "status": "suspended",
  "runId": "5f1c0f0e-…",
  "error": "The run is parked at an approval step, waiting for a person's decision. …"
}`}</Code>

      <H3 id="req-async">Asynchronous run</H3>
      <Code lang="bash">{`curl -X POST https://your-instance.example.com/api/swarm/run \\
  -H "Authorization: Bearer $AGENTSWARMS_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
        "input": "Produce the weekly summary",
        "async": true,
        "callback_url": "https://api.example.com/hooks/agentswarms"
      }'`}</Code>
      <Code lang="202 response">{`{
  "accepted": true,
  "callback_url": "https://api.example.com/hooks/agentswarms"
}`}</Code>
      <P>
        Use async for anything that takes longer than a request should — a long graph, an approval
        gate, a large document. The 202 carries no run id: the run id arrives in the callback.
        Without a <C>callback_url</C> in the request or on the key, the call is refused with{" "}
        <C>400</C> before anything runs.
      </P>

      {/* ── STATUS CODES ── */}
      <H2 id="status">Status codes</H2>
      <P>
        Every answer is JSON. A refusal carries an <C>error</C> string that says what was wrong.
      </P>
      <Table
        headers={["Code", "Meaning", "Body", "What to do"]}
        rows={[
          ["200", "The run finished (sync)", "output, runId", "Read output."],
          [
            "202",
            "Accepted (async)",
            "accepted, callback_url",
            "Wait for the callback; it carries the run id.",
          ],
          [
            "202",
            "The run parked at an approval step (sync)",
            "status: suspended, runId, error",
            "A person decides it in Pending approvals; read the outcome on Swarm traces.",
          ],
          [
            "400",
            "The run failed (sync)",
            "error, runId",
            "Open the run to see which node failed. A retry with the same Idempotency-Key runs again.",
          ],
          ["400", "async: true with no callback URL", "error", "Send callback_url. Nothing ran."],
          [
            "401",
            "No key, an unknown or revoked key, or a disabled one",
            "error",
            "Check the key; do not retry blindly.",
          ],
          [
            "402",
            <>
              A monthly spend cap is reached, or spend could not be checked and the server refuses
              what it cannot check (<C key="f">BUDGET_FAIL_CLOSED</C>)
            </>,
            "error",
            <>
              The error says whose budget: yours or your team&apos;s. Retry after the month turns or
              the cap is raised; see{" "}
              <DocLink key="b" to="/docs/budgets">
                Budgets
              </DocLink>
              .
            </>,
          ],
          [
            "403",
            "The key has expired, or may not run swarms",
            "error",
            "Make a new key in the Deploy dialog.",
          ],
          ["404", "Swarm not found", "error", "The key's swarm was deleted."],
          [
            "409",
            "A run with this Idempotency-Key is still in progress",
            "error",
            "Back off and retry; do not start a second run.",
          ],
          [
            "422",
            "Idempotency-Key reused with a different body",
            "error",
            "A client bug — either reuse the exact body or use a new key.",
          ],
          [
            "429",
            "Too many requests this minute, or too many runs at once",
            "error",
            "Slow down; for the second, retry when a run finishes.",
          ],
          [
            "503",
            "A stored idempotent result could not be opened",
            "error",
            "The run is not repeated: its stored result could not be opened, and the error says why.",
          ],
        ]}
      />

      {/* ── IDEMPOTENCY ── */}
      <H2 id="idempotency">Idempotency</H2>
      <P>
        Send an <C>Idempotency-Key</C> and a retry with the same key returns the original result
        instead of running the swarm again.
      </P>
      <Callout kind="why">
        Networks fail after the server has already done the work. Without idempotency, your retry
        logic plus the platform's willingness to run means one customer event can trigger three
        model runs — three times the cost and three conflicting outputs. Derive the key from the
        thing you are processing (<C>order-48213-summary</C>), never from a random value per
        attempt, or every retry is a fresh run.
      </Callout>
      <Table
        headers={["Situation", "Result"]}
        rows={[
          ["Same key, same body, first call finished", "200 with the original stored response"],
          ["Same key, same body, first call still running", "409 — do not start a second run"],
          [
            "Same key, DIFFERENT body",
            "422 — rejected loudly rather than returning a mismatched result",
          ],
        ]}
      />
      <P>Idempotency records are kept for a bounded window and then purged.</P>

      {/* ── LIMITS ── */}
      <H2 id="limits">Limits</H2>
      <Table
        headers={["Limit", "Purpose"]}
        rows={[
          [
            "Rate limit",
            <>
              <strong key="r">30</strong> requests per key per minute → 429 (
              <C key="rv">SWARM_RUN_RATE_LIMIT_PER_MIN</C>).
            </>,
          ],
          [
            "Concurrency",
            <>
              <strong key="c">5</strong> simultaneous runs per key (
              <C key="cv">SWARM_RUN_MAX_CONCURRENT</C>) — the one protecting your provider quota.
            </>,
          ],
          [
            "Run timeout",
            <>
              <strong key="t">10 minutes</strong> wall-clock (<C key="tv">SWARM_RUN_TIMEOUT_MS</C>),
              so a looping graph cannot run forever. This is what decides synchronous versus
              asynchronous.
            </>,
          ],
          [
            "Budget cap",
            <>
              Spend ceiling per key → 402. See{" "}
              <DocLink key="b" to="/docs/budgets">
                Budgets
              </DocLink>
              .
            </>,
          ],
        ]}
      />
      <Callout kind="info" title="These limits hold across every instance">
        Rate limits and concurrency slots are counted in Postgres, not in each app process, so the
        number configured is the number enforced however many instances sit behind your load
        balancer. If the database is briefly unreachable an instance falls back to counting locally
        and logs that it has — the limit weakens for that moment rather than disappearing.
      </Callout>

      {/* ── WEBHOOKS ── */}
      <H2 id="webhooks">Webhook callbacks</H2>
      <P>
        An asynchronous run is delivered once, as a POST of this JSON to the callback URL, when it
        finishes, fails or parks:
      </P>
      <Code lang="callback body">{`{
  "runId": "5f1c0f0e-…",
  "status": "success",
  "output": "Weekly summary: 41 tickets closed …",
  "error": null,
  "swarmId": "9b2d…"
}`}</Code>
      <Table
        headers={["Field", "Holds"]}
        rows={[
          [
            <C key="a">status</C>,
            <>
              <C key="s">success</C>, <C key="e">error</C> or <C key="p">suspended</C> (parked at an
              approval step).
            </>,
          ],
          [
            <C key="b">output</C>,
            "The swarm's answer. Empty for a parked run: the text waiting for approval is not sent.",
          ],
          [
            <C key="c">error</C>,
            "Why the run failed, or, for a parked run, that it waits for a person. null on success.",
          ],
          [
            <C key="d">runId</C>,
            "The run on Swarm traces. null only when the run could not be started at all.",
          ],
          [<C key="f">swarmId</C>, "The swarm the key belongs to."],
        ]}
      />
      <P>Each delivery carries these headers:</P>
      <Table
        headers={["Header", "Value"]}
        rows={[
          [
            <C key="a">X-AgentSwarms-Event</C>,
            <>
              <C key="v">swarm.run.completed</C> for a finished or failed run,{" "}
              <C key="w">swarm.run.suspended</C> for a parked one
            </>,
          ],
          [<C key="b">X-AgentSwarms-Timestamp</C>, "Unix seconds, included in the signed material"],
          [
            <C key="c">X-AgentSwarms-Signature</C>,
            <>
              <C key="v">sha256=&lt;hex&gt;</C> — HMAC-SHA256 over{" "}
              <C key="m">{"<timestamp>.<body>"}</C> using the key's webhook secret
            </>,
          ],
        ]}
      />
      <P>
        Delivery is tried up to 3 times, 2 and then 4 seconds apart, with a 15-second timeout per
        attempt. A <C>2xx</C> answer ends it, and so does a <C>4xx</C>: your endpoint refused it,
        and sending it again would not help. A delivery that never lands does not change the run,
        which stays on Swarm traces.
      </P>

      <H3 id="verify">Verifying the signature</H3>
      <Code lang="javascript">{`import { createHmac, timingSafeEqual } from "node:crypto";

function verify(rawBody, headers, secret) {
  const ts  = headers["x-agentswarms-timestamp"];
  const sig = headers["x-agentswarms-signature"]; // "sha256=<hex>"

  // Reject old timestamps FIRST — this is what stops a captured
  // delivery being replayed at you weeks later.
  const age = Math.abs(Date.now() / 1000 - Number(ts));
  if (!Number.isFinite(age) || age > 300) return false;

  const expected =
    "sha256=" + createHmac("sha256", secret).update(\`\${ts}.\${rawBody}\`).digest("hex");

  const a = Buffer.from(expected);
  const b = Buffer.from(sig ?? "");
  // Constant-time: a plain === leaks the answer through timing.
  return a.length === b.length && timingSafeEqual(a, b);
}`}</Code>
      <UL>
        <li>
          Sign over the <strong>raw</strong> body, before any JSON parsing — re-serialising changes
          the bytes and the signature will not match.
        </li>
        <li>Respond 2xx quickly and do the work asynchronously; slow endpoints get retried.</li>
        <li>Make your handler idempotent — a retry may deliver the same result twice.</li>
      </UL>

      {/* ── SAFETY ── */}
      <H2 id="outbound">Outbound safety</H2>
      <P>
        Callback URLs are checked before delivery: private, loopback and link-local addresses —
        including cloud metadata endpoints — are refused. The same guard covers every outbound
        request the platform makes on your behalf, including <C>web_browse</C>, swarm HTTP nodes and
        MCP endpoints, so a URL chosen by a model cannot be used to reach inside your network.
      </P>

      <H2 id="approvals">Runs that hit an approval node</H2>
      <P>
        A swarm with an <DocLink to="/docs/swarms">approval node</DocLink> waits for a human. What a
        run started by a key does there is the key&apos;s <strong>Reject approvals</strong> switch:
      </P>
      <Table
        headers={["Reject approvals", "The run", "Your caller gets"]}
        rows={[
          [
            "On (the default)",
            "Ends at the approval step as an error. Nothing past it runs, and nobody is asked.",
            "400 with the error and run id, or a callback with status error.",
          ],
          [
            "Off",
            "Parks, files a request in Pending approvals, and carries on or ends when someone decides.",
            <>
              202 with <C key="s">status: suspended</C> and the run id, or a callback with status{" "}
              <C key="t">suspended</C> under <C key="e">swarm.run.suspended</C>. Either way, without
              the text waiting for approval.
            </>,
          ],
        ]}
      />
      <P>
        Nothing is sent when the parked run is decided. Its outcome, and what it produced after the
        approval, are on <strong>Monitoring → Swarm traces</strong>. A retry with the same{" "}
        <C>Idempotency-Key</C> answers the same <C>suspended</C> reply rather than starting a second
        run. For an integration that needs an answer in every call, keep Reject approvals on, or
        take the approval step out of the swarm it calls.
      </P>
      <Callout kind="why" title="Why the waiting text is not returned">
        An approval step exists so that a person reads something before it goes further. Returned to
        the caller, the text waiting for approval would leave before anyone had read it, in the same
        shape as a finished answer.
      </Callout>

      <H2 id="observability">Seeing what happened</H2>
      <P>
        Every run a key starts has a full trace on <strong>Monitoring → Swarm traces</strong>, named
        after the swarm with <C>(api)</C>, under the id your call was given; see{" "}
        <DocLink to="/docs/debugging" hash="swarm-traces">
          Swarm traces
        </DocLink>
        . Its cost counts toward the swarm owner&apos;s spend in{" "}
        <DocLink to="/docs/analytics">Analytics</DocLink>. The trace does not say which key started
        the run, so give each integration its own swarm if you need to tell them apart. When an
        integration misbehaves, start there rather than in your own logs — the trace shows the
        resolved prompt and every tool call.
      </P>

      <H2 id="notebooks">Calling a notebook instead of a swarm</H2>
      <P>
        Notebooks in the <DocLink to="/docs/notebooks">Developer workspace</DocLink> can be
        published the same way: click <strong>Publish</strong> on a notebook to mint an <C>nbk_…</C>{" "}
        key, then <C>POST /api/notebook/run</C> with <C>{`{"inputs": {…}}`}</C>. The request body
        reaches the notebook's entrypoint function and its return value comes back as the response;
        long runs hand back a <C>runId</C> to poll at <C>/api/notebook/run/status</C>. Use it when
        the logic is Python that already works in a notebook and does not need to become a swarm
        first.
      </P>

      <H2 id="ml">Calling an ML model</H2>
      <P>
        Models in the <DocLink to="/docs/ml">registry</DocLink> publish the same way: click{" "}
        <strong>Publish as API</strong> on a model to mint an <C>mlk_…</C> key scoped to that model,
        then <C>POST /api/ml/predict</C> with rows, <C>POST /api/ml/predict/batch</C> with a
        lakehouse table, or <C>POST /api/ml/train</C> to start a version; a model trained elsewhere
        is registered with <C>POST /api/ml/models/register</C>. Every endpoint, body and status code
        is in <DocLink to="/docs/ml/predictions#api">the ML guide&apos;s API section</DocLink>.
      </P>

      <H2 id="scim">Provisioning users from the identity provider</H2>
      <P>
        <C>/api/scim/v2</C> is a SCIM 2.0 server for Okta, Microsoft Entra ID and any IdP that
        speaks it: <C>Users</C> and <C>Groups</C> with GET, POST, PUT, PATCH and DELETE, lookup
        filters (<C>userName eq</C>, <C>externalId eq</C>, <C>displayName eq</C>), paging, and the
        discovery endpoints. It is not called with an API key: a superadmin mints a provisioning
        token on the IAM page&apos;s SSO tab and the IdP sends it as a bearer token. A superadmin
        can never be deactivated or deleted over SCIM. The setup and the mapping are in{" "}
        <DocLink to="/docs/iam#use-case-scim">access control</DocLink>.
      </P>

      <NextPrev current="/docs/api" />
    </>
  );
}
