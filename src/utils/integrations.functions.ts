// Server functions for the Integrations page: live credential validation and
// the encrypted save path.
//
// IMPORTANT: this file is bundled into client routes — the actual test
// adapters (which pull in the SSRF guard / node:dns) live in
// utils/integrations/testAdapters.server.ts and are dynamic-imported inside
// handlers only, so they never reach the browser bundle.

import { createClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { callerFailure } from "@/utils/callerLookup.server";
import { withNulSafeFetch } from "@/integrations/supabase/nulSafeFetch";
import { containsSecretRef } from "@/lib/secretRefs";

// Providers we support live-testing for.
const ProviderEnum = z.enum([
  "openai",
  "anthropic",
  "gemini",
  "grok",
  "ollama",
  "openrouter",
  "groq",
  "qwen",
  "vllm",
  "nvidia",
]);

const TestSchema = z.object({
  provider: ProviderEnum,
  access_token: z.string().min(1).max(10000),
  // Allow empty strings AND undefined values from optional form fields.
  // Without this, any blank optional field (e.g. OpenRouter http_referer)
  // would make Zod reject the whole payload with no useful error reaching
  // the client — surfaced as the infamous "ok=false but no detail".
  config: z.record(z.string(), z.string().max(20000).optional()).default({}),
});

const N8nTestSchema = z.object({
  access_token: z.string().min(1).max(10000),
  instance_url: z.string().min(1).max(500),
  webhook_token: z.string().max(2000).default(""),
  auth_type: z.enum(["header", "basic", "none"]).default("header"),
});

const MlflowTestSchema = z.object({
  access_token: z.string().min(1).max(10000),
  /** The saved connection being edited, whose stored secret a blank field keeps. */
  id: z.string().uuid().optional(),
  tracking_uri: z.string().min(1).max(500),
  auth: z.enum(["none", "token", "basic"]).default("none"),
  username: z.string().max(200).default(""),
  token: z.string().max(4000).default(""),
  password: z.string().max(4000).default(""),
});

const KubeflowTestSchema = z.object({
  access_token: z.string().min(1).max(10000),
  /** The saved connection being edited, whose stored token a blank field keeps. */
  id: z.string().uuid().optional(),
  api_url: z.string().min(1).max(500),
  auth: z.enum(["none", "token"]).default("none"),
  token: z.string().max(8000).default(""),
  namespace: z.string().max(63).default(""),
});

const FirecrawlTestSchema = z.object({
  access_token: z.string().min(1).max(10000),
  api_key: z.string().min(1).max(2000),
});

const GatewayTestSchema = z.object({
  access_token: z.string().min(1).max(10000),
  base_url: z.string().min(1).max(500),
  // Blank means "test with the previously-saved (encrypted) key".
  api_key: z.string().max(2000).default(""),
  provider: z.string().max(60).default("litellm"),
});

type TestResult = { ok: true; detail: string } | { ok: false; detail: string; status?: number };

/**
 * A config as it stands in a connection form, its {{secret:NAME}} references
 * resolved the way the saved connection's are at run time (R493). The key
 * fields are secret pickers now, so a Test that sent the reference as the key
 * would fail every picked secret. Same rules as the runtime, because it is the
 * runtime's resolver with the runtime's destinations (integrationHosts): a
 * secret the caller owns resolves wherever it goes; one shared with them only
 * in a credential field, and only toward hosts its owner allowed; a
 * notification's webhook URL takes only the caller's own. Throws the
 * resolver's message, which names the secret.
 */
async function resolveTypedConfig(
  userId: string,
  type: string,
  provider: string | null,
  config: Record<string, string>,
): Promise<Record<string, string>> {
  if (!Object.values(config).some((v) => containsSecretRef(v))) return config;
  const { resolveIntegrationConfig } = await import("./providers/integrationConfig.server");
  const { integrationHosts } = await import("./providers/integrationHosts");
  return (await resolveIntegrationConfig(userId, type, config, {
    sendTo: integrationHosts(type, provider),
  })) as Record<string, string>;
}

/**
 * The API key saved for this provider, resolved toward the hosts the test
 * about to run sends to (the typed base URL, or the provider's own API), or ""
 * when none is saved.
 */
async function savedProviderKey(
  userId: string,
  provider: string,
  typed: Record<string, string>,
): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: rows } = await supabaseAdmin
    .from("integrations")
    .select("config")
    .eq("user_id", userId)
    .eq("type", "llm_provider")
    .eq("provider", provider)
    .order("is_active", { ascending: false })
    .limit(1);
  const saved = rows?.[0]?.config as Record<string, unknown> | null | undefined;
  if (!saved) return "";
  const { resolveIntegrationConfig } = await import("./providers/integrationConfig.server");
  const { integrationHosts } = await import("./providers/integrationHosts");
  const cfg = await resolveIntegrationConfig(userId, "llm_provider", saved, {
    sendTo: () => integrationHosts("llm_provider", provider)(typed),
  });
  return typeof cfg.api_key === "string" ? cfg.api_key.trim() : "";
}

