// Server-only Sign in with ChatGPT / ChatGPT plan provider.
//
// This module follows the open-source SIWC flow documented by OpenAI:
// dynamic client registration, loopback OAuth on 127.0.0.1, PKCE + state +
// nonce, ID-token verification, rotating refresh tokens, and Responses API
// inference with store=false and stream=true.  It intentionally has no
// dependency on ChatGPT's private backend endpoints or on Codex sessions.

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ensureChatGPTHostId } from "@/utils/chatgptHost.server";
import { encryptJson, openEnvelope } from "@/utils/providers/crypto.server";
import { providerFetch } from "@/utils/ssrfGuard.server";
import type { RichChatMessage } from "@/utils/providers/types";
import type { AgentToolContext, ToolDef, ToolHandler } from "@/utils/tools/registry.server";
import {
  capToolResult,
  frameUntrustedResult,
  resolveToolName,
  TOOL_SAFETY_RULE,
  askFrame,
} from "@/utils/tools/loop.server";
import type { ToolEvent } from "@/utils/tools/loop.server";
import { ASK_USER_TOOL, askText, readAsk } from "@/lib/askUser";
import { toolResultFailed } from "@/lib/toolResultFailed";
import { NOT_PROPOSED } from "@/lib/assistantActions";
import { mlToolData } from "@/lib/mlToolResult";
import { extractToolSources } from "@/utils/tools/sources";

const AUTH_BASE = "https://auth.openai.com";
const AUTHORIZE_ENDPOINT = `${AUTH_BASE}/api/accounts/authorize`;
const TOKEN_ENDPOINT = `${AUTH_BASE}/api/accounts/oauth/token`;
const OIDC_CONFIGURATION = `${AUTH_BASE}/.well-known/openid-configuration`;
const RESOURCE = "https://api.openai.com/v1";
const RESPONSES_ENDPOINT = `${RESOURCE}/responses`;
const MODELS_ENDPOINT = `${RESOURCE}/models`;
const REQUIRED_SHARING_SCOPE = "chatgpt.tokens.use.direct";
const APP_NAME = "AgentSwarms";
const DEFAULT_CALLBACK_PORT = "8080";
const CALLBACK_PATH = "/api/chatgpt/callback";
const OAUTH_ATTEMPT_TTL_MS = 10 * 60 * 1000;
const REFRESH_SKEW_MS = 60 * 1000;

export const CHATGPT_PLAN_PROVIDER = "chatgpt_plan" as const;

type OAuthContext = {
  codeVerifier: string;
  nonce: string;
  clientId: string;
  extAgentHostId: string;
  redirectUri: string;
  connectionId: string | null;
};

type OAuthCredentials = {
  access_token: string;
  refresh_token?: string;
  id_token: string;
  token_type: string;
};

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  token_type?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

type OidcIdentity = {
  issuer: string;
  subject: string;
  email: string | null;
  name: string | null;
  picture: string | null;
};

type ConnectionRow = {
  id: string;
  user_id: string;
  client_id: string;
  subject: string;
  email: string | null;
  name: string | null;
  picture: string | null;
  ext_agent_host_id: string;
  credentials: unknown;
  scopes: string[];
  expires_at: string | null;
  is_active: boolean;
  is_selected: boolean;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ChatGPTPlanConnection = {
  id: string;
  email: string | null;
  name: string | null;
  picture: string | null;
  clientId: string;
  scopes: string[];
  sharing: boolean;
  isSelected: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
};

export type ResponsesInputItem =
  | { role: "user" | "assistant" | "developer"; content: string | ResponsesContentPart[] }
  | { type: "additional_tools"; role: "developer"; tools: Array<Record<string, unknown>> }
  | { type: "function_call"; id?: string; call_id: string; name: string; arguments: string }
  | { type: "function_call_output"; call_id: string; output: string };

export type ResponsesContentPart =
  { type: "input_text" | "output_text"; text: string } | { type: "input_image"; image_url: string };

export type ResponsesFunctionCall = {
  type: "function_call";
  id?: string;
  call_id: string;
  name: string;
  arguments: string;
};

export type ResponsesRound = {
  text: string;
  functionCalls: ResponsesFunctionCall[];
  outputItems: unknown[];
  usage: { input_tokens: number; output_tokens: number };
};

export class ChatGPTPlanError extends Error {
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, opts: { code?: string; status?: number } = {}) {
    super(message);
    this.name = "ChatGPTPlanError";
    this.code = opts.code;
    this.status = opts.status;
  }
}

