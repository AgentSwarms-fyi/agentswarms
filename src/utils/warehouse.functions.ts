// Server functions for managing data-warehouse connections (save / list /
// delete / test). Secrets are AES-GCM encrypted before touching the DB and
// are never returned to the client.
import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database } from "@/integrations/supabase/types";
import { encryptJson } from "@/utils/providers/crypto.server";
import { testWarehouseConnection } from "@/utils/warehouse/drivers.server";
import { loadWarehouseConnectionForUser } from "@/utils/warehouse/connections.server";
import { HOST_PORT_PROVIDERS } from "@/utils/warehouse/types";
import type { WarehouseConfig, WarehouseConnectionSummary } from "@/utils/warehouse/types";
import { auditEvent } from "@/utils/audit.server";
import { assertWarehouseNetwork, warehousePath } from "@/utils/warehouse/network.server";
import { warehouseEndpointProblem } from "@/utils/warehouse/endpoints";
import { callerFailure } from "@/utils/callerLookup.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";

function userClient(accessToken: string) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Server is missing Supabase configuration");
  return createClient<Database>(
    url,
    key,
    withNulSafeFetch({
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    }),
  );
}

async function requireUser(accessToken: string) {
  const sb = userClient(accessToken);
  const { data, error } = await sb.auth.getUser(accessToken);
  if (error || !data?.user) throw new Error(callerFailure(error, "Unauthorized"));
  return { sb, userId: data.user.id };
}

const EngineConfigSchema = z.discriminatedUnion("provider", [
  // The built-in lakehouse needs no credentials — the server stamps the
  // owner at save time and the engine enforces that user's schema grants.
  z.object({ provider: z.literal("lakehouse") }),
  z.object({
    provider: z.literal("redshift"),
    region: z.string().min(1),
    access_key_id: z.string().min(1),
    secret_access_key: z.string().min(1),
    database: z.string().min(1),
    workgroup_name: z.string().optional(),
    cluster_identifier: z.string().optional(),
    db_user: z.string().optional(),
    endpoint: z.string().optional(),
  }),
  z.object({
    provider: z.literal("snowflake"),
    account: z.string().min(1),
    token: z.string().min(1),
    warehouse: z.string().min(1),
    database: z.string().min(1),
    schema: z.string().optional(),
    role: z.string().optional(),
  }),
  z.object({
    provider: z.literal("databricks"),
    host: z.string().url(),
    warehouse_id: z.string().min(1),
    token: z.string().min(1),
    catalog: z.string().optional(),
    schema: z.string().optional(),
  }),
  z.object({
    provider: z.literal("bigquery"),
    project_id: z.string().min(1),
    service_account_json: z.string().min(2),
    location: z.string().optional(),
    dataset: z.string().optional(),
    endpoint: z.string().optional(),
  }),
  z.object({
    provider: z.literal("azure_synapse"),
    server: z.string().min(1),
    database: z.string().min(1),
    username: z.string().min(1),
    password: z.string().min(1),
  }),
  z.object({
    provider: z.literal("postgres"),
    host: z.string().min(1),
    port: z.string().optional(),
    database: z.string().min(1),
    username: z.string().min(1),
    password: z.string().min(1),
    ssl: z.string().optional(),
  }),
  z.object({
    provider: z.literal("mysql"),
    host: z.string().min(1),
    port: z.string().optional(),
    database: z.string().min(1),
    username: z.string().min(1),
    password: z.string().min(1),
    ssl: z.string().optional(),
  }),
  z.object({
    provider: z.literal("trino"),
    host: z.string().min(1),
    port: z.string().optional(),
    username: z.string().min(1),
    password: z.string().optional(),
    access_token: z.string().optional(),
    catalog: z.string().optional(),
    schema: z.string().optional(),
    ssl: z.string().optional(),
  }),
  z.object({
    provider: z.literal("athena"),
    region: z.string().min(1),
    access_key_id: z.string().min(1),
    secret_access_key: z.string().min(1),
    session_token: z.string().optional(),
    database: z.string().optional(),
    catalog: z.string().optional(),
    workgroup: z.string().optional(),
    output_location: z.string().optional(),
    endpoint: z.string().optional(),
  }),
  z.object({
    provider: z.literal("oracle"),
    ords_url: z.string().url("ORDS base URL must be a URL").optional().or(z.literal("")),
    host: z.string().optional(),
    port: z.string().regex(/^\d*$/, "Port must be a number").optional(),
    service_name: z.string().optional(),
    username: z.string().min(1),
    password: z.string().min(1),
    schema: z.string().optional(),
  }),
  z.object({
    provider: z.literal("clickhouse"),
    url: z.string().url(),
    username: z.string().min(1),
    password: z.string(),
    database: z.string().optional(),
  }),
  z.object({
    provider: z.literal("sqlserver"),
    host: z.string().min(1),
    port: z.string().optional(),
    database: z.string().min(1),
    username: z.string().min(1),
    password: z.string().min(1),
    ssl: z.string().optional(),
    trust_server_certificate: z.string().optional(),
    instance_name: z.string().optional(),
  }),
  // Wire-compatible providers. Each is its own member rather than a shared
  // one with a loose provider field, because a discriminated union is what
  // makes an unknown provider a validation ERROR instead of a config that
  // saves cleanly and fails at query time.
  ...HOST_PORT_PROVIDERS.map((p) =>
    z.object({
      provider: z.literal(p),
      host: z.string().min(1),
      port: z.string().optional(),
      database: z.string().min(1),
      username: z.string().min(1),
      password: z.string().min(1),
      ssl: z.string().optional(),
    }),
  ),
]);