const resolveFailure = (e: unknown): TestResult => ({
  ok: false,
  detail: e instanceof Error ? e.message : "Could not resolve the secret",
});

type AuthResult = { ok: true; userId: string } | { ok: false; detail: string };

async function validateAccessToken(accessToken: unknown): Promise<AuthResult> {
  const token = typeof accessToken === "string" ? accessToken.trim() : "";
  if (!token) return { ok: false, detail: "You must be signed in to test integrations" };

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    return { ok: false, detail: "Server auth configuration is missing" };
  }

  const supabase = createClient<Database>(
    url,
    key,
    withNulSafeFetch({
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    }),
  );

  const { data, error } = await supabase.auth.getClaims(token);
  if (error || !data?.claims?.sub) {
    return {
      ok: false,
      detail: callerFailure(error, "Your session is invalid or expired. Please sign in again."),
    };
  }

  return { ok: true, userId: data.claims.sub };
}

/**
 * Per-user rate limit shared by every connection-test endpoint. The tests
 * fetch user-supplied URLs from inside the server's network (SSRF-guarded,
 * but still an oracle), so an authed user must not get an unthrottled probe
 * loop. In-process sliding window — per instance, like every other limit in
 * the OSS build. Returns a TestResult to surface, or null to proceed.
 */
export async function integrationTestGate(userId: string): Promise<TestResult | null> {
  const { rateLimited, envInt } = await import("./rateLimit.server");
  if (rateLimited(`integration-test:${userId}`, envInt("INTEGRATION_TEST_PER_MINUTE", 10))) {
    return {
      ok: false,
      detail: "Too many connection tests in the last minute — wait a moment and try again.",
    };
  }
  return null;
}

type ValidatedInput =
  | { __validationError: true; detail: string }
  | {
      __validationError?: undefined;
      provider: z.infer<typeof ProviderEnum>;
      access_token: string;
      config: Record<string, string>;
    };