function chatGPTErrorMessage(code: string | undefined, detail: string): string {
  switch (code) {
    case "subscription_sharing_user_not_eligible":
      return "This ChatGPT account is not eligible for ChatGPT plan usage in AgentSwarms.";
    case "subscription_sharing_usage_limit_exceeded":
    case "subscription_sharing_usage_unavailable":
      return "The ChatGPT plan usage limit is reached or temporarily unavailable. Review usage in ChatGPT Settings → Usage and try again later.";
    case "subscription_sharing_unsupported_capability":
      return `This ChatGPT plan route does not support the requested capability. ${detail}`.trim();
    case "invalid_grant":
      return "The ChatGPT authorization expired. Reconnect this account.";
    default:
      return detail;
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===";
  const binary = atob(padded.slice(0, padded.length - (padded.length % 4)));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function randomToken(bytes = 32): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
  return base64Url(digest);
}

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function callbackUri(): string {
  const configured = process.env.CHATGPT_OAUTH_REDIRECT_URI?.trim();
  const uri =
    configured || `http://127.0.0.1:${process.env.PORT || DEFAULT_CALLBACK_PORT}${CALLBACK_PATH}`;
  const parsed = new URL(uri);
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1") {
    throw new ChatGPTPlanError(
      "CHATGPT_OAUTH_REDIRECT_URI must be an HTTP loopback URL on 127.0.0.1",
    );
  }
  return parsed.toString().replace(/\/$/, "");
}

function appRedirect(status: string): string {
  const base = process.env.PUBLIC_APP_URL?.trim() || new URL(callbackUri()).origin;
  const url = new URL("/integrations", base);
  url.searchParams.set("chatgpt", status);
  return url.toString();
}

async function loadConnection(
  userId: string,
  connectionId?: string | null,
): Promise<ConnectionRow> {
  let query = supabaseAdmin
    .from("chatgpt_connections")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true);
  if (connectionId) query = query.eq("id", connectionId);
  const { data, error } = await query
    .order("is_selected", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new ChatGPTPlanError(`Could not read ChatGPT connection: ${error.message}`);
  if (!data) throw new ChatGPTPlanError("Connect a ChatGPT account before using this provider.");
  return data as ConnectionRow;
}

async function credentialsFor(row: ConnectionRow): Promise<OAuthCredentials> {
  const blob = jsonObject(row.credentials);
  if (typeof blob.ciphertext !== "string" || typeof blob.iv !== "string") {
    throw new ChatGPTPlanError(
      "The stored ChatGPT credentials are unreadable. Reconnect the account.",
    );
  }
  const credentials = await openEnvelope<OAuthCredentials>(
    {
      ciphertext: blob.ciphertext,
      iv: blob.iv,
      kid: typeof blob.kid === "string" ? blob.kid : undefined,
    },
    { owner: row.user_id },
  );
  if (!credentials.access_token || !credentials.id_token) {
    throw new ChatGPTPlanError(
      "The stored ChatGPT credentials are incomplete. Reconnect the account.",
    );
  }
  return credentials;
}

async function formRequest(endpoint: string, values: Record<string, string>): Promise<Response> {
  return providerFetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(values).toString(),
  });
}

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ChatGPTPlanError(`OpenAI returned an invalid response (${response.status}).`, {
      status: response.status,
    });
  }
}

async function readTokenResponse(
  response: Response,
): Promise<TokenResponse & { access_token: string }> {
  const data = await readJson<TokenResponse>(response);
  if (!response.ok || !data.access_token) {
    const detail = data.error_description || data.error || `HTTP ${response.status}`;
    throw new ChatGPTPlanError(
      `ChatGPT authorization failed: ${chatGPTErrorMessage(data.error, detail)}`,
      {
        code: data.error,
        status: response.status,
      },
    );
  }
  return { ...data, access_token: data.access_token };
}

type OidcConfiguration = {
  issuer: string;
  jwks_uri: string;
  revocation_endpoint?: string;
};

let oidcCache: { at: number; value: OidcConfiguration } | null = null;
async function oidcConfiguration(): Promise<OidcConfiguration> {
  if (oidcCache && oidcCache.at > Date.now() - 10 * 60 * 1000) return oidcCache.value;
  const response = await providerFetch(OIDC_CONFIGURATION);
  if (!response.ok) throw new ChatGPTPlanError("Could not load OpenAI OIDC configuration.");
  const value = await readJson<Partial<OidcConfiguration>>(response);
  if (!value.jwks_uri || !value.issuer)
    throw new ChatGPTPlanError("OpenAI OIDC configuration is incomplete.");
  const complete: OidcConfiguration = {
    issuer: value.issuer,
    jwks_uri: value.jwks_uri,
    revocation_endpoint: value.revocation_endpoint,
  };
  oidcCache = { at: Date.now(), value: complete };
  return complete;
}

