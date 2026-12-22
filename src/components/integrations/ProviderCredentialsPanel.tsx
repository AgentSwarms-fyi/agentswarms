// LLM provider credentials (BYOK) — moved out of integrations.tsx's "LLM
// Providers" tab so Settings → API Keys can offer the exact same connect /
// test / disconnect controls inline instead of linking out to /integrations.
// Self-contained and independently fetching, same convention every other
// credential surface in this app already follows (EmbedSection,
// GatewayApiCard, MlApiKeysDialog, the MCP and Secrets panels) — no shared
// store to wire up, so the same component drops into either host unchanged.
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import {
  holdsSavedConfig,
  integrationsReadNotice,
  mayOfferDisconnect,
  providerBadge,
  type StatusReadState,
} from "@/lib/integrationStatusClaim";
import { recordOf, textOf } from "@/lib/jsonRecord";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import {
  Zap,
  Cloud,
  Brain,
  Globe,
  Shield,
  Check,
  X,
  Settings2,
  Loader2,
  Boxes,
  Sparkles,
  HardDrive,
  Users,
  HelpCircle,
} from "lucide-react";
import {
  testIntegrationKey,
  listSharedProviders,
  saveIntegration,
} from "@/utils/integrations.functions";
import {
  checkProviderNetworkPath,
  getPrivateConnectivityDefaults,
  saveProviderCredential,
} from "@/utils/providers/credentials.functions";
import { endpointHosts, type EndpointProvider } from "@/utils/providers/privateEndpoint";
import { detectOllama } from "@/utils/providers/ollama.functions";
import { invalidateOllamaModels } from "@/hooks/use-ollama-models";
import { integrationHosts } from "@/utils/providers/integrationHosts";
import { encryptedProviderHosts } from "@/utils/providers/credentialHosts";
import { SecretSelect } from "@/components/secrets/SecretSelect";
import { savedSecretField, suggestSecretName } from "@/lib/secretRefs";

// Providers we can live-test against the real upstream API.
// bedrock/azure/vertex/oci use signed requests and live in the encrypted
// provider_credentials table — they go through saveProviderCredential which
// writes to that encrypted table.
const TESTABLE_PROVIDERS = new Set([
  "openai",
  "anthropic",
  "gemini",
  "grok",
  "openrouter",
  "groq",
  "qwen",
  "vllm",
  "nvidia",
  "ollama",
]);

// Providers whose credentials must be encrypted server-side (signed-request
// auth like SigV4/IAM/OAuth/SigV1). These never go to the plaintext
// `integrations` table — they route through saveProviderCredential and the
// encrypted `provider_credentials` table that the chat API reads from.
const ENCRYPTED_PROVIDERS = new Set([
  "bedrock",
  "azure_openai",
  "vertex_ai",
  "oci_genai",
  "claude_aws",
]);

// The chat API uses "vertex" as the provider id internally; the UI uses
// "vertex_ai" for legacy compatibility. Map between them.
function toEncryptedProviderId(
  uiId: string,
): "bedrock" | "vertex" | "azure_openai" | "oci_genai" | "claude_aws" | null {
  if (uiId === "bedrock") return "bedrock";
  if (uiId === "azure_openai") return "azure_openai";
  if (uiId === "vertex_ai") return "vertex";
  if (uiId === "oci_genai") return "oci_genai";
  if (uiId === "claude_aws") return "claude_aws";
  return null;
}

// Map the snake_case form values to the camelCase shape expected by
// saveProviderCredential's zod SaveSchema. Returns either `{ data }` ready
// to pass to the server function, or `{ error }` with a user-facing message
// for missing required fields. The data shape mirrors SaveSchema in
// src/utils/providers/credentials.functions.ts — keep them in sync.
type EncryptedSaveData =
  | {
      provider: "bedrock";
      label?: string;
      defaultModel?: string;
      bedrock: {
        region: string;
        accessKeyId?: string;
        secretAccessKey?: string;
        sessionToken?: string;
        endpoint?: string;
        requirePrivate?: boolean;
      };
    }
  | {
      provider: "azure_openai";
      label?: string;
      defaultModel?: string;
      azure_openai: {
        endpoint: string;
        apiKey: string;
        apiVersion?: string;
        requirePrivate?: boolean;
      };
    }
  | {
      provider: "vertex";
      label?: string;
      defaultModel?: string;
      vertex: {
        projectId: string;
        location: string;
        serviceAccountJson: string;
        endpoint?: string;
        requirePrivate?: boolean;
      };
    }
  | {
      provider: "oci_genai";
      label?: string;
      defaultModel?: string;
      oci_genai: {
        region: string;
        compartmentId: string;
        tenancyOcid: string;
        userOcid: string;
        fingerprint: string;
        privateKeyPem: string;
        style?: "GENERIC" | "COHERE";
        endpoint?: string;
        requirePrivate?: boolean;
      };
    }
  | {
      provider: "claude_aws";
      label?: string;
      defaultModel?: string;
      claude_aws: {
        region: string;
        workspaceId: string;
        apiKey?: string;
        accessKeyId?: string;
        secretAccessKey?: string;
        sessionToken?: string;
        endpoint?: string;
        requirePrivate?: boolean;
      };
    };
