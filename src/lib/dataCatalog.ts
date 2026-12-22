// Client-side Data Catalog reads + curation writes. Sources and assets
// are owner-scoped by RLS, so plain supabase queries are safe here; only
// credential handling and crawling live in server functions.
import { allDashboardWidgets } from "@/lib/biDashboards";
import { parseAssetMetadata, type AssetMetadata } from "@/lib/catalogAssetMetadata";
import { keepableColumn, keepsNoValues } from "@/lib/catalogColumnValues";
import type { SchemaChanges } from "@/lib/catalogSchemaDiff";
import { SENSITIVE_LABEL, type SensitiveKind } from "@/lib/sensitiveData";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { parseModelChoice } from "@/utils/providers/modelChoice";

export type CatalogColumn = {
  name: string;
  type: string;
  sample?: string;
  pii?: boolean;
  /** What personal data it looks like it holds (R521), when `pii`. */
  pii_kind?: string;
  /** How that is known, in a sentence. */
  pii_evidence?: string;
  /**
   * The finding, or the lack of one, was read from the column's values (R555),
   * so a later crawl that reads none (an unchanged file) keeps it instead of
   * judging the column by its name again.
   */
  pii_from_values?: boolean;
  /** With `pii_from_values`, the rules the values were judged under (R559; unset = 1). */
  pii_rules?: number;
  /** Column documentation (AI-generated or hand-written); survives re-crawls. */
  description?: string;
  /** Comment ingested from the external catalog (e.g. Unity Catalog). */
  comment?: string;
  /** Owner-written tags; a lakehouse tag policy keys on them. Survive re-crawls. */
  tags?: string[];
  /** Sample-based profile stats from the last crawl. */
  null_pct?: number;
  distinct_count?: number;
  min?: number;
  max?: number;
  /** A partition key: a directory in the path, not a value in the files. */
  partition?: boolean;
  /**
   * Set by the database when it emptied this column's sample and range (R556):
   * it holds personal data, or a mask or row filter on its table hides it.
   */
  values_hidden?: boolean;
};

export type CatalogSource = {
  id: string;
  user_id: string;
  kind: "warehouse" | "object_storage" | "iceberg_rest" | "hive_metastore" | "glue";
  name: string;
  connection_id: string | null;
  /** Non-secret bucket config (provider, endpoint, region, bucket, prefix). */
  config: Record<string, unknown>;
  status: "pending" | "crawling" | "ready" | "error";
  crawl_schedule: "manual" | "daily" | "weekly";
  next_crawl_at: string | null;
  last_crawl_at: string | null;
  last_error: string | null;
  crawl_stats: {
    assets?: number;
    columns?: number;
    sampled?: number;
    duration_ms?: number;
    unread?: number;
    note?: string;
  };
  created_at: string;
};

export type CatalogAssetStatus = "draft" | "certified" | "deprecated";

export type CatalogAsset = {
  id: string;
  user_id: string;
  source_id: string;
  asset_type: "table" | "view" | "file" | "dataset";
  schema_name: string | null;
  name: string;
  fqn: string;
  columns: CatalogColumn[];
  row_count: number | null;
  size_bytes: number | null;
  format: string | null;
  file_count: number | null;
  description: string | null;
  tags: string[];
  owner: string | null;
  status: CatalogAssetStatus;
  pii: boolean;
  /**
   * When this asset's data was last read into AgentSwarms.
   *
   * NULLABLE on purpose. A warehouse table is queried live and was never
   * loaded here, so there is no local timestamp to report — and the catalog
   * used to fill that gap with `new Date()`, printing "Crawled less than a
   * minute ago" over datasets that were weeks old. Absence has to be
   * representable, or it gets invented.
   */
  last_crawled_at: string | null;
  // (freshness rendering lives in assetFreshness below)
  /** Where it lives and how it is laid out. Absent on local datasets. */
  metadata?: AssetMetadata;
};

function parseColumns(v: Json): CatalogColumn[] {
  if (!Array.isArray(v)) return [];
  return (v as unknown[]).filter(
    (c): c is CatalogColumn => Boolean(c) && typeof (c as CatalogColumn).name === "string",
  );
}