async function verifyIdToken(
  idToken: string,
  clientId: string,
  nonce?: string,
): Promise<OidcIdentity> {
  const parts = idToken.split(".");
  if (parts.length !== 3)
    throw new ChatGPTPlanError("ChatGPT returned an invalid ID token.", {
      code: "invalid_id_token",
    });
  const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0]))) as {
    alg?: string;
    kid?: string;
  };
  const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1]))) as Record<
    string,
    unknown
  >;
  if (header.alg !== "RS256" || !header.kid) {
    throw new ChatGPTPlanError("ChatGPT returned an unsupported ID-token signature.", {
      code: "invalid_id_token",
    });
  }
  const configuration = await oidcConfiguration();
  const jwksResponse = await providerFetch(configuration.jwks_uri!);
  if (!jwksResponse.ok)
    throw new ChatGPTPlanError("Could not verify the ChatGPT ID token.", {
      code: "invalid_id_token",
    });
  const jwks = await readJson<{ keys?: JsonWebKey[] }>(jwksResponse);
  const jwk = (jwks.keys ?? []).find(
    (key) => (key as JsonWebKey & { kid?: string }).kid === header.kid,
  );
  if (!jwk)
    throw new ChatGPTPlanError("ChatGPT ID-token key is unknown.", { code: "invalid_id_token" });
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    decodeBase64Url(parts[2]) as unknown as BufferSource,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  const now = Math.floor(Date.now() / 1000);
  const audience = claims.aud;
  const audienceMatches = Array.isArray(audience)
    ? audience.includes(clientId)
    : audience === clientId;
  if (
    !valid ||
    claims.iss !== configuration.issuer ||
    !audienceMatches ||
    typeof claims.exp !== "number" ||
    claims.exp <= now ||
    (nonce !== undefined && claims.nonce !== nonce) ||
    typeof claims.sub !== "string" ||
    !claims.sub
  ) {
    throw new ChatGPTPlanError("ChatGPT ID-token validation failed.", { code: "invalid_id_token" });
  }
  return {
    issuer: configuration.issuer,
    subject: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
    name: typeof claims.name === "string" ? claims.name : null,
    picture: typeof claims.picture === "string" ? claims.picture : null,
  };
}