// Every engine's config, plus the require-private rule they all share (R424).
// An intersection, so the rule survives each engine's own (stripping) schema.
const ConfigSchema = EngineConfigSchema.and(
  z.object({ require_private: z.boolean().optional() }),
).superRefine((c, ctx) => {
  // Oracle: ORDS, or a direct host and service name; one of the two.
  if (c.provider !== "oracle") return;
  const host = c.host?.trim();
  const service = c.service_name?.trim();
  if (host && !service) {
    ctx.addIssue({
      code: "custom",
      path: ["service_name"],
      message: "Service name is needed with a host",
    });
  } else if (!host && !c.ords_url?.trim()) {
    ctx.addIssue({
      code: "custom",
      path: ["ords_url"],
      message: "Give an ORDS base URL, or a host and service name",
    });
  }
});

export const listWarehouseConnections = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ access_token: z.string().min(1) }).parse(input))
  .handler(
    async ({
      data,
    }): Promise<
      { ok: true; connections: WarehouseConnectionSummary[] } | { ok: false; error: string }
    > => {
      try {
        const { sb, userId } = await requireUser(data.access_token);
        // Never selects `credentials` — a summary has no business shipping
        // ciphertext to a client, owned or shared.
        const COLS =
          "id, provider, name, is_active, last_test_status, last_test_error, last_tested_at, created_at, credentials_rotated_at";
        const { data: rows, error } = await sb
          .from("data_warehouse_connections")
          .select(COLS)
          .order("created_at", { ascending: true });
        if (error) return { ok: false, error: error.message };
        const owned = (rows ?? []) as WarehouseConnectionSummary[];

        // Connections shared with this user through IAM. Fetched separately
        // with the service role because these rows are deliberately NOT
        // readable under the grantee's RLS — they hold the credential.
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { resolveGrantedResourceIds } = await import("@/utils/iam.server");
        const grantedIds = [
          ...(await resolveGrantedResourceIds(supabaseAdmin, userId, "warehouse_connection")),
        ];
        if (grantedIds.length === 0) return { ok: true, connections: owned };

        const ownedIds = new Set(owned.map((c) => c.id));
        const { data: sharedRows } = await supabaseAdmin
          .from("data_warehouse_connections")
          .select(COLS)
          .in("id", grantedIds);
        const shared = ((sharedRows ?? []) as WarehouseConnectionSummary[])
          // A grant to something you already own is not a second connection.
          .filter((c) => !ownedIds.has(c.id))
          .map((c) => ({ ...c, shared: true }));

        return { ok: true, connections: [...owned, ...shared] };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : "Failed" };
      }
    },
  );