export async function listCatalogSources(): Promise<CatalogSource[]> {
  const { data, error } = await supabase
    .from("catalog_sources")
    .select(
      "id, user_id, kind, name, connection_id, config, status, crawl_schedule, next_crawl_at, last_crawl_at, last_error, crawl_stats, created_at",
    )
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    ...r,
    kind: r.kind as CatalogSource["kind"],
    status: r.status as CatalogSource["status"],
    crawl_schedule: r.crawl_schedule as CatalogSource["crawl_schedule"],
    config: (r.config ?? {}) as Record<string, unknown>,
    crawl_stats: (r.crawl_stats ?? {}) as CatalogSource["crawl_stats"],
  }));
}

/** Rows asked for per read. The API may return fewer, so progress is by what came back. */
const ASSET_PAGE = 1000;
/** Assets one browser session holds. Past this the page says it is showing part. */
export const CATALOG_ASSET_CAP = 20_000;

const ASSET_COLUMNS =
  "id, user_id, source_id, asset_type, schema_name, name, fqn, columns, row_count, size_bytes, format, file_count, description, tags, owner, status, pii, last_crawled_at, metadata" as const;

/**
 * Every asset, a page at a time, with how many there really are.
 *
 * ONE READ IS CAPPED BY THE API, not by what it asks for: a default Supabase
 * project returns 1,000 rows from a `.limit(5000)` and says nothing. That was
 * invisible while a catalog held hundreds of assets. A metastore brings
 * thousands, and the ones past the cap simply were not there, in the list or
 * in a search for them.
 */
export async function listCatalogAssetsCounted(): Promise<{
  assets: CatalogAsset[];
  /** How many exist, when the count could be read. */
  total: number | null;
}> {
  const assets: CatalogAsset[] = [];
  let total: number | null = null;
  for (;;) {
    const { data, error, count } = await supabase
      .from("catalog_assets")
      .select(ASSET_COLUMNS, assets.length === 0 ? { count: "exact" } : undefined)
      .order("fqn", { ascending: true })
      // fqn repeats across sources, and paging needs an order that cannot tie.
      .order("id", { ascending: true })
      .range(assets.length, assets.length + ASSET_PAGE - 1);
    if (error) throw new Error(error.message);
    if (assets.length === 0) total = count ?? null;
    const rows = data ?? [];
    for (const r of rows) {
      assets.push({
        ...r,
        asset_type: r.asset_type as CatalogAsset["asset_type"],
        status: (r.status ?? "draft") as CatalogAssetStatus,
        columns: parseColumns(r.columns),
        tags: r.tags ?? [],
        metadata: parseAssetMetadata(r.metadata),
      });
    }
    const done =
      rows.length === 0 ||
      assets.length >= CATALOG_ASSET_CAP ||
      (total !== null && assets.length >= total);
    if (done) return { assets: assets.slice(0, CATALOG_ASSET_CAP), total };
  }
}

export async function listCatalogAssets(): Promise<CatalogAsset[]> {
  return (await listCatalogAssetsCounted()).assets;
}

export type SchemaVersion = {
  id: string;
  recorded_at: string;
  schema_hash: string;
  changes: SchemaChanges;
};

/** What changed each time this asset's schema changed, newest first. */
export async function listSchemaVersions(sourceId: string, fqn: string): Promise<SchemaVersion[]> {
  const { data, error } = await supabase
    .from("catalog_schema_versions")
    .select("id, recorded_at, schema_hash, changes")
    .eq("source_id", sourceId)
    .eq("fqn", fqn)
    .order("recorded_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => {
    const c = (r.changes ?? {}) as Partial<SchemaChanges>;
    return {
      id: r.id,
      recorded_at: r.recorded_at,
      schema_hash: r.schema_hash,
      changes: { added: c.added ?? [], removed: c.removed ?? [], retyped: c.retyped ?? [] },
    };
  });
}

/** Curation fields survive re-crawls (the crawler never writes them). */
export async function updateCatalogAsset(
  id: string,
  patch: {
    description?: string | null;
    tags?: string[];
    owner?: string | null;
    status?: CatalogAssetStatus;
    /** The full column list, when a column's tags changed. */
    columns?: CatalogColumn[];
  },
): Promise<void> {
  const { columns, ...rest } = patch;
  // A column just tagged `pii` gives up its sample with the same save (R556).
  const { error } = await supabase
    .from("catalog_assets")
    .update(columns ? { ...rest, columns: columns.map(keepableColumn) as unknown as Json } : rest)
    .eq("id", id);
  if (error) throw new Error(error.message);
}

