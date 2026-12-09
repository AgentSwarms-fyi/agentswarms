/**
 * How the n8n_run_workflow tool starts a workflow: through its Webhook trigger.
 *
 * FOUND IN R669, FIXED IN R673. The tool POSTed to
 * `/api/v1/workflows/{id}/execute`, which n8n's public API does not have, so
 * every run failed with n8n's 404. The API's only run endpoint,
 * `POST /api/v1/workflows/{id}/run`, starts a manual execution from saved run
 * data (`runData` and a `destinationNode` are required) and takes no input,
 * so it cannot hand a workflow what the agent wants to send.
 *
 * What n8n offers a caller outside it is the Webhook trigger: while the
 * workflow is active (published), `<instance>/webhook/<path>` starts it, with
 * the request as the trigger's output. So the tool reads the workflow through
 * the API, finds its Webhook trigger in the published version, and calls
 * that. Facts from n8n's docs and its source (packages/nodes-base/nodes/
 * Webhook, packages/cli/src/webhooks): node type `n8n-nodes-base.webhook`;
 * `httpMethod` a string defaulting to GET, or an array (default GET and POST)
 * when `multipleMethods` is on; `path`; `authentication` defaulting to
 * `none`; `responseMode` defaulting to `onReceived`, which answers
 * `{"message":"Workflow was started"}` before the workflow runs.
 */

export const N8N_WEBHOOK_NODE_TYPE = "n8n-nodes-base.webhook";

export type N8nNode = {
  name?: string;
  type?: string;
  disabled?: boolean;
  webhookId?: string;
  parameters?: Record<string, unknown>;
};

export type N8nWorkflow = {
  id?: string;
  name?: string;
  active?: boolean;
  nodes?: N8nNode[];
  /** The published version, which is what a production webhook runs. */
  activeVersion?: { nodes?: N8nNode[] } | null;
};

export type N8nWebhookRequest = {
  ok: true;
  url: string;
  method: "POST" | "PUT" | "PATCH" | "GET";
  body?: string;
  /** The trigger answers when the workflow ends (or at a Respond node), not at once. */
  waitsForResult: boolean;
  nodeName: string;
  workflowName: string;
};

const BODY_METHODS = ["POST", "PUT", "PATCH"] as const;
const AUTH_LABEL: Record<string, string> = {
  basicAuth: "Basic Auth",
  headerAuth: "Header Auth",
  jwtAuth: "JWT Auth",
  n8nOAuth2: "n8n User Auth",
};

/** The methods a Webhook trigger listens for, as n8n reads its parameters. */
export function webhookMethods(params: Record<string, unknown>): string[] {
  const raw = params.httpMethod;
  if (params.multipleMethods === true) {
    const list = Array.isArray(raw) ? raw : ["GET", "POST"];
    return list.filter((m): m is string => typeof m === "string").map((m) => m.toUpperCase());
  }
  return [typeof raw === "string" && raw ? raw.toUpperCase() : "GET"];
}

/** The webhook's method for a call with input: one that carries a body, else GET. */
function pickMethod(methods: string[]): N8nWebhookRequest["method"] | null {
  for (const m of BODY_METHODS) if (methods.includes(m)) return m;
  return methods.includes("GET") ? "GET" : null;
}

/**
 * The request that starts `wf` through its Webhook trigger, or why it cannot
 * be started that way, in words for the agent to pass on.
 */
export function planN8nWebhookRun(
  baseUrl: string,
  wf: N8nWorkflow,
  input: Record<string, unknown>,
): N8nWebhookRequest | { ok: false; error: string } {
  const workflowName = wf.name || wf.id || "the workflow";
  const quoted = `'${workflowName}'`;
  if (wf.active === false) {
    return {
      ok: false,
      error:
        `Workflow ${quoted} is not active in n8n, so its webhook is not live. ` +
        `Publish (activate) it in n8n, then try again.`,
    };
  }
  const nodes = wf.activeVersion?.nodes ?? wf.nodes ?? [];
  const triggers = nodes.filter((n) => n.type === N8N_WEBHOOK_NODE_TYPE && n.disabled !== true);
  if (triggers.length === 0) {
    return {
      ok: false,
      error:
        `Workflow ${quoted} has no Webhook trigger, and a webhook is how a workflow is started ` +
        `from outside n8n. Add a Webhook node as its trigger (HTTP method POST), publish the ` +
        `workflow, and try again.`,
    };
  }
  // A trigger that takes a body first, so the input travels as JSON.
  const ranked = triggers
    .map((node) => ({ node, method: pickMethod(webhookMethods(node.parameters ?? {})) }))
    .sort((a, b) => rank(a.method) - rank(b.method));
  const chosen = ranked[0];
  const params = chosen.node.parameters ?? {};
  const nodeName = chosen.node.name || "Webhook";
  if (!chosen.method) {
    return {
      ok: false,
      error:
        `The Webhook trigger "${nodeName}" of ${quoted} listens for ` +
        `${webhookMethods(params).join(" and ")} only, which cannot carry the input. ` +
        `Set its HTTP method to POST in n8n.`,
    };
  }
  const auth = typeof params.authentication === "string" ? params.authentication : "none";
  if (auth !== "none") {
    return {
      ok: false,
      error:
        `The Webhook trigger "${nodeName}" of ${quoted} asks callers for ` +
        `${AUTH_LABEL[auth] ?? auth} authentication, which this n8n connection cannot supply ` +
        `(its API key is for n8n's API, not for webhooks). Set the trigger's Authentication to ` +
        `None, or run the workflow from n8n.`,
    };
  }
  const path = String(params.path ?? "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  if (!path) {
    return {
      ok: false,
      error: `The Webhook trigger "${nodeName}" of ${quoted} has no Path. Give it one in n8n.`,
    };
  }
  if (path.split("/").some((seg) => seg.startsWith(":"))) {
    return {
      ok: false,
      error:
        `The Webhook trigger "${nodeName}" of ${quoted} has route parameters in its path ` +
        `(${path}), which this tool cannot fill. Give it a fixed path.`,
    };
  }
  const url = `${baseUrl.replace(/\/+$/, "")}/webhook/${path
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/")}`;
  const responseMode = typeof params.responseMode === "string" ? params.responseMode : "onReceived";
  const base = {
    ok: true as const,
    method: chosen.method,
    waitsForResult: responseMode !== "onReceived",
    nodeName,
    workflowName,
  };
  if (chosen.method === "GET") {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(input)) {
      if (v === undefined) continue;
      q.set(k, typeof v === "string" ? v : JSON.stringify(v));
    }
    const qs = q.toString();
    return { ...base, url: qs ? `${url}?${qs}` : url };
  }
  return { ...base, url, body: JSON.stringify(input) };
}

function rank(method: N8nWebhookRequest["method"] | null): number {
  if (method === null) return 9;
  return method === "GET" ? 1 : 0;
}

/** The workflow object from GET /api/v1/workflows/{id}, however it is wrapped. */
export function workflowFromApi(json: unknown): N8nWorkflow | null {
  if (!json || typeof json !== "object") return null;
  const j = json as Record<string, unknown>;
  if (Array.isArray(j.nodes) || "active" in j || "activeVersion" in j) return j as N8nWorkflow;
  if (j.data && typeof j.data === "object" && !Array.isArray(j.data)) {
    return j.data as N8nWorkflow;
  }
  return null;
}