export const testIntegrationKey = createServerFn({ method: "POST" })
  // Wrap parse in try/catch so a Zod failure returns a TestResult instead
  // of throwing — otherwise the client sees the raw error and shows the
  // infamous "Server returned ok=false but no detail".
  .validator((input: unknown): ValidatedInput => {
    const parsed = TestSchema.safeParse(input);
    if (!parsed.success) {
      return {
        __validationError: true,
        detail: `Input validation failed: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
      };
    }
    // Strip empty string + undefined values so adapters get a clean config.
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.data.config)) {
      if (typeof v === "string" && v.length > 0) cleaned[k] = v;
    }
    return {
      provider: parsed.data.provider,
      access_token: parsed.data.access_token,
      config: cleaned,
    };
  })
  .handler(async ({ data }): Promise<TestResult> => {
    if (data.__validationError) {
      console.error(`[testIntegrationKey] validation failed: ${data.detail}`);
      return { ok: false, detail: data.detail };
    }
    const auth = await validateAccessToken(data.access_token);
    if (!auth.ok) return { ok: false, detail: auth.detail };
    const limited = await integrationTestGate(auth.userId);
    if (limited) return limited;
    // Server-side log so we can see exactly which provider was tested and
    // what came back. Visible in dev-server.log + worker logs.
    console.log(
      `[testIntegrationKey] user=${auth.userId} provider=${data.provider} keys=${Object.keys(data.config).join(",")}`,
    );
    let config: Record<string, string>;
    try {
      config = await resolveTypedConfig(auth.userId, "llm_provider", data.provider, data.config);
      if (!(config.api_key ?? "").trim()) {
        // Blank = the saved key, as the gateway's Test does: a key saved
        // before is never sent back to the form, so re-testing must not mean
        // testing with none (and marking a working provider failed). It goes
        // where this test sends, so a shared secret in it resolves only if its
        // owner allowed that host.
        const saved = await savedProviderKey(auth.userId, data.provider, config);
        if (saved) config = { ...config, api_key: saved };
      }
    } catch (e) {
      return resolveFailure(e);
    }
    try {
      const { runProviderTest } = await import("./integrations/testAdapters.server");
      const result = await runProviderTest(data.provider, config);
      console.log(
        `[testIntegrationKey] provider=${data.provider} ok=${result.ok} detail=${result.detail.slice(0, 200)}`,
      );
      return result;
    } catch (e) {
      // Surface the full error including name so the user sees something
      // actionable instead of a blank "Could not connect" message.
      const err = e as Error;
      const name = err?.name || "Error";
      const msg = err?.message || String(e);
      const detail = `${name}: ${msg}`;
      console.error(`[testIntegrationKey] threw for provider=${data.provider}:`, err);
      return { ok: false, detail };
    }
  });

// Live-test an n8n instance by hitting GET /api/v1/workflows. The returned
// workflow count is surfaced in the UI so the user knows the integration
// is real and what's reachable.
export const testN8nInstance = createServerFn({ method: "POST" })
  .validator((input: unknown) => N8nTestSchema.parse(input))
  .handler(async ({ data }): Promise<TestResult & { workflowCount?: number }> => {
    const auth = await validateAccessToken(data.access_token);
    if (!auth.ok) return { ok: false, detail: auth.detail };
    const limited = await integrationTestGate(auth.userId);
    if (limited) return limited;
    let typed: Record<string, string>;
    try {
      typed = await resolveTypedConfig(auth.userId, "n8n", "n8n", {
        instance_url: data.instance_url,
        webhook_token: data.webhook_token,
      });
    } catch (e) {
      return resolveFailure(e);
    }
    let token = typed.webhook_token ?? "";
    if (!token.trim() && data.auth_type !== "none") {
      // Blank = the saved token, as the gateway's Test does: a token kept
      // encrypted from before is never sent back to the page, so re-testing
      // must not mean testing with none. It goes to the URL being tested, so
      // a shared secret in it resolves only if its owner allowed that host.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { resolveIntegrationConfig } = await import("./providers/integrationConfig.server");
      const { data: row } = await supabaseAdmin
        .from("integrations")
        .select("config")
        .eq("user_id", auth.userId)
        .eq("type", "n8n")
        .maybeSingle();
      if (row?.config) {
        try {
          const cfg = (await resolveIntegrationConfig(
            auth.userId,
            "n8n",
            row.config as Record<string, unknown>,
            { sendTo: () => [typed.instance_url] },
          )) as { webhook_token?: string };
          token = cfg.webhook_token ?? "";
        } catch (e) {
          return resolveFailure(e);
        }
      }
    }
    const { testN8nCore } = await import("./integrations/testAdapters.server");
    return testN8nCore({
      instance_url: typed.instance_url,
      webhook_token: token,
      auth_type: data.auth_type,
    });
  });

// Live-test an MLflow tracking server (R534) before its connection is saved.
export const testMlflowServer = createServerFn({ method: "POST" })
  .validator((input: unknown) => MlflowTestSchema.parse(input))
  .handler(
    async ({ data }): Promise<TestResult & { version?: string | null; artifacts?: boolean }> => {
      const auth = await validateAccessToken(data.access_token);
      if (!auth.ok) return { ok: false, detail: auth.detail };
      const limited = await integrationTestGate(auth.userId);
      if (limited) return limited;
      const { integrationHosts } = await import("./providers/integrationHosts");
      const sendTo = integrationHosts("mlflow");
      let typed: Record<string, string>;
      try {
        typed = await resolveTypedConfig(auth.userId, "mlflow", "mlflow", {
          tracking_uri: data.tracking_uri,
          token: data.token,
          password: data.password,
        });
      } catch (e) {
        return resolveFailure(e);
      }
      const secretField =
        data.auth === "token" ? "token" : data.auth === "basic" ? "password" : null;
      if (secretField && !(typed[secretField] ?? "").trim() && data.id) {
        // Blank = the saved secret, which is never sent back to the page. It
        // goes to the URL being tested, so a shared secret in it resolves only
        // if its owner allowed that host.
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { resolveIntegrationConfig } = await import("./providers/integrationConfig.server");
        const { data: row } = await supabaseAdmin
          .from("integrations")
          .select("config")
          .eq("id", data.id)
          .eq("user_id", auth.userId)
          .eq("type", "mlflow")
          .maybeSingle();
        if (row?.config) {
          try {
            const cfg = (await resolveIntegrationConfig(
              auth.userId,
              "mlflow",
              row.config as Record<string, unknown>,
              { sendTo: () => sendTo({ tracking_uri: typed.tracking_uri }) },
            )) as Record<string, unknown>;
            typed[secretField] =
              typeof cfg[secretField] === "string" ? (cfg[secretField] as string) : "";
          } catch (e) {
            return resolveFailure(e);
          }
        }
      }
      const { testMlflowCore } = await import("./integrations/testAdapters.server");
      return testMlflowCore({
        tracking_uri: typed.tracking_uri,
        auth: data.auth,
        username: data.username,
        token: typed.token,
        password: typed.password,
      });
    },
  );

// Live-test a Kubeflow Pipelines server (R540) before its connection is saved.
export const testKubeflowServer = createServerFn({ method: "POST" })
  .validator((input: unknown) => KubeflowTestSchema.parse(input))
  .handler(
    async ({
      data,
    }): Promise<
      TestResult & { version?: string | null; pipelines?: number; multiUser?: boolean }
    > => {
      const auth = await validateAccessToken(data.access_token);
      if (!auth.ok) return { ok: false, detail: auth.detail };
      const limited = await integrationTestGate(auth.userId);
      if (limited) return limited;
      const { integrationHosts } = await import("./providers/integrationHosts");
      const sendTo = integrationHosts("kubeflow");
      let typed: Record<string, string>;
      try {
        typed = await resolveTypedConfig(auth.userId, "kubeflow", "kubeflow", {
          api_url: data.api_url,
          token: data.token,
        });
      } catch (e) {
        return resolveFailure(e);
      }
      if (data.auth === "token" && !(typed.token ?? "").trim() && data.id) {
        // Blank = the saved token, which is never sent back to the page. It
        // goes to the address being tested, so a shared secret in it resolves
        // only if its owner allowed that host.
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { resolveIntegrationConfig } = await import("./providers/integrationConfig.server");
        const { data: row } = await supabaseAdmin
          .from("integrations")
          .select("config")
          .eq("id", data.id)
          .eq("user_id", auth.userId)
          .eq("type", "kubeflow")
          .maybeSingle();
        if (row?.config) {
          try {
            const cfg = (await resolveIntegrationConfig(
              auth.userId,
              "kubeflow",
              row.config as Record<string, unknown>,
              { sendTo: () => sendTo({ api_url: typed.api_url }) },
            )) as Record<string, unknown>;
            typed.token = typeof cfg.token === "string" ? cfg.token : "";
          } catch (e) {
            return resolveFailure(e);
          }
        }
      }
      const { testKubeflowCore } = await import("./integrations/testAdapters.server");
      return testKubeflowCore({
        api_url: typed.api_url,
        auth: data.auth,
        token: typed.token,
        namespace: data.namespace,
      });
    },
  );

// Live-test a Firecrawl API key with a cheap 1-result search so the user knows
// the key works before we mark the connector active.
export const testFirecrawlKey = createServerFn({ method: "POST" })
  .validator((input: unknown) => FirecrawlTestSchema.parse(input))
  .handler(async ({ data }): Promise<TestResult> => {
    const auth = await validateAccessToken(data.access_token);
    if (!auth.ok) return { ok: false, detail: auth.detail };
    const limited = await integrationTestGate(auth.userId);
    if (limited) return limited;
    let apiKey: string;
    try {
      apiKey =
        (await resolveTypedConfig(auth.userId, "firecrawl", "firecrawl", { api_key: data.api_key }))
          .api_key ?? "";
    } catch (e) {
      return resolveFailure(e);
    }
    const { testFirecrawlCore } = await import("./integrations/testAdapters.server");
    return testFirecrawlCore(apiKey);
  });

export const testTavilyKey = createServerFn({ method: "POST" })
  .validator((input: unknown) => FirecrawlTestSchema.parse(input))
  .handler(async ({ data }): Promise<TestResult> => {
    const auth = await validateAccessToken(data.access_token);
    if (!auth.ok) return { ok: false, detail: auth.detail };
    const limited = await integrationTestGate(auth.userId);
    if (limited) return limited;
    let apiKey: string;
    try {
      apiKey =
        (await resolveTypedConfig(auth.userId, "tavily", "tavily", { api_key: data.api_key }))
          .api_key ?? "";
    } catch (e) {
      return resolveFailure(e);
    }
    const { testTavilyCore } = await import("./integrations/testAdapters.server");
    return testTavilyCore(apiKey);
  });

/**
 * Whether this deployment searches the web through Bedrock AgentCore, and
 * where; with `check`, one real search, to show that the app's role may.
 */
export const agentcoreSearchStatus = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({ access_token: z.string().min(1).max(10000), check: z.boolean().default(false) })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ region: string | null; test: TestResult | null }> => {
    const auth = await validateAccessToken(data.access_token);
    if (!auth.ok) return { region: null, test: { ok: false, detail: auth.detail } };
    const { agentcoreSearch, agentcoreSearchRegion } =
      await import("@/utils/tools/agentcoreSearch.server");
    let region: string | null;
    try {
      region = agentcoreSearchRegion();
    } catch (e) {
      return { region: null, test: { ok: false, detail: (e as Error).message } };
    }
    if (!region || !data.check) return { region, test: null };
    const limited = await integrationTestGate(auth.userId);
    if (limited) return { region, test: limited };
    const found = await agentcoreSearch("AWS Well-Architected Framework", 1, region);
    return {
      region,
      test: found.ok
        ? { ok: true, detail: "A search came back. Agents search with it now." }
        : { ok: false, detail: found.error },
    };
  });

// Live-test an LLM gateway with the same base URL + key the chat path will
// use. The gateway was the only connector saved without a real roundtrip —
// backwards, given that a misconfigured gateway can take EVERY routed LLM
// call down at once. A blank api_key tests against the saved encrypted key.
export const testLlmGateway = createServerFn({ method: "POST" })
  .validator((input: unknown) => GatewayTestSchema.parse(input))
  .handler(async ({ data }): Promise<TestResult> => {
    const auth = await validateAccessToken(data.access_token);
    if (!auth.ok) return { ok: false, detail: auth.detail };
    const limited = await integrationTestGate(auth.userId);
    if (limited) return limited;
    let typed: Record<string, string>;
    try {
      typed = await resolveTypedConfig(auth.userId, "llm_gateway", null, {
        base_url: data.base_url,
        api_key: data.api_key.trim(),
      });
    } catch (e) {
      return resolveFailure(e);
    }
    let apiKey = (typed.api_key ?? "").trim();
    if (!apiKey) {
      // Fall back to the stored (encrypted) key so users can re-validate
      // without re-typing it.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { resolveIntegrationConfig } = await import("./providers/integrationConfig.server");
      const { data: row } = await supabaseAdmin
        .from("integrations")
        .select("config")
        .eq("user_id", auth.userId)
        .eq("type", "llm_gateway")
        .maybeSingle();
      if (row?.config) {
        try {
          // The test sends this key to data.base_url, which the caller
          // supplies, so a {{secret:NAME}} the caller only has shared access
          // to resolves only when its owner allowed that host (R419), rather
          // than being forwarded to a server they could control
          // (VA-2026-10-25-11).
          const cfg = (await resolveIntegrationConfig(
            auth.userId,
            "llm_gateway",
            row.config as Record<string, unknown>,
            { sendTo: () => [data.base_url] },
          )) as { api_key?: string };
          apiKey = (cfg.api_key ?? "").trim();
        } catch (e) {
          return {
            ok: false,
            detail: e instanceof Error ? e.message : "Could not resolve the saved gateway key.",
          };
        }
      }
      if (!apiKey) return { ok: false, detail: "No gateway API key entered or saved yet." };
    }
    const { testGatewayCore } = await import("./integrations/testAdapters.server");
    return testGatewayCore({
      base_url: typed.base_url,
      api_key: apiKey,
      provider: data.provider,
    });
  });

// Live-test a notification channel by posting a visible test message to the
// webhook — the same payload builder real sends use.
const NotificationTestSchema = z.object({
  access_token: z.string().min(1).max(10000),
  provider: z.enum(["slack", "teams", "discord", "webhook"]),
  webhook_url: z.string().max(1000).default(""),
});

export const testNotificationChannel = createServerFn({ method: "POST" })
  .validator((input: unknown) => NotificationTestSchema.parse(input))
  .handler(async ({ data }): Promise<TestResult> => {
    const auth = await validateAccessToken(data.access_token);
    if (!auth.ok) return { ok: false, detail: auth.detail };
    const limited = await integrationTestGate(auth.userId);
    if (limited) return limited;
    let url: string;
    try {
      // A webhook URL picked as a secret resolves only if the caller owns it,
      // as the saved one below does: it is the destination and the credential.
      url = (
        (
          await resolveTypedConfig(auth.userId, "notification", data.provider, {
            webhook_url: data.webhook_url.trim(),
          })
        ).webhook_url ?? ""
      ).trim();
    } catch (e) {
      return resolveFailure(e);
    }
    if (!url) {
      // Blank = re-validate the saved (encrypted) webhook URL.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { resolveIntegrationConfig } = await import("./providers/integrationConfig.server");
      const { data: row } = await supabaseAdmin
        .from("integrations")
        .select("config")
        .eq("user_id", auth.userId)
        .eq("type", "notification")
        .eq("provider", data.provider)
        .maybeSingle();
      if (row?.config) {
        try {
          // A webhook URL is the destination and the credential at once, so a
          // {{secret:NAME}} in it resolves only if the caller owns the secret:
          // a shared one would be sent wherever they point the test
          // (VA-2026-10-25-11). Notification configs have no field a shared
          // secret may fill (integrationConfig.server.ts).
          const cfg = (await resolveIntegrationConfig(
            auth.userId,
            "notification",
            row.config as Record<string, unknown>,
          )) as { webhook_url?: string };
          url = (cfg.webhook_url ?? "").trim();
        } catch (e) {
          return {
            ok: false,
            detail: e instanceof Error ? e.message : "Could not resolve the saved webhook URL.",
          };
        }
      }
      if (!url) return { ok: false, detail: "No webhook URL entered or saved yet." };
    }
    const { testNotificationCore } = await import("./integrations/testAdapters.server");
    return testNotificationCore(data.provider, url);
  });

// LLM credentials shared WITH the signed-in user via IAM grants. Names and
// owner emails only — the grantee can use a shared key (resolution happens
// server-side at call time) but can never read it.
export const listSharedProviders = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ access_token: z.string().min(1).max(10000) }).parse(input),
  )
  .handler(
    async ({
      data,
    }): Promise<
      { ok: true; shared: { provider: string; owner_email: string | null }[] } | { ok: false }
    > => {
      const auth = await validateAccessToken(data.access_token);
      if (!auth.ok) return { ok: false };
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { resolveGrantedResourceIds } = await import("./iam.server");
      const [integIds, credIds] = await Promise.all([
        resolveGrantedResourceIds(supabaseAdmin, auth.userId, "integration"),
        resolveGrantedResourceIds(supabaseAdmin, auth.userId, "provider_credential"),
      ]);
      const shared: { provider: string; owner: string }[] = [];
      if (integIds.size > 0) {
        const { data: rows } = await supabaseAdmin
          .from("integrations")
          .select("provider, user_id")
          .in("id", [...integIds])
          .eq("type", "llm_provider")
          .eq("is_active", true);
        for (const r of rows ?? [])
          if (r.provider && r.user_id !== auth.userId)
            shared.push({ provider: r.provider, owner: r.user_id });
      }
      if (credIds.size > 0) {
        const { data: rows } = await supabaseAdmin
          .from("provider_credentials")
          .select("provider, user_id")
          .in("id", [...credIds]);
        for (const r of rows ?? [])
          if (r.user_id !== auth.userId)
            // The UI uses "vertex_ai" where the API uses "vertex".
            shared.push({
              provider: r.provider === "vertex" ? "vertex_ai" : r.provider,
              owner: r.user_id,
            });
      }
      // Resolve owner emails (few distinct owners; bounded lookups).
      const owners = [...new Set(shared.map((s) => s.owner))].slice(0, 20);
      const emailById = new Map<string, string | null>();
      await Promise.all(
        owners.map(async (id) => {
          try {
            const { data: u } = await supabaseAdmin.auth.admin.getUserById(id);
            emailById.set(id, u.user?.email ?? null);
          } catch {
            emailById.set(id, null);
          }
        }),
      );
      return {
        ok: true,
        shared: shared.map((s) => ({
          provider: s.provider,
          owner_email: emailById.get(s.owner) ?? null,
        })),
      };
    },
  );

// Save an integration row with any secret config field (api_key /
// webhook_token) encrypted at rest. The browser used to write integrations
// directly in plaintext; it now posts here. Leaving a secret field blank on an
// update keeps the previously-stored (encrypted) value, so users can edit
// non-secret fields without re-typing keys.
const SaveIntegrationSchema = z.object({
  access_token: z.string().min(1).max(10000),
  id: z.string().uuid().optional(),
  type: z.string().min(1).max(60),
  provider: z.string().max(60).default(""),
  name: z.string().max(120).default(""),
  config: z.record(z.string(), z.any()).default({}),
  is_active: z.boolean().default(true),
});

/** Types that must have at most one row per user (per provider for llm_provider). */
const SINGLETON_TYPES = new Set(["llm_gateway", "n8n", "firecrawl", "tavily"]);

/**
 * Non-secret facts about a save, for the audit trail. URLs are where traffic
 * goes (audit-worthy); key VALUES never appear — only whether one was rotated.
 */
function auditDetailFor(
  type: string,
  config: Record<string, unknown>,
  secretFields: string[],
): Record<string, unknown> {
  const detail: Record<string, unknown> = {};
  for (const k of [
    "base_url",
    "instance_url",
    "endpoint",
    "tracking_uri",
    "provider",
    "auth_type",
  ]) {
    const v = config[k];
    if (typeof v === "string" && v) detail[k] = v.slice(0, 300);
  }
  detail.secret_rotated = secretFields.some((f) => {
    const v = config[f];
    return typeof v === "string" && v.length > 0;
  });
  return detail;
}

/**
 * Core of saveIntegration, after authentication. Exported as a plain function
 * so the save/upsert/audit logic is directly testable; only ever call it with
 * a userId your caller has verified.
 */
export async function saveIntegrationForUser(
  userId: string,
  data: Omit<z.infer<typeof SaveIntegrationSchema>, "access_token">,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { encryptIntegrationConfig, preserveBlankSecrets, integrationSecretFields } =
    await import("./providers/integrationConfig.server");
  const { auditEvent } = await import("./audit.server");

  // Resolve the row this save targets. When the client passes no id (or a
  // stale one), fall back to the singleton lookup by (type[, provider]) —
  // this is what makes "blank secret keeps the saved key" work on every
  // path and what prevents duplicate rows from ever being created (the
  // partial unique indexes are the backstop, not the mechanism).
  let targetId: string | null = null;
  let existingConfig: Record<string, unknown> | null = null;
  // FOUND IN R254. Both reads below dropped their errors. A blank secret
  // field means "keep the saved one", and that promise is kept by merging with
  // the row read here; a failed read left nothing to merge with, the save fell
  // through to an insert, the unique index refused it, and the retry UPDATED
  // the saved row with blanks where its secrets were. An edit that only
  // renamed a provider erased its API key. A row that could not be read is not
  // a row that is not there.
  const unreadable = (e: { message: string }) => ({
    ok: false as const,
    error: `Could not read the saved integration, so nothing was saved (a blank secret field would have erased the stored one): ${e.message}`,
  });
  if (data.id) {
    const { data: ex, error: exErr } = await supabaseAdmin
      .from("integrations")
      .select("id, config")
      .eq("id", data.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (exErr) return unreadable(exErr);
    if (ex) {
      targetId = ex.id;
      existingConfig = (ex.config ?? null) as Record<string, unknown> | null;
    }
  }
  if (!targetId && (SINGLETON_TYPES.has(data.type) || data.type === "llm_provider")) {
    let q = supabaseAdmin
      .from("integrations")
      .select("id, config")
      .eq("user_id", userId)
      .eq("type", data.type);
    if (data.type === "llm_provider") q = q.eq("provider", data.provider);
    const { data: rows, error: rowsErr } = await q
      .order("is_active", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(1);
    if (rowsErr) return unreadable(rowsErr);
    if (rows && rows.length > 0) {
      targetId = rows[0].id;
      existingConfig = (rows[0].config ?? null) as Record<string, unknown> | null;
    }
  }

  // Detect a rotated secret BEFORE encryption moves it out of the field.
  const detail = auditDetailFor(
    data.type,
    data.config as Record<string, unknown>,
    integrationSecretFields(data.type),
  );

  let cfg = await encryptIntegrationConfig(
    data.type,
    data.config as Record<string, unknown>,
    userId,
  );
  cfg = preserveBlankSecrets(data.type, cfg, existingConfig);

  const row = {
    config: cfg,
    is_active: data.is_active,
    name: data.name,
    provider: data.provider,
    type: data.type,
  };

  let savedId = targetId;
  if (targetId) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabaseAdmin.from("integrations") as any)
      .update(row)
      .eq("id", targetId)
      .eq("user_id", userId);
    if (error) return { ok: false, error: error.message };
  } else {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ins = await (supabaseAdmin.from("integrations") as any)
      .insert({ user_id: userId, ...row })
      .select("id")
      .single();
    if (ins.error) {
      // Unique-violation race (two concurrent saves): the other writer won
      // the insert — retry once as an update of that row.
      if (ins.error.code === "23505") {
        let rq = supabaseAdmin
          .from("integrations")
          .select("id, config")
          .eq("user_id", userId)
          .eq("type", data.type);
        if (data.type === "llm_provider") rq = rq.eq("provider", data.provider);
        const { data: winner, error: winnerErr } = await rq.limit(1).maybeSingle();
        if (winnerErr) return unreadable(winnerErr);
        if (winner) {
          // R254: the row being updated is the winner's, so a blank secret
          // keeps the WINNER's saved value. `row` was merged with nothing.
          const winnerRow = {
            ...row,
            config: preserveBlankSecrets(
              data.type,
              await encryptIntegrationConfig(
                data.type,
                data.config as Record<string, unknown>,
                userId,
              ),
              (winner.config ?? null) as Record<string, unknown> | null,
            ),
          };
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { error: updErr } = await (supabaseAdmin.from("integrations") as any)
            .update(winnerRow)
            .eq("id", winner.id)
            .eq("user_id", userId);
          if (updErr) return { ok: false, error: updErr.message };
          savedId = winner.id;
        } else {
          return { ok: false, error: ins.error.message };
        }
      } else {
        return { ok: false, error: ins.error.message };
      }
    } else {
      savedId = ins.data.id as string;
    }
  }

  // Service-role writes skip the client-write DB trigger by design, so
  // this path MUST self-audit — connecting a provider key or repointing
  // the gateway URL (where prompts get sent) has to leave a trail.
  auditEvent({
    userId,
    action: targetId ? "integration.update" : "integration.create",
    resourceType: "integration",
    resourceId: savedId ?? undefined,
    resourceName: data.name || data.type,
    detail: { type: data.type, is_active: data.is_active, ...detail },
  });
  return { ok: true, id: savedId! };
}

export const saveIntegration = createServerFn({ method: "POST" })
  .validator((input: unknown) => SaveIntegrationSchema.parse(input))
  .handler(async ({ data }): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    const auth = await validateAccessToken(data.access_token);
    if (!auth.ok) return { ok: false, error: auth.detail };
    // A new model provider row takes the operator's private-path default when
    // the caller did not say (GENAI_REQUIRE_PRIVATE); existing rows never do.
    if (data.type === "llm_provider" && !data.id && data.config.require_private === undefined) {
      const dflt = /^(1|true|yes)$/i.test(process.env.GENAI_REQUIRE_PRIVATE ?? "");
      data.config = { ...data.config, require_private: dflt ? "true" : "false" };
    }
    return saveIntegrationForUser(auth.userId, data);
  });

// Post-turn notification to an agent's n8n webhook. Called from server-side
// handlers after an assistant reply so workflows can log, route, or react to
// the conversation.
//
// Delivery semantics: the payload carries prompt + response, so the receiver
// should be able to VERIFY it actually came from this server — when the
// operator sets WEBHOOK_SIGNING_SECRET, every delivery is HMAC-signed
// (X-AgentSwarms-Signature: v1=hex(hmac_sha256(secret, "<ts>.<body>")),
// X-AgentSwarms-Timestamp: <ms epoch>). One retry on network error / 5xx with
// a short backoff; 4xx never retries (the receiver rejected it). The whole
// call stays inside the request lifetime, so the budget is deliberately tight.
export async function notifyN8nWebhook(opts: {
  webhookUrl: string;
  authHeader?: string | null;
  payload: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<{ ok: boolean; status?: number; detail?: string }> {
  const url = (opts.webhookUrl || "").trim();
  if (!url) return { ok: false, detail: "No webhook URL" };
  const body = JSON.stringify(opts.payload);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.authHeader) headers["Authorization"] = opts.authHeader;
  const secret = (process.env.WEBHOOK_SIGNING_SECRET ?? "").trim();
  if (secret) {
    const { createHmac } = await import("node:crypto");
    const ts = Date.now().toString();
    headers["X-AgentSwarms-Timestamp"] = ts;
    headers["X-AgentSwarms-Signature"] =
      "v1=" + createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  }
  // SSRF-guarded (the webhook URL is user-authored) with its own short budget.
  const { guardedFetch } = await import("./integrations/testAdapters.server");
  let lastDetail = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 500));
    try {
      const r = await guardedFetch(url, { method: "POST", headers, body }, opts.timeoutMs ?? 5000);
      if (r.ok || r.status < 500) return { ok: r.ok, status: r.status };
      lastDetail = `HTTP ${r.status}`;
    } catch (e) {
      lastDetail = (e as Error).message;
    }
  }
  return { ok: false, detail: lastDetail };
}