type EncryptedSavePayload = { data: EncryptedSaveData } | { error: string };
function buildEncryptedPayload(
  encId: "bedrock" | "vertex" | "azure_openai" | "oci_genai" | "claude_aws",
  uiId: string,
  config: Record<string, string>,
): EncryptedSavePayload {
  const trim = (s?: string) => (s ?? "").trim();
  switch (encId) {
    case "bedrock": {
      const region = trim(config.region);
      const accessKeyId = trim(config.access_key_id);
      const secretAccessKey = trim(config.secret_access_key);
      if (!region) return { error: "AWS region is required" };
      // Neither key: this deployment's own AWS role, where it offers one.
      if (accessKeyId || secretAccessKey || config.app_role !== "true") {
        if (!accessKeyId) return { error: "Access key ID is required" };
        if (!secretAccessKey) return { error: "Secret access key is required" };
      }
      return {
        data: {
          provider: "bedrock",
          label: uiId,
          bedrock: {
            region,
            accessKeyId: accessKeyId || undefined,
            secretAccessKey: secretAccessKey || undefined,
            sessionToken: trim(config.session_token) || undefined,
            endpoint: trim(config.endpoint) || undefined,
            requirePrivate: config.require_private === "true",
          },
        },
      };
    }
    case "azure_openai": {
      const endpoint = trim(config.endpoint);
      const apiKey = trim(config.api_key);
      if (!endpoint) return { error: "Azure endpoint URL is required" };
      if (!apiKey) return { error: "API key is required" };
      // deployment_name is stored as defaultModel so the agent picker can
      // use it as the default — the Azure adapter takes the model id as
      // the deployment name directly.
      const deploymentName = trim(config.deployment_name);
      return {
        data: {
          provider: "azure_openai",
          label: uiId,
          defaultModel: deploymentName || undefined,
          azure_openai: {
            endpoint,
            apiKey,
            apiVersion: trim(config.api_version) || undefined,
            requirePrivate: config.require_private === "true",
          },
        },
      };
    }
    case "vertex": {
      const projectId = trim(config.project_id);
      const location = trim(config.region);
      const serviceAccountJson = trim(config.service_account_json);
      if (!projectId) return { error: "GCP project ID is required" };
      if (!location) return { error: "Region is required" };
      if (!serviceAccountJson) return { error: "Service account JSON is required" };
      return {
        data: {
          provider: "vertex",
          label: uiId,
          vertex: {
            projectId,
            location,
            serviceAccountJson,
            endpoint: trim(config.endpoint) || undefined,
            requirePrivate: config.require_private === "true",
          },
        },
      };
    }
    case "oci_genai": {
      const region = trim(config.region);
      const compartmentId = trim(config.compartment_ocid);
      const tenancyOcid = trim(config.tenancy_ocid);
      const userOcid = trim(config.user_ocid);
      const fingerprint = trim(config.fingerprint);
      const privateKeyPem = trim(config.private_key);
      if (!region) return { error: "OCI region is required" };
      if (!compartmentId) return { error: "Compartment OCID is required" };
      if (!tenancyOcid) return { error: "Tenancy OCID is required" };
      if (!userOcid) return { error: "User OCID is required" };
      if (!fingerprint) return { error: "API key fingerprint is required" };
      if (!privateKeyPem) return { error: "Private key (PEM) is required" };
      return {
        data: {
          provider: "oci_genai",
          label: uiId,
          oci_genai: {
            region,
            compartmentId,
            tenancyOcid,
            userOcid,
            fingerprint,
            privateKeyPem,
            style: "GENERIC",
            endpoint: trim(config.endpoint) || undefined,
            requirePrivate: config.require_private === "true",
          },
        },
      };
    }
    case "claude_aws": {
      const region = trim(config.region);
      const workspaceId = trim(config.workspace_id);
      const apiKey = trim(config.api_key);
      const accessKeyId = trim(config.access_key_id);
      const secretAccessKey = trim(config.secret_access_key);
      if (!region) return { error: "AWS region is required (the workspace's region)" };
      if (!workspaceId) return { error: "Workspace ID is required" };
      if (!apiKey && !(accessKeyId && secretAccessKey)) {
        return { error: "Enter an API key, or an access key ID and secret access key" };
      }
      return {
        data: {
          provider: "claude_aws",
          label: uiId,
          claude_aws: {
            region,
            workspaceId,
            apiKey: apiKey || undefined,
            accessKeyId: accessKeyId || undefined,
            secretAccessKey: secretAccessKey || undefined,
            sessionToken: trim(config.session_token) || undefined,
            endpoint: trim(config.endpoint) || undefined,
            requirePrivate: config.require_private === "true",
          },
        },
      };
    }
  }
}

// Real provider logos: Simple Icons SVGs (CC0), served from the app itself
// (public/provider-logos, R326) so an offline install shows them and no
// browser asks a third party for them. Keys are the LLM_PROVIDERS ids below.
// Anything not listed falls back to the lucide `icon` set on each provider
// entry. Mirrors the LOGO map on the Model Registry page so the two screens
// feel consistent. Logos are also colour-treated below: monochrome SVGs get
// `dark:invert` so they read on dark backgrounds, while full-colour or
// raster logos (OpenRouter PNG) skip the invert.
const PROVIDER_LOGO: Record<string, string> = {
  // Local asset — OpenRouter's own /Logo.svg path 404s.
  openrouter: "/provider-logos/openrouter.png",
  // Simple Icons (monochrome, will be inverted in dark mode).
  openai: "/provider-logos/openai.svg",
  anthropic: "/provider-logos/anthropic.svg",
  gemini: "/provider-logos/googlegemini.svg",
  vertex_ai: "/provider-logos/googlecloud.svg",
  grok: "/provider-logos/x.svg",
  qwen: "/provider-logos/alibabacloud.svg",
  nvidia: "/provider-logos/nvidia.svg",
  bedrock: "/provider-logos/amazon.svg",
  azure_openai: "/provider-logos/microsoftazure.svg",
  oci_genai: "/provider-logos/oracle.svg",
  claude_aws: "/provider-logos/anthropic.svg",
  vllm: "/provider-logos/vllm.svg",
  // Groq has no Simple Icons mark, so it keeps its lucide icon rather than a
  // favicon fetched from groq.com.
};

// Logos that are full-colour or raster (favicons / coloured marks) — these
// must NOT receive the dark:invert treatment used for monochrome Simple Icons.
const PROVIDER_LOGO_COLOR = new Set(["openrouter"]);