function scopeList(value: string | null | undefined): string[] {
  return [
    ...new Set(
      (value ?? "")
        .split(/[\s+]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

export async function startChatGPTPlanAuthorization(
  userId: string,
  connectionId?: string | null,
): Promise<{ url: string }> {
  const hostId = await ensureChatGPTHostId();
  const redirectUri = callbackUri();
  let clientId = "dynamic_agent_client";
  let idTokenHint: string | undefined;
  let loginHint: string | undefined;
  if (connectionId) {
    const row = await loadConnection(userId, connectionId);
    clientId = row.client_id;
    const credentials = await credentialsFor(row).catch(() => null);
    idTokenHint = credentials?.id_token;
    loginHint = row.email ?? undefined;
  }
  const codeVerifier = randomToken(48);
  const nonce = randomToken(32);
  const state = randomToken(32);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const context: OAuthContext = {
    codeVerifier,
    nonce,
    clientId,
    extAgentHostId: hostId,
    redirectUri,
    connectionId: connectionId ?? null,
  };
  const encrypted = await encryptJson(context, { owner: userId });
  const { error } = await supabaseAdmin.from("chatgpt_oauth_attempts").insert({
    state,
    user_id: userId,
    client_id: clientId,
    redirect_uri: redirectUri,
    context: encrypted,
    expires_at: new Date(Date.now() + OAUTH_ATTEMPT_TTL_MS).toISOString(),
  });
  if (error) throw new ChatGPTPlanError(`Could not start ChatGPT sign-in: ${error.message}`);

  const params = new URLSearchParams({
    client_id: clientId,
    ext_agent_host_id: hostId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    resource: RESOURCE,
    state,
    nonce,
    code_challenge_method: "S256",
    code_challenge: codeChallenge,
  });
  if (clientId === "dynamic_agent_client") params.set("agent_name_hint", APP_NAME);
  if (idTokenHint) params.set("id_token_hint", idTokenHint);
  if (loginHint) params.set("login_hint", loginHint);
  return { url: `${AUTHORIZE_ENDPOINT}?${params.toString()}` };
}

export async function finishChatGPTPlanAuthorization(callbackUrl: string): Promise<string> {
  const url = new URL(callbackUrl);
  const state = url.searchParams.get("state");
  if (!state) throw new ChatGPTPlanError("ChatGPT callback is missing state.");
  const { data: attempt, error } = await supabaseAdmin
    .from("chatgpt_oauth_attempts")
    .select("*")
    .eq("state", state)
    .maybeSingle();
  if (error || !attempt) throw new ChatGPTPlanError("ChatGPT sign-in state is invalid or expired.");
  if (new Date(attempt.expires_at).getTime() <= Date.now()) {
    await supabaseAdmin.from("chatgpt_oauth_attempts").delete().eq("id", attempt.id);
    throw new ChatGPTPlanError("ChatGPT sign-in expired. Start it again.");
  }
  const contextBlob = jsonObject(attempt.context);
  if (typeof contextBlob.ciphertext !== "string" || typeof contextBlob.iv !== "string") {
    throw new ChatGPTPlanError("ChatGPT sign-in state is unreadable.");
  }
  const context = await openEnvelope<OAuthContext>(
    {
      ciphertext: contextBlob.ciphertext,
      iv: contextBlob.iv,
      kid: typeof contextBlob.kid === "string" ? contextBlob.kid : undefined,
    },
    { owner: attempt.user_id },
  );
  const expectedRedirect = new URL(context.redirectUri);
  if (
    url.origin !== expectedRedirect.origin ||
    url.pathname !== expectedRedirect.pathname ||
    attempt.redirect_uri !== context.redirectUri
  ) {
    throw new ChatGPTPlanError("ChatGPT callback URI does not match the authorization attempt.");
  }

  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    await supabaseAdmin.from("chatgpt_oauth_attempts").delete().eq("id", attempt.id);
    if (oauthError === "access_denied")
      throw new ChatGPTPlanError("ChatGPT authorization was declined.", { code: oauthError });
    throw new ChatGPTPlanError(
      `ChatGPT authorization failed: ${url.searchParams.get("error_description") || oauthError}`,
      { code: oauthError },
    );
  }
  const code = url.searchParams.get("code");
  if (!code) throw new ChatGPTPlanError("ChatGPT callback is missing the authorization code.");
  const callbackClientId = url.searchParams.get("client_id");
  if (
    callbackClientId &&
    callbackClientId !== context.clientId &&
    context.clientId !== "dynamic_agent_client"
  ) {
    throw new ChatGPTPlanError("ChatGPT returned a different client registration.");
  }
  const issuedClientId = callbackClientId || context.clientId;
  if (issuedClientId === "dynamic_agent_client") {
    throw new ChatGPTPlanError("ChatGPT did not return the issued client ID for registration.");
  }
  const tokenResponse = await formRequest(TOKEN_ENDPOINT, {
    grant_type: "authorization_code",
    client_id: issuedClientId,
    code,
    code_verifier: context.codeVerifier,
    redirect_uri: context.redirectUri,
    resource: RESOURCE,
  });
  const tokens = await readTokenResponse(tokenResponse);
  if (!tokens.id_token)
    throw new ChatGPTPlanError("ChatGPT did not return an ID token.", { code: "invalid_id_token" });
  const identity = await verifyIdToken(tokens.id_token, issuedClientId, context.nonce);
  if (context.connectionId) {
    const old = await loadConnection(attempt.user_id, context.connectionId);
    if (old.subject !== identity.subject || old.client_id !== issuedClientId) {
      throw new ChatGPTPlanError(
        "The reauthorized ChatGPT account does not match the saved profile.",
      );
    }
  }
  const scopes = scopeList(tokens.scope || url.searchParams.get("scope"));
  const credentials = await encryptJson(
    {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      id_token: tokens.id_token,
      token_type: tokens.token_type || "Bearer",
    } satisfies OAuthCredentials,
    { owner: attempt.user_id },
  );
  const expiresAt = tokens.expires_in
    ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
    : null;
  // Clear the previous selection before the upsert because the database keeps
  // one selected profile per user with a partial unique index.
  await supabaseAdmin
    .from("chatgpt_connections")
    .update({ is_selected: false })
    .eq("user_id", attempt.user_id)
    .eq("is_active", true);
  const { data: saved, error: saveError } = await supabaseAdmin
    .from("chatgpt_connections")
    .upsert(
      {
        user_id: attempt.user_id,
        client_id: issuedClientId,
        subject: identity.subject,
        email: identity.email,
        name: identity.name,
        picture: identity.picture,
        ext_agent_host_id: context.extAgentHostId,
        credentials,
        scopes,
        expires_at: expiresAt,
        is_active: true,
        is_selected: false,
        last_used_at: new Date().toISOString(),
      },
      { onConflict: "user_id,client_id" },
    )
    .select("id")
    .single();
  if (saveError || !saved)
    throw new ChatGPTPlanError(
      `Could not save ChatGPT connection: ${saveError?.message ?? "no row returned"}`,
    );
  await supabaseAdmin
    .from("chatgpt_connections")
    .update({ is_selected: true })
    .eq("id", saved.id)
    .eq("user_id", attempt.user_id);
  await supabaseAdmin.from("chatgpt_oauth_attempts").delete().eq("id", attempt.id);
  return saved.id;
}

async function refreshConnection(
  row: ConnectionRow,
  credentials: OAuthCredentials,
): Promise<{ row: ConnectionRow; credentials: OAuthCredentials }> {
  if (!credentials.refresh_token)
    throw new ChatGPTPlanError("ChatGPT session expired. Reconnect the account.", {
      code: "reauthorize",
    });
  const response = await formRequest(TOKEN_ENDPOINT, {
    grant_type: "refresh_token",
    client_id: row.client_id,
    refresh_token: credentials.refresh_token,
    resource: RESOURCE,
  });
  const tokens = await readTokenResponse(response);
  const nextCredentials: OAuthCredentials = {
    access_token: tokens.access_token!,
    refresh_token: tokens.refresh_token || credentials.refresh_token,
    id_token: tokens.id_token || credentials.id_token,
    token_type: tokens.token_type || credentials.token_type || "Bearer",
  };
  if (tokens.id_token) {
    const refreshedIdentity = await verifyIdToken(tokens.id_token, row.client_id);
    if (refreshedIdentity.subject !== row.subject) {
      throw new ChatGPTPlanError("ChatGPT refresh returned a different account identity.");
    }
  }
  const sealed = await encryptJson(nextCredentials, { owner: row.user_id });
  const scopes = scopeList(tokens.scope || row.scopes.join(" "));
  const expiresAt = tokens.expires_in
    ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
    : row.expires_at;
  const { data, error } = await supabaseAdmin
    .from("chatgpt_connections")
    .update({
      credentials: sealed,
      scopes,
      expires_at: expiresAt,
      updated_at: new Date().toISOString(),
      is_active: true,
    })
    .eq("id", row.id)
    .eq("user_id", row.user_id)
    .select("*")
    .single();
  if (error || !data)
    throw new ChatGPTPlanError(
      `Could not save refreshed ChatGPT credentials: ${error?.message ?? "no row returned"}`,
    );
  return { row: data as ConnectionRow, credentials: nextCredentials };
}

const refreshLocks = new Map<
  string,
  Promise<{ row: ConnectionRow; credentials: OAuthCredentials }>
>();
async function usableConnection(
  userId: string,
): Promise<{ row: ConnectionRow; credentials: OAuthCredentials }> {
  const row = await loadConnection(userId);
  const credentials = await credentialsFor(row);
  const expiry = row.expires_at ? new Date(row.expires_at).getTime() : 0;
  if (expiry && expiry > Date.now() + REFRESH_SKEW_MS) return { row, credentials };
  if (!refreshLocks.has(row.id)) {
    refreshLocks.set(
      row.id,
      refreshConnection(row, credentials).finally(() => refreshLocks.delete(row.id)),
    );
  }
  return refreshLocks.get(row.id)!;
}

function sharingEnabled(row: ConnectionRow): boolean {
  return row.is_active && row.scopes.includes(REQUIRED_SHARING_SCOPE);
}

async function accessTokenFor(
  userId: string,
): Promise<{ row: ConnectionRow; accessToken: string }> {
  const current = await usableConnection(userId);
  if (!sharingEnabled(current.row)) {
    throw new ChatGPTPlanError(
      "ChatGPT plan usage is not enabled for this connection. Reconnect and allow plan usage.",
      { code: "sharing_not_enabled", status: 403 },
    );
  }
  await supabaseAdmin
    .from("chatgpt_connections")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", current.row.id);
  return { row: current.row, accessToken: current.credentials.access_token };
}

export async function listChatGPTPlanConnections(userId: string): Promise<ChatGPTPlanConnection[]> {
  const { data, error } = await supabaseAdmin
    .from("chatgpt_connections")
    .select("id,email,name,picture,client_id,scopes,is_selected,expires_at,last_used_at,is_active")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("is_selected", { ascending: false })
    .order("updated_at", { ascending: false });
  if (error) throw new ChatGPTPlanError(`Could not list ChatGPT connections: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    picture: row.picture,
    clientId: row.client_id,
    scopes: row.scopes ?? [],
    sharing: (row.scopes ?? []).includes(REQUIRED_SHARING_SCOPE),
    isSelected: row.is_selected,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
  }));
}

export async function selectChatGPTPlanConnection(
  userId: string,
  connectionId: string,
): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("chatgpt_connections")
    .select("id")
    .eq("id", connectionId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  if (error || !data) throw new ChatGPTPlanError("ChatGPT connection not found.");
  const { error: clearError } = await supabaseAdmin
    .from("chatgpt_connections")
    .update({ is_selected: false })
    .eq("user_id", userId);
  if (clearError)
    throw new ChatGPTPlanError(`Could not select ChatGPT connection: ${clearError.message}`);
  const { error: selectError } = await supabaseAdmin
    .from("chatgpt_connections")
    .update({ is_selected: true })
    .eq("id", connectionId)
    .eq("user_id", userId);
  if (selectError)
    throw new ChatGPTPlanError(`Could not select ChatGPT connection: ${selectError.message}`);
}

export async function revokeAndDeleteChatGPTPlanConnection(
  userId: string,
  connectionId: string,
): Promise<{ revoked: boolean }> {
  const row = await loadConnection(userId, connectionId);
  const credentials = await credentialsFor(row).catch(() => null);
  let revoked = false;
  if (credentials?.refresh_token) {
    try {
      const config = await oidcConfiguration();
      if (config.revocation_endpoint) {
        const response = await formRequest(config.revocation_endpoint, {
          token: credentials.refresh_token,
          token_type_hint: "refresh_token",
          client_id: row.client_id,
        });
        revoked = response.ok;
      }
    } catch (error) {
      console.warn(
        "[chatgpt] revocation request failed:",
        error instanceof Error ? error.message : error,
      );
    }
  }
  const { error } = await supabaseAdmin
    .from("chatgpt_connections")
    .delete()
    .eq("id", row.id)
    .eq("user_id", userId);
  if (error) throw new ChatGPTPlanError(`Could not remove ChatGPT connection: ${error.message}`);
  return { revoked };
}

export async function listChatGPTPlanModels(
  userId: string,
): Promise<Array<{ id: string; name: string | null }>> {
  const { accessToken } = await accessTokenFor(userId);
  const response = await providerFetch(MODELS_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new ChatGPTPlanError(
      `ChatGPT model discovery failed (${response.status}): ${body.slice(0, 300)}`,
      { status: response.status },
    );
  }
  const body = await readJson<{
    models?: Array<{ slug?: string; display_name?: string; visibility?: string }>;
  }>(response);
  return (body.models ?? [])
    .filter((model) => model.visibility === "list" && typeof model.slug === "string")
    .map((model) => ({ id: model.slug!, name: model.display_name ?? null }));
}

function responseInput(messages: RichChatMessage[]): ResponsesInputItem[] {
  return messages
    .filter((message) => message.role !== "system")
    .map((message) => ({
      role: message.role === "system" ? "developer" : message.role,
      content:
        typeof message.content === "string"
          ? message.content
          : message.content.map((part) =>
              part.type === "text"
                ? { type: "input_text" as const, text: part.text }
                : { type: "input_image" as const, image_url: part.image_url.url },
            ),
    }));
}

function responseTools(tools: ToolDef[]): Array<Record<string, unknown>> {
  return tools.map((tool) => ({
    type: "function",
    name: tool.function.name,
    description: tool.function.description,
    parameters: tool.function.parameters,
  }));
}

async function responsesRequest(args: {
  accessToken: string;
  modelId: string;
  systemPrompt?: string;
  input: ResponsesInputItem[];
  signal?: AbortSignal;
}): Promise<Response> {
  const body: Record<string, unknown> = {
    model: args.modelId,
    input: args.input,
    store: false,
    stream: true,
  };
  if (args.systemPrompt?.trim()) body.instructions = args.systemPrompt.trim();
  const response = await providerFetch(RESPONSES_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${args.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: args.signal,
  });
  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let errorCode: string | undefined;
    let detail = bodyText.slice(0, 500);
    try {
      const body = JSON.parse(bodyText) as { error?: { code?: string; message?: string } };
      errorCode = body.error?.code;
      detail = body.error?.message || detail;
    } catch {
      // Keep the bounded upstream text in the error.
    }
    throw new ChatGPTPlanError(
      `ChatGPT Responses API returned ${response.status}: ${chatGPTErrorMessage(errorCode, detail)}`,
      { code: errorCode, status: response.status },
    );
  }
  return response;
}

async function* responseEvents(response: Response): AsyncGenerator<Record<string, unknown>> {
  if (!response.body) throw new ChatGPTPlanError("ChatGPT Responses API returned an empty stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      const chunks = buffer.split(/\r?\n\r?\n/);
      buffer = chunks.pop() ?? "";
      for (const chunk of chunks) {
        const data = chunk
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data || data === "[DONE]") continue;
        try {
          yield JSON.parse(data) as Record<string, unknown>;
        } catch {
          throw new ChatGPTPlanError("ChatGPT Responses API emitted invalid stream data.");
        }
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
}

function functionCallFromItem(item: unknown): ResponsesFunctionCall | null {
  const value = jsonObject(item);
  if (
    value.type !== "function_call" ||
    typeof value.call_id !== "string" ||
    typeof value.name !== "string"
  )
    return null;
  return {
    type: "function_call",
    id: typeof value.id === "string" ? value.id : undefined,
    call_id: value.call_id,
    name: value.name,
    arguments: typeof value.arguments === "string" ? value.arguments : "{}",
  };
}

export async function readResponsesRound(response: Response): Promise<ResponsesRound> {
  let text = "";
  const functionCalls: ResponsesFunctionCall[] = [];
  const outputItems: unknown[] = [];
  let usage = { input_tokens: 0, output_tokens: 0 };
  let completed = false;
  for await (const event of responseEvents(response)) {
    const type = event.type;
    if (type === "response.output_text.delta" && typeof event.delta === "string")
      text += event.delta;
    if (type === "response.output_item.done") {
      outputItems.push(event.item);
      const call = functionCallFromItem(event.item);
      if (call) functionCalls.push(call);
    }
    if (type === "response.completed") {
      completed = true;
      const responseBody = jsonObject(event.response);
      const responseUsage = jsonObject(responseBody.usage);
      usage = {
        input_tokens: Number(responseUsage.input_tokens ?? 0) || 0,
        output_tokens: Number(responseUsage.output_tokens ?? 0) || 0,
      };
      if (functionCalls.length === 0 && Array.isArray(responseBody.output)) {
        for (const item of responseBody.output) {
          outputItems.push(item);
          const call = functionCallFromItem(item);
          if (call) functionCalls.push(call);
        }
      }
    }
    if (type === "response.failed" || type === "response.incomplete" || type === "error") {
      const responseBody = jsonObject(event.response);
      const error = jsonObject(event.error);
      const detail = String(
        error.message || jsonObject(responseBody.error).message || "unknown_error",
      );
      const code = String(error.code || jsonObject(responseBody.error).code || type);
      throw new ChatGPTPlanError(`ChatGPT response failed: ${chatGPTErrorMessage(code, detail)}`, {
        code,
      });
    }
  }
  if (!completed) throw new ChatGPTPlanError("ChatGPT stream ended without response.completed.");
  return { text, functionCalls, outputItems, usage };
}

function normalizedSse(
  text: string,
  usage: { input_tokens: number; output_tokens: number },
  loopUsage = false,
  prefix = "",
): Response {
  const encoder = new TextEncoder();
  const chunk = {
    choices: [{ delta: { content: text } }],
    usage: { prompt_tokens: usage.input_tokens, completion_tokens: usage.output_tokens },
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (prefix) controller.enqueue(encoder.encode(prefix));
      if (text) controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      ...(loopUsage
        ? {
            "x-agentswarms-loop-usage-in": String(usage.input_tokens),
            "x-agentswarms-loop-usage-out": String(usage.output_tokens),
          }
        : {}),
    },
  });
}

export async function streamChatGPTPlan(args: {
  userId: string;
  modelId: string;
  systemPrompt?: string;
  messages: RichChatMessage[];
  signal?: AbortSignal;
}): Promise<Response> {
  const { accessToken } = await accessTokenFor(args.userId);
  const response = await responsesRequest({
    accessToken,
    modelId: args.modelId,
    systemPrompt: args.systemPrompt,
    input: responseInput(args.messages),
    signal: args.signal,
  });
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let completed = false;
      try {
        for await (const event of responseEvents(response)) {
          if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ choices: [{ delta: { content: event.delta } }] })}\n\n`,
              ),
            );
          } else if (event.type === "response.completed") {
            completed = true;
            const usage = jsonObject(jsonObject(event.response).usage);
            const inputTokens = Number(usage.input_tokens ?? 0) || 0;
            const outputTokens = Number(usage.output_tokens ?? 0) || 0;
            if (inputTokens || outputTokens) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ choices: [{ delta: {} }], usage: { prompt_tokens: inputTokens, completion_tokens: outputTokens } })}\n\n`,
                ),
              );
            }
          } else if (
            event.type === "response.failed" ||
            event.type === "response.incomplete" ||
            event.type === "error"
          ) {
            const responseBody = jsonObject(event.response);
            const error = jsonObject(event.error);
            const code = String(error.code || jsonObject(responseBody.error).code || event.type);
            throw new ChatGPTPlanError(
              `ChatGPT response failed: ${chatGPTErrorMessage(code, String(error.message || jsonObject(responseBody.error).message || "unknown_error"))}`,
              { code },
            );
          }
        }
        if (!completed)
          throw new ChatGPTPlanError("ChatGPT stream ended without response.completed.");
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
}

export async function streamChatGPTPlanWithTools(args: {
  userId: string;
  modelId: string;
  systemPrompt?: string;
  messages: RichChatMessage[];
  tools: ToolDef[];
  handlers: Map<string, ToolHandler>;
  toolCtx: AgentToolContext;
  onToolEvent?: (event: ToolEvent) => void;
  signal?: AbortSignal;
}): Promise<Response> {
  const { accessToken } = await accessTokenFor(args.userId);
  // SIWC Preview requires local function/custom tools to be supplied through
  // an additional_tools input item (or a namespace), not as top-level tools.
  // Keep this item at the start of every manually replayed request.
  const input: ResponsesInputItem[] = [
    { type: "additional_tools", role: "developer", tools: responseTools(args.tools) },
    ...responseInput(args.messages),
  ];
  const toolSystemPrompt = [args.systemPrompt, TOOL_SAFETY_RULE].filter(Boolean).join("\n\n");
  const totalUsage = { input_tokens: 0, output_tokens: 0 };
  for (let iteration = 0; iteration < 8; iteration++) {
    if (args.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const response = await responsesRequest({
      accessToken,
      modelId: args.modelId,
      systemPrompt: toolSystemPrompt,
      input,
      signal: args.signal,
    });
    const round = await readResponsesRound(response);
    totalUsage.input_tokens += round.usage.input_tokens;
    totalUsage.output_tokens += round.usage.output_tokens;
    if (round.functionCalls.length === 0) return normalizedSse(round.text, totalUsage, true);
    input.push(...(round.outputItems as ResponsesInputItem[]));
    for (const call of round.functionCalls) {
      const declaredName = resolveToolName(call.name, args.handlers.keys()) ?? call.name.trim();
      let parsed: unknown;
      try {
        parsed = JSON.parse(call.arguments || "{}");
      } catch {
        parsed = {};
      }
      args.onToolEvent?.({
        type: "tool_call",
        name: declaredName,
        args: call.arguments,
        id: call.call_id,
      });
      const handler = args.handlers.get(declaredName);
      let result: string;
      let ok = true;
      if (!handler) {
        ok = false;
        result = JSON.stringify({ error: `Unknown tool ${declaredName}` });
      } else {
        try {
          result = await handler(args.toolCtx, parsed);
        } catch (error) {
          ok = false;
          result = JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      const data = mlToolData(declaredName, result) ?? undefined;
      const succeeded =
        ok &&
        !toolResultFailed(result) &&
        !(declaredName === "propose_action" && result.startsWith(NOT_PROPOSED)) &&
        data?.kind !== "error";
      args.onToolEvent?.({
        type: "tool_result",
        name: declaredName,
        id: call.call_id,
        ok: succeeded,
        preview: result.slice(0, 400),
        sources: succeeded ? extractToolSources(declaredName, call.arguments, result) : [],
        data,
      });
      if (declaredName === ASK_USER_TOOL) {
        try {
          const parsedResult = JSON.parse(result) as { asked?: unknown };
          const question = readAsk(parsedResult.asked);
          if (question.ok) {
            return normalizedSse(askText(question.ask), totalUsage, true, askFrame(question.ask));
          }
        } catch {
          // A malformed ask_user result is returned to the model below.
        }
      }
      const framed = capToolResult(frameUntrustedResult(declaredName, result));
      input.push({ type: "function_call_output", call_id: call.call_id, output: framed });
    }
  }
  throw new ChatGPTPlanError("ChatGPT tool loop reached its iteration limit.");
}

export { appRedirect };