// ── Source-derived lineage (Databricks Unity Catalog system tables) ────────

export type CatalogLineageEdge = {
  upstream_fqn: string;
  downstream_fqn: string;
  upstream_column: string | null;
  downstream_column: string | null;
  /** false: through an opaque step — one of every input column, not a traced dependency. */
  exact: boolean;
  source_id?: string | null;
  source_system?: string | null;
};

/**
 * Systems whose edges mean something only inside the catalog that reported
 * them. A view in a Hive Metastore reads tables in that metastore, and two
 * metastores holding `sales.orders` (dev and prod, usually) are two tables.
 */
const SELF_CONTAINED_LINEAGE = new Set(["hive", "glue"]);

/**
 * Match lineage FQNs (often catalog.schema.table) to catalog assets
 * (schema.table) by their trailing two segments.
 *
 * An object-store fqn is a PATH and is exempt: `finance/x/*.jsonl.gz` has
 * three dot-separated pieces, the last two of which are "jsonl" and "gz" —
 * a key every gzipped dataset in the bucket would share. Both sides of this
 * join (the crawled asset and the fqn a run reports) write the same string
 * for an object, so the whole string is the identity.
 */
export function lineageKey(fqn: string): string {
  const f = fqn.toLowerCase();
  if (f.includes("/")) return f;
  return f.split(".").slice(-2).join(".");
}

export async function loadCatalogLineage(): Promise<CatalogLineageEdge[]> {
  const { data, error } = await supabase
    .from("catalog_lineage")
    .select(
      "upstream_fqn, downstream_fqn, upstream_column, downstream_column, exact, source_id, source_system",
    )
    .limit(20000);
  if (error) return [];
  return (data ?? []).map((r) => ({
    upstream_fqn: r.upstream_fqn,
    downstream_fqn: r.downstream_fqn,
    upstream_column: r.upstream_column,
    downstream_column: r.downstream_column,
    exact: r.exact ?? true,
    source_id: r.source_id,
    source_system: r.source_system,
  }));
}

/** Upstream + downstream neighbours of an asset (by schema.table key). */
export function sourceLineageFor(
  edges: CatalogLineageEdge[],
  assetFqn: string,
  assetSourceId?: string,
): { upstream: CatalogLineageEdge[]; downstream: CatalogLineageEdge[] } {
  const key = lineageKey(assetFqn);
  const reachable = edges.filter(
    (e) =>
      !SELF_CONTAINED_LINEAGE.has(e.source_system ?? "") ||
      assetSourceId === undefined ||
      e.source_id === assetSourceId,
  );
  // The same edge can arrive from more than one source.
  const distinct = (list: CatalogLineageEdge[]) => [
    ...new Map(
      list.map((e) => [
        [e.upstream_fqn, e.downstream_fqn, e.upstream_column, e.downstream_column].join("\u0000"),
        e,
      ]),
    ).values(),
  ];
  return {
    upstream: distinct(reachable.filter((e) => lineageKey(e.downstream_fqn) === key)),
    downstream: distinct(reachable.filter((e) => lineageKey(e.upstream_fqn) === key)),
  };
}

// ── Business glossary ────────────────────────────────────────────────────
// A term defines a tag: tagging an asset with the term's name links them.

export type GlossaryTerm = {
  id: string;
  term: string;
  definition: string;
  updated_at: string;
};