const LLM_PROVIDERS = [
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    icon: Sparkles,
    freeHighlight: true,
    description:
      "⭐ Generous free tier from NVIDIA — sign up at build.nvidia.com to get an `nvapi-...` key with thousands of free monthly requests. OpenAI-compatible endpoint serving Meta Llama 3.3, NVIDIA Nemotron 49B/70B, DeepSeek R1, Qwen QwQ, Mixtral, Gemma 3 and more. Perfect for learning agentic AI without burning credits.",
    fields: [
      { key: "api_key", label: "API key", type: "password", placeholder: "nvapi-..." },
      {
        key: "base_url",
        label: "Custom base URL (optional)",
        type: "text",
        placeholder: "https://integrate.api.nvidia.com/v1",
      },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    icon: Globe,
    recommended: true,
    freeHighlight: true,
    description:
      "One key, 200+ models from OpenAI, Anthropic, Google, Meta, Mistral, DeepSeek, xAI and more. If your admin has configured a shared OpenRouter key, agents already work without connecting your own — add a key here to use your own account/billing instead. ⭐ Includes openrouter/free — a smart router that picks a free model at random with 200K context, perfect for experimentation and learning at zero cost.",
    fields: [
      { key: "api_key", label: "API key", type: "password", placeholder: "sk-or-v1-..." },
      {
        key: "base_url",
        label: "Custom base URL (optional)",
        type: "text",
        placeholder: "https://openrouter.ai/api/v1",
      },
      {
        key: "http_referer",
        label: "HTTP-Referer (optional, for app attribution)",
        type: "text",
        placeholder: "https://your-app.com",
      },
      {
        key: "app_title",
        label: "App title (optional, shown in OpenRouter analytics)",
        type: "text",
        placeholder: "AgentSwarms",
      },
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    icon: Brain,
    description: "The GPT-5 and GPT-4o families, o-series reasoning, Whisper and image models.",
    fields: [
      { key: "api_key", label: "API key", type: "password", placeholder: "sk-..." },
      {
        key: "organization_id",
        label: "Organization ID (optional)",
        type: "text",
        placeholder: "org-...",
      },
      {
        key: "base_url",
        label: "Custom base URL (optional)",
        type: "text",
        placeholder: "https://api.openai.com/v1",
      },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    icon: Brain,
    description: "The Claude Opus, Sonnet and Haiku families via your Anthropic API key.",
    fields: [
      { key: "api_key", label: "API key", type: "password", placeholder: "sk-ant-..." },
      {
        key: "base_url",
        label: "Custom base URL (optional)",
        type: "text",
        placeholder: "https://api.anthropic.com/v1/",
      },
      { key: "anthropic_version", label: "API version", type: "text", placeholder: "2023-06-01" },
    ],
  },
  {
    id: "gemini",
    name: "Google Gemini",
    icon: Globe,
    description: "Gemini via Google AI Studio native API.",
    fields: [
      { key: "api_key", label: "API key", type: "password", placeholder: "AQ... or AIza..." },
      {
        key: "project_id",
        label: "GCP project ID (optional)",
        type: "text",
        placeholder: "my-project-id",
      },
    ],
  },
  {
    id: "grok",
    name: "Grok (xAI)",
    icon: Brain,
    description: "The Grok family from xAI, full-size and Mini.",
    fields: [
      { key: "api_key", label: "API key", type: "password", placeholder: "xai-..." },
      { key: "base_url", label: "API base URL", type: "text", placeholder: "https://api.x.ai/v1" },
    ],
  },
  {
    id: "groq",
    name: "Groq",
    icon: Zap,
    description:
      "Ultra-fast LPU inference for Llama 3.3, Mixtral, Gemma 2, DeepSeek R1, Qwen 2.5 and more — often 500+ tokens/sec.",
    fields: [
      { key: "api_key", label: "API key", type: "password", placeholder: "gsk_..." },
      {
        key: "base_url",
        label: "Custom base URL (optional)",
        type: "text",
        placeholder: "https://api.groq.com/openai/v1",
      },
    ],
  },
  {
    id: "qwen",
    name: "Qwen (Alibaba DashScope)",
    icon: Brain,
    description:
      "Qwen Max, Plus, Turbo and Qwen2.5 family (incl. Coder 32B) via Alibaba DashScope's OpenAI-compatible endpoint. Get a key at bailian.console.aliyun.com.",
    fields: [
      { key: "api_key", label: "API key", type: "password", placeholder: "sk-..." },
      {
        key: "base_url",
        label: "Custom base URL (optional)",
        type: "text",
        placeholder:
          "https://dashscope-intl.aliyuncs.com/compatible-mode/v1 (use dashscope.aliyuncs.com for mainland China)",
      },
    ],
  },
  {
    id: "ollama",
    name: "Ollama (local)",
    icon: HardDrive,
    freeHighlight: true,
    description:
      "⭐ Run models fully locally, for free. If Ollama is running on this server we auto-detect it — connecting is one click. Otherwise point us at any reachable Ollama instance (IP + port). Installed models show up in every model picker automatically.",
    fields: [
      {
        key: "endpoint",
        label: "Server address (auto-detected when local)",
        type: "text",
        placeholder: "http://localhost:11434",
      },
    ],
  },
  {
    id: "vllm",
    name: "vLLM (self-hosted)",
    icon: Boxes,
    description:
      "Connect to your own vLLM server. High-throughput serving for any HuggingFace model with an OpenAI-compatible /v1 API. We probe /v1/models to validate.",
    fields: [
      {
        key: "base_url",
        label: "Server base URL",
        type: "text",
        placeholder: "http://my-vllm:8000/v1",
      },
      {
        key: "api_key",
        label: "API key (only if vLLM was started with --api-key)",
        type: "password",
        placeholder: "",
      },
      {
        key: "served_model_name",
        label: "Served model name (optional alias)",
        type: "text",
        placeholder: "meta-llama/Meta-Llama-3.1-8B-Instruct",
      },
    ],
  },
  {
    id: "claude_aws",
    name: "Claude Platform on AWS",
    icon: Brain,
    description:
      "Anthropic's Claude API, billed through your AWS account. Uses the workspace's region and ID, and either an API key from the AWS console or AWS access keys (SigV4).",
    fields: [
      {
        key: "region",
        label: "AWS region (the workspace's)",
        type: "text",
        placeholder: "us-west-2",
      },
      {
        key: "workspace_id",
        label: "Workspace ID",
        type: "text",
        placeholder: "wrkspc_01AbCdEf23GhIj",
      },
      {
        key: "api_key",
        label: "API key (or use access keys below)",
        type: "password",
        placeholder: "",
      },
      { key: "access_key_id", label: "Access key ID", type: "password", placeholder: "AKIA..." },
      { key: "secret_access_key", label: "Secret access key", type: "password", placeholder: "" },
      {
        key: "session_token",
        label: "Session token (optional)",
        type: "password",
        placeholder: "",
      },
      {
        key: "endpoint",
        label: "Private endpoint URL (optional)",
        type: "text",
        placeholder: "https://vpce-….aws-external-anthropic.us-west-2.vpce.amazonaws.com",
      },
    ],
  },
  {
    id: "bedrock",
    name: "AWS Bedrock",
    icon: Cloud,
    description: "Access Claude, Titan, Llama, and more through AWS.",
    fields: [
      { key: "region", label: "AWS region", type: "text", placeholder: "us-east-1" },
      { key: "access_key_id", label: "Access key ID", type: "password", placeholder: "AKIA..." },
      { key: "secret_access_key", label: "Secret access key", type: "password", placeholder: "" },
      {
        key: "session_token",
        label: "Session token (optional)",
        type: "password",
        placeholder: "",
      },
      {
        key: "endpoint",
        label: "Private endpoint URL (optional)",
        type: "text",
        placeholder: "https://vpce-….bedrock-runtime.us-east-1.vpce.amazonaws.com",
      },
    ],
  },
  {
    id: "azure_openai",
    name: "Azure OpenAI",
    icon: Cloud,
    description: "Azure-hosted OpenAI models with enterprise SLAs.",
    fields: [
      {
        key: "endpoint",
        label: "Azure endpoint URL",
        type: "text",
        placeholder: "https://myresource.openai.azure.com",
      },
      { key: "api_key", label: "API key", type: "password", placeholder: "" },
      { key: "deployment_name", label: "Deployment name", type: "text", placeholder: "gpt-4o" },
      { key: "api_version", label: "API version", type: "text", placeholder: "2024-02-15-preview" },
    ],
  },
  {
    id: "vertex_ai",
    name: "Google Vertex AI",
    icon: Cloud,
    description: "Enterprise Google AI with VPC, IAM, and Gemini models.",
    fields: [
      { key: "project_id", label: "GCP project ID", type: "text", placeholder: "my-project-123" },
      { key: "region", label: "Region", type: "text", placeholder: "us-central1" },
      {
        key: "service_account_json",
        label: "Service account key (JSON)",
        type: "password",
        placeholder: '{"type": "service_account", ...}',
      },
      {
        key: "endpoint",
        label: "Private endpoint URL (optional)",
        type: "text",
        placeholder: "https://aiplatform-myendpoint.p.googleapis.com",
      },
    ],
  },
  {
    id: "oci_genai",
    name: "OCI Generative AI",
    icon: Shield,
    description: "Oracle Cloud generative AI with Cohere and Llama models.",
    fields: [
      {
        key: "compartment_ocid",
        label: "Compartment OCID",
        type: "text",
        placeholder: "ocid1.compartment.oc1..",
      },
      {
        key: "endpoint",
        label: "Private endpoint URL (optional)",
        type: "text",
        placeholder: "https://myprefix.pe.inference.generativeai.us-chicago-1.oci.oraclecloud.com",
      },
      {
        key: "tenancy_ocid",
        label: "Tenancy OCID",
        type: "text",
        placeholder: "ocid1.tenancy.oc1..",
      },
      { key: "user_ocid", label: "User OCID", type: "text", placeholder: "ocid1.user.oc1.." },
      {
        key: "fingerprint",
        label: "API key fingerprint",
        type: "text",
        placeholder: "aa:bb:cc:...",
      },
      {
        key: "private_key",
        label: "Private key (PEM)",
        type: "password",
        placeholder: "-----BEGIN PRIVATE KEY-----",
      },
      { key: "region", label: "Region", type: "text", placeholder: "us-chicago-1" },
    ],
  },
];

type Integration = {
  id: string;
  type: string;
  name: string;
  provider: string | null;
  config: Record<string, unknown>;
  is_active: boolean;
};

export function ProviderCredentialsPanel() {
  const { user, session } = useAuth();
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  // LLM credentials shared with this user via IAM grants (usable, not readable).
  const [sharedProviders, setSharedProviders] = useState<
    { provider: string; owner_email: string | null }[]
  >([]);
  // How the reads behind every badge went. Every "Connected" and every
  // Disconnect button is derived from `integrations`, so when these fail the
  // panel has to say so rather than render an account with nothing in it.
  const [readState, setReadState] = useState<StatusReadState>({ loaded: false, error: null });
  // The region this deployment calls Bedrock in with its own AWS role, or null.
  const [bedrockRegion, setBedrockRegion] = useState<string | null>(null);
  // Whether an active LLM gateway routes all traffic: the providers it cannot
  // carry are then marked on their cards. Reads the flag, never the gateway key.
  const [gatewayRoutesAll, setGatewayRoutesAll] = useState(false);

  async function loadIntegrations() {
    // Pull from both tables — encrypted providers live in provider_credentials
    // while OpenAI-compat providers live in integrations. We synthesize a
    // single Integration[] so isProviderActive / isProviderSaved work
    // uniformly across both storage paths.
    const [{ data: integ, error: integError }, { data: creds, error: credsError }] =
      await Promise.all([
        supabase.from("integrations").select("*").eq("type", "llm_provider"),
        supabase
          .from("provider_credentials")
          .select("provider, last_test_status, default_model, config")
          .returns<
            Array<{
              provider: string;
              last_test_status: string | null;
              default_model: string | null;
              config: Record<string, unknown> | null;
            }>
          >(),
      ]);
    // Either read failing is enough to make every badge below unsafe: the two
    // tables are merged into one list and the UI cannot tell which half is
    // missing. `data` is null on failure, so without this the merge simply
    // produces a shorter list and says nothing.
    const readError = integError ?? credsError ?? null;
    setReadState({ loaded: true, error: readError ? readError.message : null });

    const merged: Integration[] = [];
    // A row's config is a json column: an object for every row this page
    // writes, read here as the fields it holds and nothing more.
    if (integ)
      merged.push(
        ...integ.map((r) => ({
          id: r.id,
          type: r.type,
          name: r.name,
          provider: r.provider,
          config: recordOf(r.config),
          is_active: r.is_active,
        })),
      );
    if (creds) {
      for (const c of creds) {
        // Map back from internal "vertex" to UI's "vertex_ai".
        const uiId = c.provider === "vertex" ? "vertex_ai" : c.provider;
        merged.push({
          id: `enc-${uiId}`,
          type: "llm_provider",
          name: uiId,
          provider: uiId,
          config: { ...(c.config ?? {}), default_model: c.default_model ?? undefined },
          // Treat the credential as active unless an explicit failed test is on file.
          is_active: c.last_test_status !== "error",
        });
      }
    }
    setIntegrations(merged);
    const { data: gw } = await supabase
      .from("integrations")
      .select("is_active, route_all:config->route_all")
      .eq("type", "llm_gateway")
      .limit(1);
    setGatewayRoutesAll(Boolean(gw?.[0]?.is_active && gw[0].route_all === true));
  }

  useEffect(() => {
    loadIntegrations();
    void getPrivateConnectivityDefaults()
      .then((d) => setBedrockRegion(d.bedrockRegion))
      .catch(() => undefined);
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      try {
        const res = await listSharedProviders({ data: { access_token: token } });
        if (res.ok) setSharedProviders(res.shared);
      } catch {
        /* non-critical */
      }
    })();
  }, []);

  async function saveProvider(
    providerId: string,
    config: Record<string, string>,
  ): Promise<{ ok: boolean; detail?: string }> {
    if (!user) return { ok: false, detail: "Not signed in" };
    if (!session?.access_token)
      return { ok: false, detail: "Your session expired. Please sign in again." };

    // Encrypted providers (Bedrock/Azure/Vertex/OCI) route through the
    // dedicated server function that writes to the encrypted
    // provider_credentials table. The chat API reads from that table, so this
    // is the only path that makes them actually usable.
    if (ENCRYPTED_PROVIDERS.has(providerId)) {
      const encId = toEncryptedProviderId(providerId);
      if (!encId) return { ok: false, detail: `Unknown encrypted provider: ${providerId}` };
      try {
        const payload = buildEncryptedPayload(encId, providerId, config);
        if ("error" in payload) return { ok: false, detail: payload.error };
        await saveProviderCredential({ data: payload.data });
        toast.success(`${providerId} credentials saved (encrypted).`);
        loadIntegrations();
        return { ok: true, detail: "Saved to encrypted provider_credentials table." };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        toast.error(`Could not save: ${msg}`);
        return { ok: false, detail: msg };
      }
    }

    const normalizedConfig = Object.fromEntries(
      Object.entries(config).map(([key, value]) => {
        if (key !== "api_key") return [key, value];
        const normalized = value
          .trim()
          .replace(/^Bearer\s+/i, "")
          .replace(/^key=/i, "")
          .replace(/^["']+|["']+$/g, "");
        return [key, normalized];
      }),
    );

    // Live-test the credentials against the real upstream BEFORE marking
    // the integration as active. This is what makes the "Connected" badge
    // honest — it appears only when a real auth roundtrip succeeded.
    let testResult: { ok: boolean; detail: string } = {
      ok: true,
      detail: "Saved without live test",
    };
    if (TESTABLE_PROVIDERS.has(providerId)) {
      try {
        const raw = await testIntegrationKey({
          data: {
            provider: providerId as
              | "openai"
              | "anthropic"
              | "gemini"
              | "grok"
              | "openrouter"
              | "groq"
              | "qwen"
              | "vllm"
              | "nvidia"
              | "ollama",
            access_token: session.access_token,
            config: normalizedConfig,
          },
        });
        // Defensive: server should always return a TestResult, but if a future
        // change accidentally returns undefined, we don't want to render
        // "No response detail returned" — surface that fact explicitly.
        if (!raw || typeof raw !== "object") {
          testResult = { ok: false, detail: `Server returned no payload (${typeof raw})` };
        } else {
          testResult = {
            ok: !!raw.ok,
            detail:
              raw.detail ||
              (raw.ok
                ? "Saved"
                : `Server returned ok=false with empty detail. Full response: ${JSON.stringify(raw)}`),
          };
        }
      } catch (e) {
        const err = e as Error;
        const name = err?.name || "Error";
        const msg = err?.message || String(e);
        testResult = { ok: false, detail: `${name}: ${msg}` };
      }
      if (!testResult.ok) {
        toast.error(`Could not connect: ${testResult.detail}`);
        // Save the config (encrypted server-side) but mark inactive so the user
        // can fix without retyping.
        const existingFail = integrations.find((i) => i.provider === providerId);
        await saveIntegration({
          data: {
            access_token: session.access_token,
            id: existingFail && !existingFail.id.startsWith("enc-") ? existingFail.id : undefined,
            type: "llm_provider",
            provider: providerId,
            name: LLM_PROVIDERS.find((p) => p.id === providerId)?.name || providerId,
            config: normalizedConfig,
            is_active: false,
          },
        });
        loadIntegrations();
        return { ok: false, detail: testResult.detail };
      }
    }

    const existing = integrations.find((i) => i.provider === providerId);
    const saveRes = await saveIntegration({
      data: {
        access_token: session.access_token,
        id: existing && !existing.id.startsWith("enc-") ? existing.id : undefined,
        type: "llm_provider",
        provider: providerId,
        name: LLM_PROVIDERS.find((p) => p.id === providerId)?.name || providerId,
        config: normalizedConfig,
        is_active: true,
      },
    });
    // A passing live test is worthless if the row didn't persist — surface
    // save failures instead of showing a "Connected" toast over nothing.
    if (!saveRes.ok) {
      toast.error(`Could not save: ${saveRes.error}`);
      return { ok: false, detail: saveRes.error };
    }
    toast.success(`Connected — ${testResult.detail}`);
    loadIntegrations();
    return { ok: true, detail: testResult.detail };
  }

  async function disconnectProvider(providerId: string) {
    // The key itself is gone after this — it is stored encrypted and never
    // shown again, so there is nothing to copy back out afterwards.
    if (
      !(await confirmAsk({
        title: `Disconnect ${providerId}?`,
        body: "The stored key is deleted, not disabled. Agents and gateway routes using this provider stop working until you paste a key in again — and the old one cannot be read back.",
        actionLabel: "Disconnect",
      }))
    )
      return;
    if (ENCRYPTED_PROVIDERS.has(providerId)) {
      const encId = toEncryptedProviderId(providerId);
      if (!encId) return;
      // Delete the encrypted credential row entirely — there is no "is_active"
      // flag in provider_credentials, only presence/absence.
      const { error } = await supabase.from("provider_credentials").delete().eq("provider", encId);
      if (error) {
        toast.error("Could not disconnect the provider", {
          description: `${error.message}. The key is still stored and the provider is still connected.`,
        });
        return;
      }
      toast.success("Provider disconnected");
      loadIntegrations();
      return;
    }
    const existing = integrations.find((i) => i.provider === providerId);
    if (existing) {
      const { error } = await supabase
        .from("integrations")
        .update({ is_active: false, config: {} })
        .eq("id", existing.id);
      if (error) {
        toast.error("Could not disconnect the provider", {
          description: `${error.message}. The provider is still connected.`,
        });
        return;
      }
      toast.success("Provider disconnected");
      loadIntegrations();
    }
  }

  const sharedFor = (id: string) => sharedProviders.find((s) => s.provider === id) ?? null;
  const isProviderActive = (id: string) =>
    integrations.some((i) => i.provider === id && i.is_active);
  const isProviderSaved = (id: string) =>
    integrations.some((i) => i.provider === id && holdsSavedConfig(i));
  // Scheduled health checks stamp health_status/health_detail into config
  // (see utils/integrations/health.server.ts). Non-null = last check FAILED.
  const providerHealthError = (id: string): string | null => {
    const i = integrations.find(
      (x) => x.provider === id && x.type === "llm_provider" && x.is_active,
    );
    if (!i || i.config.health_status !== "error") return null;
    return textOf(i.config.health_detail) || "The last scheduled credential check failed.";
  };
  // The facts above are only facts once the read that produced them succeeded.
  const providerFacts = (id: string) => ({
    active: isProviderActive(id),
    saved: isProviderSaved(id),
    shared: sharedFor(id) !== null,
    unhealthy: providerHealthError(id) !== null,
    instance: id === "bedrock" && bedrockRegion !== null,
  });
  const badgeFor = (id: string) => providerBadge(readState, providerFacts(id));
  const readNotice = integrationsReadNotice(readState);

  return (
    <div className="space-y-3">
      {readNotice && (
        <div
          role="alert"
          className="rounded-md border border-warning/40 bg-warning/5 px-4 py-3 text-sm text-warning"
        >
          {readNotice}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {LLM_PROVIDERS.map((provider) => (
          <Card
            key={provider.id}
            className={`glow-card relative flex flex-col ${
              provider.freeHighlight
                ? "border-primary/60 bg-primary/5 shadow-[0_0_0_1px_hsl(var(--primary)/0.2)]"
                : "border-border/50"
            }`}
          >
            {provider.recommended && !provider.freeHighlight && (
              <Badge className="absolute -top-2.5 right-3 h-5 bg-primary px-1.5 text-[10px] text-primary-foreground shadow-sm">
                Recommended
              </Badge>
            )}
            {provider.freeHighlight && (
              <Badge className="absolute -top-2.5 right-3 h-5 bg-primary px-1.5 text-[10px] text-primary-foreground shadow-sm">
                Free tier
              </Badge>
            )}
            <CardHeader className="p-4 pb-2.5">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted ring-1 ring-inset ring-border/50">
                  {PROVIDER_LOGO[provider.id] ? (
                    <img
                      src={PROVIDER_LOGO[provider.id]}
                      alt={provider.name}
                      className={`h-6 w-6 opacity-90 ${PROVIDER_LOGO_COLOR.has(provider.id) ? "" : "dark:invert"}`}
                      loading="lazy"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = "none";
                      }}
                    />
                  ) : (
                    <provider.icon className="h-4 w-4 text-primary" />
                  )}
                </div>
                <CardTitle className="text-base">{provider.name}</CardTitle>
              </div>
              <p
                className="text-xs text-muted-foreground line-clamp-3"
                title={provider.description}
              >
                {provider.description}
              </p>
              {badgeFor(provider.id) === "unknown" ? (
                <Badge
                  variant="outline"
                  className="w-fit text-muted-foreground border-border"
                  title="This page could not read your integrations, so it cannot say whether this provider is connected."
                >
                  <HelpCircle className="h-3 w-3 mr-1" /> Status unknown
                </Badge>
              ) : badgeFor(provider.id) === "connected-unhealthy" ||
                badgeFor(provider.id) === "connected" ? (
                providerHealthError(provider.id) ? (
                  <Badge
                    variant="outline"
                    className="w-fit text-warning border-warning/40"
                    title={providerHealthError(provider.id) ?? undefined}
                  >
                    <X className="h-3 w-3 mr-1" /> Connected — key failing health checks
                  </Badge>
                ) : (
                  <Badge variant="outline" className="w-fit text-primary border-primary/30">
                    <Check className="h-3 w-3 mr-1" /> Connected
                  </Badge>
                )
              ) : badgeFor(provider.id) === "saved-failed" ? (
                <Badge variant="outline" className="w-fit text-warning border-warning/40">
                  <X className="h-3 w-3 mr-1" /> Saved — last test failed
                </Badge>
              ) : badgeFor(provider.id) === "shared" ? (
                <Badge
                  variant="outline"
                  className="w-fit text-primary border-primary/30"
                  title="An admin granted you use of this credential. Your agents can use it now; connecting your own key overrides it."
                >
                  <Users className="h-3 w-3 mr-1" /> Shared with you
                  {sharedFor(provider.id)?.owner_email
                    ? ` by ${sharedFor(provider.id)!.owner_email}`
                    : ""}
                </Badge>
              ) : badgeFor(provider.id) === "instance" ? (
                <Badge
                  variant="outline"
                  className="w-fit text-primary border-primary/30"
                  data-testid="instance-provider-badge"
                  title="Calls use this deployment's own AWS role and are billed to its AWS account. Connecting your own keys overrides it."
                >
                  <Check className="h-3 w-3 mr-1" /> Connected by this deployment ({bedrockRegion})
                </Badge>
              ) : null}
              {gatewayRoutesAll && GATEWAY_BYPASS.has(provider.id) && (
                <Badge
                  variant="outline"
                  className="w-fit text-muted-foreground border-border"
                  data-testid="gateway-bypass-badge"
                  title="Each request is signed with this provider's own credentials, so it is always sent to the provider itself. Route ALL LLM traffic does not cover it."
                >
                  Called directly, not via your gateway
                </Badge>
              )}
            </CardHeader>
            <CardContent className="mt-auto p-4 pt-0">
              {provider.fields.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No configuration needed. Ready to use.
                </p>
              ) : (
                <div className="flex gap-2">
                  <ProviderConfigDialog
                    provider={provider}
                    onSave={saveProvider}
                    savedConfig={
                      integrations.find(
                        (i) => i.provider === provider.id && !i.id.startsWith("enc-"),
                      )?.config
                    }
                  />
                  {mayOfferDisconnect(readState, providerFacts(provider.id)) && (
                    <Button
                      aria-label={`Disconnect ${provider.name}`}
                      variant="outline"
                      size="sm"
                      className="text-destructive"
                      onClick={() => disconnectProvider(provider.id)}
                    >
                      <X className="h-3 w-3 mr-1" /> Disconnect
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

// Cloud providers with no live connection test still get a network-path check:
// it resolves the endpoint (or regional host) and reads the proxy settings,
// with no credentials and no request to the provider.
const PATH_CHECK_PROVIDER: Record<
  string,
  "bedrock" | "vertex" | "oci_genai" | "azure_openai" | "claude_aws"
> = {
  bedrock: "bedrock",
  vertex_ai: "vertex",
  oci_genai: "oci_genai",
  azure_openai: "azure_openai",
  claude_aws: "claude_aws",
};

// Providers a route-all LLM gateway cannot carry: each request is signed with
// the provider's own credentials, so it is always sent to the provider itself.
const GATEWAY_BYPASS = new Set(["bedrock", "vertex_ai", "azure_openai", "oci_genai", "claude_aws"]);

// The three network setups (docs/PRIVATE_GENAI_CONNECTIVITY.md). Public and
// Private DNS save the same thing, no endpoint: they differ only in what the
// hostname resolves to from this server, which Check network path shows. A
// private endpoint URL is an override, checked against the provider's domain.
const ENDPOINT_OVERRIDE: Record<string, EndpointProvider> = {
  bedrock: "bedrock",
  vertex_ai: "vertex",
  oci_genai: "oci_genai",
  claude_aws: "claude_aws",
};
type NetworkMode = "public" | "private_dns" | "endpoint";
const NETWORK_MODES: { value: NetworkMode; label: string; hint: string }[] = [
  {
    value: "public",
    label: "Public",
    hint: "The provider's public hostname, over the internet or through the proxy.",
  },
  {
    value: "private_dns",
    label: "Private DNS",
    hint: "The same hostname, resolving to a private endpoint from this server: a private DNS zone, or a VPN / Direct Connect / ExpressRoute / Interconnect link. Nothing to enter; Check network path confirms it.",
  },
  {
    value: "endpoint",
    label: "Private endpoint URL",
    hint: "An endpoint-specific name, such as a VPC endpoint's own DNS name.",
  },
];

/**
 * The credential fields of the encrypted providers (Bedrock, Azure, Vertex,
 * OCI, Claude on AWS), picked as secrets since R494: the chat call resolves
 * them for the credential's owner toward the provider's own endpoint
 * (src/utils/providers/credentialHosts.ts). Their other fields are settings.
 */
const ENCRYPTED_SECRET_FIELDS: Record<string, readonly string[]> = {
  bedrock: ["access_key_id", "secret_access_key", "session_token"],
  claude_aws: ["api_key", "access_key_id", "secret_access_key", "session_token"],
  azure_openai: ["api_key"],
  vertex_ai: ["service_account_json"],
  oci_genai: ["private_key"],
};

/** Which credential fields a Claude on AWS or Bedrock form may leave empty. */
const OPTIONAL_SECRET_FIELDS: Record<string, readonly string[]> = {
  // The pair too: without it the deployment's own AWS role signs, where the
  // operator offers it, and the form says so.
  bedrock: ["access_key_id", "secret_access_key", "session_token"],
  // An API key, or an access key pair: either half may be left empty.
  claude_aws: ["api_key", "access_key_id", "secret_access_key", "session_token"],
};

/**
 * Whether a provider field is a key picked as a secret: the API key of a
 * provider kept in the `integrations` table (R493), and the credential fields
 * of the encrypted providers (R494). The server resolves either from a
 * reference at run time.
 */
function isSecretPickedField(providerId: string, key: string): boolean {
  if (ENCRYPTED_PROVIDERS.has(providerId)) {
    return ENCRYPTED_SECRET_FIELDS[providerId]?.includes(key) ?? false;
  }
  return key === "api_key";
}

function ProviderConfigDialog({
  provider,
  onSave,
  savedConfig,
}: {
  provider: (typeof LLM_PROVIDERS)[0];
  onSave: (id: string, config: Record<string, string>) => Promise<{ ok: boolean; detail?: string }>;
  /** The saved row's config, as this page reads it: says which secret, or that a key is saved. */
  savedConfig?: Record<string, unknown>;
}) {
  const [config, setConfig] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(false);
  const savedKey = savedSecretField(savedConfig, "api_key");
  // A picked secret is a reference, not a key, so opening the dialog shows
  // it again. A key saved directly stays out of the form, and is kept while
  // the field is left alone.
  useEffect(() => {
    if (!open || !savedKey.ref || !isSecretPickedField(provider.id, "api_key")) return;
    setConfig((c) => (c.api_key === undefined ? { ...c, api_key: savedKey.ref } : c));
  }, [open, savedKey.ref, provider.id]);
  const [testing, setTesting] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [pathCheck, setPathCheck] = useState<null | {
    ok: boolean;
    text: string;
    kind?: "private" | "public" | "proxy" | "unknown";
    certInvalid?: boolean;
  }>(null);
  const [checkingPath, setCheckingPath] = useState(false);
  const pathTarget = PATH_CHECK_PROVIDER[provider.id];
  const override = ENDPOINT_OVERRIDE[provider.id];
  const endpointField = override ? provider.fields.find((f) => f.key === "endpoint") : undefined;
  const [networkMode, setNetworkMode] = useState<NetworkMode>("public");

  function chooseNetworkMode(mode: NetworkMode) {
    setNetworkMode(mode);
    setPathCheck(null);
    // Only the endpoint mode saves an endpoint.
    if (mode !== "endpoint")
      setConfig((c) => {
        const next = { ...c };
        delete next.endpoint;
        return next;
      });
  }

  async function checkPath() {
    if (!pathTarget) return;
    setCheckingPath(true);
    setPathCheck(null);
    try {
      const r = await checkProviderNetworkPath({
        data: {
          provider: pathTarget,
          region: config.region?.trim() || undefined,
          endpoint: config.endpoint?.trim() || undefined,
        },
      });
      if (!r.ok) {
        setPathCheck({ ok: false, text: r.error });
        return;
      }
      const kind = r.path.proxied
        ? "proxy"
        : r.path.privateAddress === true
          ? "private"
          : r.path.privateAddress === false
            ? "public"
            : "unknown";
      setPathCheck({
        ok: true,
        kind,
        certInvalid: r.path.tls?.valid === false,
        text: `${r.path.host} — ${r.path.summary}`,
      });
    } catch (e) {
      setPathCheck({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setCheckingPath(false);
    }
  }
  // Ollama auto-detection: when the dialog opens we probe the default
  // localhost:11434 FROM THE SERVER; a hit turns connecting into one click.
  const [ollamaProbe, setOllamaProbe] = useState<null | {
    running: boolean;
    endpoint: string;
    models: string[];
    detail: string;
  }>(null);

  useEffect(() => {
    if (!open || provider.id !== "ollama") return;
    setOllamaProbe(null);
    let cancelled = false;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      try {
        const probe = await detectOllama({ data: { access_token: token } });
        if (cancelled) return;
        setOllamaProbe(probe);
        if (probe.running) {
          setConfig((c) => ({ ...c, endpoint: c.endpoint || probe.endpoint }));
        }
      } catch {
        if (!cancelled) {
          setOllamaProbe({
            running: false,
            endpoint: "",
            models: [],
            detail: "Detection failed — enter the address manually.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, provider.id]);

  // "Require a private network path" starts from the operator's default
  // (GENAI_REQUIRE_PRIVATE) for a new integration; off unless set. The same
  // answer says whether a Bedrock connection may leave its keys empty.
  useEffect(() => {
    if (!open || (config.require_private !== undefined && config.app_role !== undefined)) return;
    let cancelled = false;
    void getPrivateConnectivityDefaults()
      .then((d) => {
        if (cancelled) return;
        setConfig((c) => ({
          ...c,
          require_private: c.require_private ?? (d.requirePrivateDefault ? "true" : "false"),
          app_role: d.bedrockAppRole ? "true" : "false",
          bedrock_region: d.bedrockRegion ?? "",
        }));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, config.require_private, config.app_role]);

  const willTest = TESTABLE_PROVIDERS.has(provider.id);

  async function handleSubmit() {
    if (endpointField && networkMode === "endpoint" && !config.endpoint?.trim()) {
      setLastError("Enter the private endpoint URL, or choose Public or Private DNS.");
      return;
    }
    setTesting(true);
    setLastError(null);
    // Ollama: an empty address means "use the auto-detected local daemon".
    const effectiveConfig =
      provider.id === "ollama" && !config.endpoint?.trim()
        ? { ...config, endpoint: ollamaProbe?.endpoint || "http://localhost:11434" }
        : config;
    const res = await onSave(provider.id, effectiveConfig);
    setTesting(false);
    if (res.ok) {
      if (provider.id === "ollama") invalidateOllamaModels();
      setOpen(false);
      setConfig({});
      setNetworkMode("public");
    } else {
      // Always surface the EXACT upstream message — never swallow it behind a
      // generic "Could not connect to provider". If the server returned no
      // detail at all (rare), say so explicitly so the user knows the form
      // didn't get a real response back.
      setLastError(
        (res.detail && res.detail.trim()) ||
          "No response detail returned from the provider — the request may have been blocked before reaching it.",
      );
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setLastError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="flex-1">
          <Settings2 className="h-3 w-3 mr-1" /> Configure
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Configure {provider.name}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{provider.description}</p>
        {willTest && provider.id !== "ollama" && (
          <p className="text-xs text-muted-foreground border-l-2 border-primary/40 pl-2">
            We'll make a real authenticated call to verify your credentials before saving.
          </p>
        )}
        {provider.id === "ollama" && (
          <div
            className={
              ollamaProbe === null
                ? "rounded-md border border-border/60 bg-muted/40 p-2.5"
                : ollamaProbe.running
                  ? "rounded-md border border-emerald-500/40 bg-emerald-500/10 p-2.5"
                  : "rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5"
            }
          >
            {ollamaProbe === null ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" /> Checking for Ollama on this server…
              </p>
            ) : ollamaProbe.running ? (
              <>
                <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <Check className="h-3 w-3" /> {ollamaProbe.detail}
                </p>
                {ollamaProbe.models.length > 0 && (
                  <p className="mt-1 break-words font-mono text-[11px] text-muted-foreground">
                    {ollamaProbe.models.slice(0, 8).join(" · ")}
                    {ollamaProbe.models.length > 8 ? " · …" : ""}
                  </p>
                )}
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Just click Connect — or point the address at a different instance below.
                </p>
              </>
            ) : (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                No Ollama detected on this server ({ollamaProbe.detail}). Enter the IP address and
                port of a reachable Ollama instance below, e.g.{" "}
                <code className="text-[11px]">http://192.168.1.20:11434</code>.
              </p>
            )}
          </div>
        )}
        <div className="space-y-4">
          {provider.id === "bedrock" && config.app_role === "true" && (
            <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              {config.bedrock_region
                ? `Bedrock is already connected for everyone here, in ${config.bedrock_region}, with this deployment's own AWS role. Save a connection only to use another region or your own AWS account: `
                : "This deployment lets Bedrock be called with its own AWS role. "}
              Give the region and leave the keys empty to use the role; its usage is billed to the
              deployment&apos;s AWS account.
            </p>
          )}
          {provider.fields
            .filter((field) => field !== endpointField)
            .map((field) => (
              <div key={field.key} className="space-y-2">
                <Label htmlFor={`provider-${provider.id}-${field.key}`}>{field.label}</Label>
                {isSecretPickedField(provider.id, field.key) ? (
                  <>
                    {ENCRYPTED_PROVIDERS.has(provider.id) ? (
                      // These forms start empty on every edit (nothing saved
                      // is read back), so there is no saved key to show.
                      <SecretSelect
                        id={`provider-${provider.id}-${field.key}`}
                        value={config[field.key] || ""}
                        onChange={(v) => setConfig((c) => ({ ...c, [field.key]: v }))}
                        optional={OPTIONAL_SECRET_FIELDS[provider.id]?.includes(field.key)}
                        destination={encryptedProviderHosts(provider.id, {
                          region: config.region,
                          location: config.region,
                          endpoint: config.endpoint,
                        })}
                        disabled={testing}
                        suggestedName={suggestSecretName(`${provider.id}_${field.key}`)}
                        purpose={`For ${provider.name}: ${field.label}.`}
                      />
                    ) : (
                      <SecretSelect
                        id={`provider-${provider.id}-${field.key}`}
                        value={config[field.key] || ""}
                        onChange={(v) => setConfig((c) => ({ ...c, [field.key]: v }))}
                        storedKey={savedKey.stored}
                        optional={provider.id === "vllm"}
                        destination={integrationHosts("llm_provider", provider.id)(config) ?? []}
                        disabled={testing}
                        suggestedName={suggestSecretName(`${provider.id}_api_key`)}
                        purpose={`For ${provider.name}'s API key${field.placeholder ? ` (${field.placeholder})` : ""}.`}
                      />
                    )}
                    <p className="text-xs text-muted-foreground">
                      A secret holding the {ENCRYPTED_PROVIDERS.has(provider.id) ? "value" : "key"},
                      sent only to this provider&apos;s API (or the endpoint you set). Its value
                      stays encrypted in Secrets and is never shown.
                    </p>
                  </>
                ) : (
                  <Input
                    id={`provider-${provider.id}-${field.key}`}
                    type={field.type}
                    placeholder={field.placeholder}
                    value={config[field.key] || ""}
                    onChange={(e) => setConfig({ ...config, [field.key]: e.target.value })}
                    disabled={testing}
                  />
                )}
              </div>
            ))}
          <fieldset className="space-y-3 rounded-md border p-2.5" data-testid="network-section">
            <legend className="px-1 text-sm font-medium">Network</legend>
            {endpointField && (
              <RadioGroup
                value={networkMode}
                onValueChange={(v) => chooseNetworkMode(v as NetworkMode)}
                disabled={testing}
                aria-label="Network"
                data-testid="network-mode"
                className="gap-2"
              >
                {NETWORK_MODES.map((m) => (
                  <div key={m.value} className="flex items-start gap-2">
                    <RadioGroupItem
                      value={m.value}
                      id={`network-${provider.id}-${m.value}`}
                      className="mt-0.5"
                    />
                    <Label
                      htmlFor={`network-${provider.id}-${m.value}`}
                      className="space-y-0.5 font-normal"
                    >
                      <span className="block text-sm font-medium">{m.label}</span>
                      <span className="block text-xs text-muted-foreground">{m.hint}</span>
                    </Label>
                  </div>
                ))}
              </RadioGroup>
            )}
            {override && endpointField && networkMode === "endpoint" && (
              <div className="space-y-1.5">
                <Label htmlFor={`endpoint-${provider.id}`}>Private endpoint URL</Label>
                <Input
                  id={`endpoint-${provider.id}`}
                  data-testid="private-endpoint-input"
                  type="text"
                  placeholder={endpointField.placeholder}
                  value={config.endpoint || ""}
                  onChange={(e) => setConfig({ ...config, endpoint: e.target.value })}
                  disabled={testing}
                />
                <p className="text-xs text-muted-foreground">
                  An https address, with no path, on{" "}
                  {endpointHosts(override, config.region).join(" or ")}.
                </p>
              </div>
            )}
            {provider.id === "azure_openai" && (
              <p className="text-xs text-muted-foreground">
                For a private endpoint, keep the resource&apos;s own hostname above and make it
                resolve privately from this server. A <code>privatelink</code> name is refused.
              </p>
            )}
            <div className="flex items-start gap-3">
              <Switch
                id={`require-private-${provider.id}`}
                data-testid="require-private-switch"
                checked={config.require_private === "true"}
                onCheckedChange={(v) =>
                  setConfig({ ...config, require_private: v ? "true" : "false" })
                }
                disabled={testing}
              />
              <div className="space-y-0.5">
                <Label htmlFor={`require-private-${provider.id}`} className="text-sm">
                  Require a private network path
                </Label>
                <p className="text-xs text-muted-foreground">
                  Refuse calls unless the endpoint resolves to a private address here, or the call
                  goes through the proxy — so a missing private DNS zone fails loudly instead of
                  sending traffic over the internet. Off unless you need it.
                </p>
              </div>
            </div>
            {pathTarget && (
              <div className="space-y-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => void checkPath()}
                  disabled={checkingPath || testing}
                >
                  {checkingPath ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" /> Checking the network
                      path…
                    </>
                  ) : (
                    "Check network path"
                  )}
                </Button>
                {pathCheck && (
                  <p
                    data-testid="network-path-result"
                    className={`text-xs break-words ${
                      !pathCheck.ok
                        ? "text-destructive"
                        : pathCheck.kind === "public" || pathCheck.certInvalid
                          ? "text-warning"
                          : pathCheck.kind === "unknown"
                            ? "text-muted-foreground"
                            : "text-primary"
                    }`}
                  >
                    {pathCheck.text}
                    {pathCheck.ok && pathCheck.kind === "public"
                      ? " — this resolves to a public address, so calls go over the internet. For a private endpoint, check its private DNS zone or set the endpoint URL."
                      : ""}
                    {pathCheck.ok && pathCheck.certInvalid
                      ? " Calls to this name will fail TLS verification: reach the endpoint by a name its certificate covers."
                      : ""}
                  </p>
                )}
              </div>
            )}
          </fieldset>
          {lastError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5">
              <p className="text-xs font-semibold text-destructive flex items-center gap-1.5 mb-1">
                <X className="h-3 w-3" /> Connection failed
              </p>
              <p className="text-xs text-destructive/90 font-mono break-words">{lastError}</p>
            </div>
          )}
          <Button onClick={handleSubmit} className="w-full" disabled={testing}>
            {testing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" /> Testing connection…
              </>
            ) : provider.id === "ollama" ? (
              "Connect"
            ) : willTest ? (
              "Test & connect"
            ) : (
              "Save"
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
