// What "Download my data" (Settings → Account) puts in its ZIP, and how it
// names and writes each part. Pure, so the browser and the tests can read it;
// the server gathers the rows (src/utils/account/exportMyData.server.ts).
//
// The export is the person's own data, opened with their own key, so it reads
// as plain text and JSON wherever it is unpacked. Secret values never go in:
// connections and secrets are listed by name, from the columns named below
// and no others.

/** How many of the newest runs and model calls go in; older ones stay in the app. */
export const EXPORT_RUNS_MAX = 1000;
export const EXPORT_TRACES_MAX = 1000;

/** Exports one person may start a minute. Each reads all their rows. */
export const EXPORT_PER_MINUTE = 2;

/**
 * The things a person has connected, listed by name. Each `columns` is the
 * whole select: no credential, token, key, secret or password column, and no
 * endpoint or config, which can carry one.
 */
export const CONNECTION_LISTS = [
  { table: "user_secrets", label: "Secrets", columns: "name, description, created_at" },
  {
    table: "data_warehouse_connections",
    label: "Database and warehouse connections",
    columns: "name, provider, is_active, created_at",
  },
  {
    table: "saas_connections",
    label: "App connections",
    columns: "name, provider, is_active, created_at",
  },
  {
    table: "integrations",
    label: "Integrations",
    columns: "name, provider, type, is_active, created_at",
  },
  {
    table: "provider_credentials",
    label: "Model providers",
    columns: "provider, label, default_model, is_active, created_at",
  },
  { table: "mcp_servers", label: "MCP servers", columns: "name, type, auth_type, created_at" },
  {
    table: "git_export_config",
    label: "Git export",
    columns: "provider, host, repo, branch, base_path",
  },
  {
    table: "slack_workspaces",
    label: "Slack workspaces",
    columns: "team_name, is_active, created_at",
  },
  { table: "teams_bots", label: "Teams bots", columns: "display_name, is_active, created_at" },
  {
    table: "embed_keys",
    label: "Embed keys",
    columns: "name, resource_type, is_active, expires_at, created_at",
  },
  { table: "kb_sources", label: "Knowledge base sources", columns: "label, kind, created_at" },
  { table: "catalog_sources", label: "Catalog sources", columns: "name, kind, created_at" },
] as const;

/** A column name that could hold a secret. No connection list may select one. */
export const SECRET_COLUMN =
  /credential|secret|token|password|passwd|value|key|_enc\b|endpoint|config|webhook/i;

/** The download's file name: agentswarms-export-2026-12-18.zip. */
export function exportFileName(at: Date): string {
  return `agentswarms-export-${at.toISOString().slice(0, 10)}.zip`;
}

/** A title made safe for a file name inside the ZIP: lower case, dashes, at most 60 characters. */
export function fileSlug(title: string | null | undefined): string {
  const slug = (title ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "untitled";
}

/**
 * One item's file: `agent-chats/2026-12-18-quarterly-numbers-1a2b3c4d.md`.
 * The date and the id's first eight characters keep two items of the same
 * title apart and in order.
 */
export function entryName(
  dir: string,
  item: { id: string; title: string | null; created_at: string | null },
  ext: string,
): string {
  const date = (item.created_at ?? "").slice(0, 10) || "undated";
  return `${dir}/${date}-${fileSlug(item.title)}-${item.id.slice(0, 8)}.${ext}`;
}

/**
 * A stored document's name in the ZIP: its file name, without the owner's
 * folder, and never a name that climbs out of documents/ when unpacked.
 */
export function documentEntry(path: string): string {
  const name = (path.split(/[\\/]/).pop() || "")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "_");
  return `documents/${name || "document"}`;
}

export type ExportMessage = {
  role: string;
  created_at: string;
  content: string;
  /** Why the message could not be opened; null when it was. */
  unreadable: string | null;
};

const ROLE_NAME: Record<string, string> = {
  user: "You",
  assistant: "Agent",
  system: "System",
  tool: "Tool",
};

/** A conversation as Markdown: a heading, then each message under who sent it and when. */
export function chatMarkdown(chat: {
  title: string;
  agent: string | null;
  created_at: string;
  messages: ExportMessage[];
}): string {
  const lines = [`# ${chat.title || "Untitled conversation"}`, ""];
  lines.push(`Started ${chat.created_at}${chat.agent ? ` with ${chat.agent}` : ""}.`, "");
  for (const m of chat.messages) {
    lines.push(`## ${ROLE_NAME[m.role] ?? m.role} · ${m.created_at}`, "");
    lines.push(m.unreadable ? `_This message could not be read: ${m.unreadable}_` : m.content, "");
  }
  return lines.join("\n");
}

/** Something the export could not open, and why. */
export type ExportGap = { what: string; id: string; reason: string };

export type ExportSummary = {
  /** Items written, by part: "Agent conversations" → 12. */
  counts: Array<{ part: string; count: number }>;
  /** Items that could not be opened; each is still listed in unreadable.json. */
  unreadable: ExportGap[];
  /** Parts that could not be read at all, with the reason. */
  problems: string[];
  /** The newest-first parts that stopped at their cap. */
  capped: string[];
};

/** README.txt: what the ZIP holds, what it leaves out, and where those are. */
export function exportReadme(at: Date, summary: ExportSummary): string {
  const lines = [
    "AgentSwarms: your data",
    "======================",
    "",
    `Made ${at.toISOString()}. Everything here is yours, opened with your own key,`,
    "so it reads as plain text (Markdown) and JSON.",
    "",
    "What is in it",
    "-------------",
  ];
  for (const c of summary.counts) lines.push(`  ${c.part}: ${c.count}`);
  lines.push(
    "",
    "  agent-chats/      one Markdown file per Agent Chat conversation, and agent-chats.json",
    "  swarm-chats/      one JSON file per swarm conversation",
    "  analyst-threads/  one JSON file per AI Analyst thread",
    "  documents/        the documents your agents made for you (Word, PowerPoint, Excel)",
    "  memory/           what your agents remember, and each conversation's summary",
    "  inbox/            your notifications and approval requests",
    "  activity/         your newest swarm runs and model calls",
    "  connections.json  what you have connected, by name only",
  );
  if (summary.capped.length) {
    lines.push(
      "",
      `Newest first, and only the newest ${EXPORT_RUNS_MAX.toLocaleString("en-US")}: ${summary.capped.join(", ")}.`,
    );
  }
  lines.push(
    "",
    "What is not in it",
    "-----------------",
    "  Secret values: passwords, keys and tokens of your connections. They are listed",
    "  by name in connections.json; set them again wherever you move to.",
    "  Datasets and lakehouse tables: download them from the app (Data Catalog, SQL",
    "  Workbench) or read the lakehouse directly. The handbook's Moving out page",
    "  (Self-hosting → Moving out) walks through each.",
    "  Agent, swarm and workflow definitions: each has its own export in the app.",
  );
  if (summary.unreadable.length) {
    lines.push(
      "",
      "Could not be read",
      "-----------------",
      `  ${summary.unreadable.length} item(s), listed with the reason in unreadable.json.`,
      "  Usually their key was removed (erased), or they were made before a key change.",
    );
  }
  if (summary.problems.length) {
    lines.push("", "Parts that could not be read", "----------------------------");
    for (const p of summary.problems) lines.push(`  ${p}`);
  }
  lines.push("");
  return lines.join("\n");
}