export async function listGlossaryTerms(): Promise<GlossaryTerm[]> {
  const { data, error } = await supabase
    .from("catalog_glossary_terms")
    .select("id, term, definition, updated_at")
    .order("term");
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function upsertGlossaryTerm(
  userId: string,
  term: string,
  definition: string,
): Promise<void> {
  const { error } = await supabase.from("catalog_glossary_terms").upsert(
    {
      user_id: userId,
      term: term.trim(),
      definition: definition.trim(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,term" },
  );
  if (error) throw new Error(error.message);
}

export async function deleteGlossaryTerm(id: string): Promise<void> {
  const { error } = await supabase.from("catalog_glossary_terms").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// ── Lineage & usage ──────────────────────────────────────────────────────
//
// Lineage is derived from what already exists — no separate tracking:
//   - BI dashboard widgets store their SQL + source: FROM/JOIN refs are
//     parsed out, so a table knows every dashboard built on it;
//   - prep flows record base + joined input tables and the output table,
//     giving derived-from edges;
//   - saved metrics reference their table directly.
// The index is keyed per source space so "orders" in a warehouse never
// collides with a local "orders" CSV.

export type LineageRef = {
  kind: "dashboard" | "prep_flow" | "metric" | "ml_model";
  id: string;
  name: string;
  /** Extra context: widget titles, or "input"/"output" for prep flows. */
  detail?: string;
};

export type AssetLineage = {
  /** Consumers built on this asset (impact analysis). */
  usedBy: LineageRef[];
  /** Prep outputs only: the tables this asset was derived from. */
  derivedFrom: string[];
};

export type LineageIndex = Map<string, AssetLineage>;

export { extractTableRefs } from "@/lib/sqlRefs";
import { mlTableUses, type PredictionRow } from "@/lib/mlLineage";
import { extractTableRefs } from "@/lib/sqlRefs";

function entry(index: LineageIndex, key: string): AssetLineage {
  let e = index.get(key);
  if (!e) {
    e = { usedBy: [], derivedFrom: [] };
    index.set(key, e);
  }
  return e;
}

function addRef(index: LineageIndex, key: string, ref: LineageRef): void {
  const e = entry(index, key);
  const existing = e.usedBy.find((r) => r.kind === ref.kind && r.id === ref.id);
  if (existing) {
    if (ref.detail && existing.detail && !existing.detail.includes(ref.detail)) {
      existing.detail = `${existing.detail}, ${ref.detail}`;
    }
  } else {
    e.usedBy.push(ref);
  }
}

/**
 * Index which tables each dashboard's widgets read, on every page (R510).
 * The top-level `widgets` only mirrors page 1, so a table read on page 2 alone
 * used to show no dashboard in its lineage.
 */
export function addDashboardLineage(
  index: LineageIndex,
  dashboards: Array<{ id: string; name: string; widgets: unknown; pages?: unknown }>,
): void {
  for (const d of dashboards) {
    for (const w of allDashboardWidgets(d) as {
      kind?: string;
      title?: string;
      sql?: string;
      source?: { kind?: string; connection_id?: string };
    }[]) {
      if (w.kind !== "chart" || !w.sql) continue;
      const ref: LineageRef = { kind: "dashboard", id: d.id, name: d.name, detail: w.title };
      for (const t of extractTableRefs(w.sql)) {
        if (w.source?.kind === "warehouse" && w.source.connection_id) {
          addRef(index, `wh:${w.source.connection_id}:${t}`, ref);
          const last = t.split(".").pop()!;
          if (last !== t) addRef(index, `wh:${w.source.connection_id}:${last}`, ref);
        } else {
          addRef(index, `name:${t}`, ref);
        }
      }
    }
  }
}

/**
 * ML models on the lakehouse tables they touch (R527): the table a model
 * trains on (and any its preparation joins in), the table a batch prediction
 * scored, and the table it wrote, which is then derived from the one scored.
 * Keyed like any lakehouse asset: by the lakehouse connection the catalog
 * reads it through.
 */
export function addMlLineage(
  index: LineageIndex,
  lakeConnectionIds: string[],
  models: Array<{ id: string; name: string; source: unknown; prep?: unknown }>,
  predictions: PredictionRow[],
): void {
  if (lakeConnectionIds.length === 0) return;
  for (const [table, uses] of mlTableUses(models, predictions)) {
    for (const conn of lakeConnectionIds) {
      const key = `wh:${conn}:${table}`;
      for (const u of uses) {
        addRef(index, key, {
          kind: "ml_model",
          id: u.modelId,
          name: u.modelName,
          detail: u.detail,
        });
        if (u.derivedFrom) {
          const e = entry(index, key);
          if (!e.derivedFrom.includes(u.derivedFrom)) e.derivedFrom.push(u.derivedFrom);
        }
      }
    }
  }
}

/** Build the lineage index from dashboards, prep flows, saved metrics and ML models. */
export async function loadLineageIndex(): Promise<LineageIndex> {
  const index: LineageIndex = new Map();
  const [dashRes, flowRes, metricRes, modelRes, predRes, lakeRes] = await Promise.all([
    supabase.from("bi_dashboards").select("id, name, widgets, pages"),
    supabase.from("user_prep_flows").select("id, name, config, output_table_name"),
    supabase.from("user_saved_metrics").select("id, name, table_id"),
    supabase.from("ml_models").select("id, name, source, prep"),
    supabase
      .from("ml_predictions")
      .select("model_id, status, input, output, finished_at")
      .eq("status", "succeeded")
      .not("output", "is", null)
      .order("finished_at", { ascending: false })
      .limit(2000),
    supabase.from("data_warehouse_connections").select("id").eq("provider", "lakehouse"),
  ]);

  addDashboardLineage(index, dashRes.data ?? []);
  addMlLineage(
    index,
    (lakeRes.data ?? []).map((c) => c.id),
    modelRes.data ?? [],
    (predRes.data ?? []) as PredictionRow[],
  );

  for (const f of flowRes.data ?? []) {
    const cfg = (f.config ?? {}) as { base?: string | null; joins?: { table?: string }[] };
    const inputs = [
      ...(cfg.base ? [cfg.base] : []),
      ...(cfg.joins ?? []).map((j) => j.table).filter((t): t is string => Boolean(t)),
    ];
    for (const t of inputs) {
      addRef(index, `name:${t.toLowerCase()}`, {
        kind: "prep_flow",
        id: f.id,
        name: f.name,
        detail: "input",
      });
    }
    if (f.output_table_name) {
      const e = entry(index, `name:${f.output_table_name.toLowerCase()}`);
      e.derivedFrom = [...new Set([...e.derivedFrom, ...inputs])];
      addRef(index, `name:${f.output_table_name.toLowerCase()}`, {
        kind: "prep_flow",
        id: f.id,
        name: f.name,
        detail: "output",
      });
    }
  }

  for (const m of metricRes.data ?? []) {
    if (m.table_id) {
      addRef(index, `tid:${m.table_id}`, { kind: "metric", id: m.id, name: m.name });
    }
  }
  return index;
}

/** Lineage lookup keys for an asset (local vs warehouse source space). */
export function assetLineageKeys(
  asset: Pick<CatalogAsset, "id" | "source_id" | "name" | "fqn">,
  source: CatalogSource | undefined,
  isLocal: boolean,
): string[] {
  if (isLocal) {
    return [`name:${asset.name.toLowerCase()}`, `tid:${asset.id.replace(/^local:/, "")}`];
  }
  if (source?.kind === "warehouse" && source.connection_id) {
    const keys = [`wh:${source.connection_id}:${asset.fqn.toLowerCase()}`];
    if (asset.name.toLowerCase() !== asset.fqn.toLowerCase()) {
      keys.push(`wh:${source.connection_id}:${asset.name.toLowerCase()}`);
    }
    return keys;
  }
  return [];
}

/** Merge the index entries for an asset's keys (deduped). */
export function lookupLineage(index: LineageIndex, keys: string[]): AssetLineage {
  const usedBy: LineageRef[] = [];
  const derivedFrom = new Set<string>();
  for (const k of keys) {
    const e = index.get(k);
    if (!e) continue;
    for (const r of e.usedBy) {
      if (!usedBy.some((x) => x.kind === r.kind && x.id === r.id)) usedBy.push(r);
    }
    for (const d of e.derivedFrom) derivedFrom.add(d);
  }
  return { usedBy, derivedFrom: [...derivedFrom] };
}

// ── AI documentation ─────────────────────────────────────────────────────

/**
 * One column as the docs model is told about it. A column that holds personal
 * data is described by what it holds, never by an example: the model is a
 * third party, and the example would be a real person's address (R556).
 */
export function docsColumnLine(c: CatalogColumn): string {
  if (keepsNoValues(c)) {
    const what =
      c.pii_kind && Object.prototype.hasOwnProperty.call(SENSITIVE_LABEL, c.pii_kind)
        ? SENSITIVE_LABEL[c.pii_kind as SensitiveKind]
        : undefined;
    return `- ${c.name} (${c.type}, personal data${what ? `: ${what}` : ""})`;
  }
  return `- ${c.name} (${c.type}${c.sample !== undefined ? `, e.g. ${JSON.stringify(c.sample)}` : ""})`;
}

/**
 * Generate an asset description + per-column docs with the user's BI model
 * (same /api/bi JSON endpoint the analyst pipeline uses) and persist them.
 * Returns the updated description and columns.
 */
export async function generateAssetDocs(
  accessToken: string,
  asset: CatalogAsset,
  /** BI model choice ("provider/model"); omit for the server-side default chain. */
  model?: string | null,
): Promise<{ description: string; columns: CatalogColumn[] }> {
  const colLines = asset.columns.slice(0, 60).map(docsColumnLine).join("\n");
  const choice = parseModelChoice(model ?? undefined);
  const res = await fetch("/api/bi", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      stage: "docs",
      provider: choice?.provider,
      model: choice?.model,
      systemPrompt:
        "You are a data-catalog documentation writer. Given a dataset's name and columns, return STRICT JSON only: " +
        '{"description": "1-2 sentence summary of what the dataset contains and is used for", ' +
        '"columns": {"<column_name>": "concise one-line description", ...}}. ' +
        "Describe every column you are given. No markdown, no extra keys.",
      userPrompt: `Dataset: ${asset.fqn}\nType: ${asset.asset_type}${asset.format ? ` (${asset.format})` : ""}${
        asset.row_count != null ? `\nApprox rows: ${asset.row_count}` : ""
      }\nColumns:\n${colLines}`,
    }),
  });
  const j = (await res.json().catch(() => ({}))) as {
    result?: { description?: string; columns?: Record<string, string> };
    error?: string;
  };
  // A slow answer's failure comes under a 200 (utils/http/earlyHeaders.server).
  if (!res.ok || j.error) throw new Error(j.error || "AI request failed");
  const parsed = j.result ?? {};
  const description = (parsed.description ?? "").trim();
  if (!description) throw new Error("The model returned no description — try again");

  const columns = asset.columns.map((c) => {
    const d = parsed.columns?.[c.name]?.trim();
    return keepableColumn(d ? { ...c, description: d.slice(0, 200) } : c);
  });
  const { error } = await supabase
    .from("catalog_assets")
    .update({ description, columns: columns as unknown as Json })
    .eq("id", asset.id);
  if (error) throw new Error(error.message);
  return { description, columns };
}

/**
 * Re-exported from lib/piiHeuristic, which the crawler imports too. This used
 * to be a second copy of the regex labelled "client-side mirror".
 */
export { isPiiColumnName } from "@/lib/piiHeuristic";

// ── Display helpers ──────────────────────────────────────────────────────

export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n >= 1024 ** 4) return `${(n / 1024 ** 4).toFixed(1)} TB`;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