export const saveWarehouseConnection = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        access_token: z.string().min(1),
        name: z
          .string()
          .min(1)
          .max(60)
          .regex(/^[a-zA-Z0-9_\- ]+$/, "Letters, numbers, spaces, - and _ only"),
        config: ConfigSchema,
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    try {
      const { sb, userId } = await requireUser(data.access_token);
      const config: WarehouseConfig =
        data.config.provider === "lakehouse"
          ? { provider: "lakehouse", user_id: userId }
          : (data.config as WarehouseConfig);
      // A private endpoint (or a region) that would aim signed calls at another
      // host is refused here, in words, before anything is stored (R426).
      const endpointProblem = warehouseEndpointProblem(config);
      if (endpointProblem) return { ok: false, error: endpointProblem };
      const encrypted = await encryptJson(config, { owner: userId });
      const { data: row, error } = await sb
        .from("data_warehouse_connections")
        .upsert(
          {
            user_id: userId,
            name: data.name.trim(),
            provider: data.config.provider,
            credentials: encrypted,
            is_active: true,
            last_test_status: null,
            last_test_error: null,
            // A save always writes freshly-entered credentials — they are
            // never returned to the client, so there is nothing to resubmit
            // unchanged. `updated_at` cannot serve this purpose: its trigger
            // fires for health checks and Test-connection presses too, which
            // would keep resetting the age of a credential nobody had touched.
            credentials_rotated_at: new Date().toISOString(),
          },
          { onConflict: "user_id,name" },
        )
        .select("id")
        .single();
      if (error || !row) return { ok: false, error: error?.message ?? "Save failed" };
      auditEvent({
        userId,
        action: "warehouse.connection.save",
        resourceType: "warehouse_connection",
        resourceId: row.id,
      });
      return { ok: true, id: row.id };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Save failed" };
    }
  });

export const deleteWarehouseConnection = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), connection_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: string }> => {
    try {
      const { sb, userId } = await requireUser(data.access_token);
      const { error } = await sb
        .from("data_warehouse_connections")
        .delete()
        .eq("id", data.connection_id);
      if (error) return { ok: false, error: error.message };
      auditEvent({
        userId,
        action: "warehouse.connection.delete",
        resourceType: "warehouse_connection",
        resourceId: data.connection_id,
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Delete failed" };
    }
  });

export const testWarehouseConnectionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1), connection_id: z.string().uuid() }).parse(input),
  )
  .handler(
    async ({ data }): Promise<{ ok: true; path?: string } | { ok: false; error: string }> => {
      let sb: ReturnType<typeof userClient> | null = null;
      try {
        const ctx = await requireUser(data.access_token);
        sb = ctx.sb;
        const conn = await loadWarehouseConnectionForUser(
          sb,
          { connectionId: data.connection_id },
          ctx.userId,
        );
        // A refusal of the connection's require-private rule is audited, like a
        // model provider's (R424); the test then fails with the reason.
        await assertWarehouseNetwork(conn.config, (detail) =>
          auditEvent({
            userId: ctx.userId,
            action: "warehouse.private_path.refused",
            resourceType: "warehouse_connection",
            resourceId: data.connection_id,
            resourceName: conn.name,
            detail: { reason: detail },
          }),
        );
        await testWarehouseConnection(conn.config);
        const path = await warehousePath(conn.config);
        await sb
          .from("data_warehouse_connections")
          .update({
            last_test_status: "ok",
            last_test_error: null,
            last_tested_at: new Date().toISOString(),
          })
          .eq("id", data.connection_id);
        return { ok: true, ...(path ? { path } : {}) };
      } catch (e) {
        const message = e instanceof Error ? e.message : "Connection test failed";
        if (sb) {
          await sb
            .from("data_warehouse_connections")
            .update({
              last_test_status: "error",
              last_test_error: message.slice(0, 500),
              last_tested_at: new Date().toISOString(),
            })
            .eq("id", data.connection_id);
        }
        return { ok: false, error: message };
      }
    },
  );
