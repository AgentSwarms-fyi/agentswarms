// What an ETL run may do in the lakehouse, and nothing else.
//
// Built when the sandbox fetches its environment and pinned on its session;
// the app then serves the sandbox these reads and loads by node id
// (src/utils/lakehouse/sandboxLake.server.ts), never SQL the sandbox sends.
import { isCatalogAsset, unwrapSourceConfig } from "@/utils/etl/catalogAsset";
import { cdcLineage, lakehouseSourceSql, type EtlGraph, type EtlNode } from "@/utils/etl/codegen";
import { CONTINUOUS_SCHEDULE, exactlyOnceEligible } from "@/utils/etl/continuous";
import type { LakeManifest } from "@/utils/lakehouse/sandboxLake.server";
import {
  DEFAULT_DELETED_FLAG,
  DEFAULT_VALID_FROM,
  DEFAULT_VALID_TO,
  mergeActions,
  mergeStrategy,
  type MergeOptions,
} from "@/lib/etlMerge";

type Node = { id: string; kind: string; config: unknown; label?: string };

/** A source's config as the compiler sees it: a catalog asset is what it resolved to. */
function effective(n: Node): Record<string, unknown> {
  const c = n.config as { type?: string };
  return (
    n.kind === "source" && isCatalogAsset(c as never) ? unwrapSourceConfig(c as never) : c
  ) as Record<string, unknown>;
}

export function etlLakeManifest(
  pipeline: { id: string; schedule?: string | null },
  graph: { nodes?: Node[]; edges?: { from: string; to: string }[] } | null | undefined,
  opts?: { skipTargets?: boolean },
): LakeManifest | null {
  const nodes = (graph?.nodes ?? []).filter((n) => effective(n).type === "lakehouse");
  if (!nodes.length) return null;
  const label = (n: Node) => (n as EtlNode).label || n.id;
  // Which targets take change events: the lineage the compiler uses.
  const cdc = cdcLineage((graph ?? {}) as EtlGraph).ids;
  const inputOf = (id: string) => (graph?.edges ?? []).find((e) => e.to === id)?.from ?? "";
  return {
    reads: Object.fromEntries(
      nodes
        .filter((n) => n.kind === "source")
        .map((n) => {
          const c = effective(n) as { mode?: string; schema?: string; table?: string };
          const snapshot = (c as { initial_snapshot?: boolean }).initial_snapshot !== false;
          return [
            n.id,
            {
              label: label(n),
              sql: lakehouseSourceSql(label(n), c),
              ...(c.mode === "cdc"
                ? { changes: { schema: c.schema ?? "", table: c.table ?? "", snapshot } }
                : {}),
            },
          ];
        }),
    ),
    writes: opts?.skipTargets
      ? {}
      : Object.fromEntries(
          nodes
            .filter((n) => n.kind === "target")
            .map((n) => {
              const c = n.config as {
                schema?: string;
                table?: string;
                write_mode?: string;
                primary_key?: string[];
                schema_policy?: string;
                merge?: MergeOptions;
              };
              const merging = c.write_mode === "merge";
              const m = c.merge ?? {};
              const strategy = merging ? mergeStrategy(c.merge) : null;
              return [
                n.id,
                {
                  label: label(n),
                  schema: c.schema ?? "",
                  table: c.table ?? "",
                  mode:
                    c.write_mode === "merge"
                      ? ("upsert" as const)
                      : c.write_mode === "replace"
                        ? ("replace" as const)
                        : ("append" as const),
                  primaryKey: c.primary_key ?? [],
                  // How the merge merges, from the saved graph, never from the sandbox.
                  ...(strategy === "custom"
                    ? { customMerge: m.sql ?? "" }
                    : strategy === "actions"
                      ? {
                          whenMatched: mergeActions(c.merge).matched,
                          whenNotMatched: mergeActions(c.merge).notMatched,
                        }
                      : strategy === "newer"
                        ? { strategy, newerColumn: m.newer_column ?? "" }
                        : strategy === "replace_by"
                          ? { strategy, replaceBy: m.replace_by ?? [] }
                          : strategy === "soft_delete"
                            ? {
                                strategy,
                                ...(m.deleted_when ? { deletedWhen: m.deleted_when } : {}),
                                deletedFlag: m.deleted_flag || DEFAULT_DELETED_FLAG,
                                ...(m.deleted_at ? { deletedAt: m.deleted_at } : {}),
                              }
                            : strategy === "scd2"
                              ? {
                                  strategy,
                                  validFrom: m.valid_from || DEFAULT_VALID_FROM,
                                  validTo: m.valid_to || DEFAULT_VALID_TO,
                                  closeMissing: !!m.close_missing,
                                }
                              : {}),
                  // Change events merge as events; a custom merge takes them as they come.
                  ...(merging && strategy !== "custom" && cdc.has(inputOf(n.id))
                    ? { cdc: true }
                    : {}),
                  // "evolve" (the default) and "warn" load whatever arrives,
                  // a new column included; "strict" stopped the run before this.
                  addColumns: c.schema_policy !== "strict",
                },
              ];
            }),
        ),
    // Exactly-once: the run's positions commit with its loads, for this
    // pipeline's own sources only.
    ...(pipeline.schedule === CONTINUOUS_SCHEDULE && exactlyOnceEligible(graph as never)
      ? {
          cursors: {
            pipelineId: pipeline.id,
            nodes: (graph?.nodes ?? []).filter((n) => n.kind === "source").map((n) => n.id),
          },
        }
      : {}),
  };
}