/** An asset's row count, marked when it was scaled from part of the data. */
export function fmtRows(a: { row_count: number | null; metadata?: unknown }): string {
  const estimated = parseAssetMetadata(a.metadata).row_count_estimated === true;
  return `${estimated && a.row_count !== null ? "≈ " : ""}${fmtCount(a.row_count)}`;
}

export function fmtCount(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

/**
 * How an asset's freshness should read, or that there is none to report.
 *
 * MEASURED: the drawer rendered
 * `Crawled {formatDistanceToNow(new Date(asset.last_crawled_at))}` over a
 * `last_crawled_at` that the local mapping set to `new Date()`. Every local
 * table therefore said "Crawled less than a minute ago" — on this account, 26
 * tables whose real `data_loaded_at` ranged from 2026-07-20 to 2026-08-07.
 *
 * Two separate errors, both worth naming:
 *
 *   · A timestamp was INVENTED where a real one existed one column away.
 *   · The verb was wrong. A CSV someone uploaded was never "crawled", and a
 *     warehouse table is queried live and never loaded here at all — for that
 *     one there is no local timestamp, and the honest output is to say so
 *     rather than to manufacture one.
 */
export type AssetFreshness =
  { kind: "loaded"; at: string } | { kind: "crawled"; at: string } | { kind: "live" };

export function assetFreshness(asset: {
  last_crawled_at: string | null;
  local?: boolean;
}): AssetFreshness {
  // Null is the warehouse case: queried in place, nothing loaded here.
  if (!asset.last_crawled_at) return { kind: "live" };
  return asset.local
    ? { kind: "loaded", at: asset.last_crawled_at }
    : { kind: "crawled", at: asset.last_crawled_at };
}

/** The leading words for each state; the caller appends a relative time. */
export function freshnessPrefix(f: AssetFreshness): string {
  if (f.kind === "live") return "Queried live — not loaded into AgentSwarms";
  return f.kind === "loaded" ? "Data loaded" : "Crawled";
}
