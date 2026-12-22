import { OPENROUTER_PICK_IDS } from "@/lib/openrouterModels";
import { RERANK_PROVIDERS } from "@/lib/rerankers";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { useState, useEffect, useMemo, useRef } from "react";
import { loadDraft, saveDraft, clearDraft } from "@/lib/formDraft";
import { supabase } from "@/integrations/supabase/client";
import { listAgentMemoryItems, type MemoryItemView } from "@/utils/memory.functions";
import { loadInstanceStatus, useInstanceDefaultModel } from "@/hooks/use-instance-default-model";
import { allowedProviders, isModelAllowedByRules, useMyModelRules } from "@/hooks/use-iam";
import { useOllamaModels } from "@/hooks/use-ollama-models";
import { loadProviderModels, useProviderModels } from "@/hooks/use-provider-models";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge, ChipButton } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { userErrorMessage } from "@/lib/userError";
import { NAME_MAX_LENGTH, nameProblem } from "@/lib/visibleName";
import { sqlScopeHint, sqlToolScope } from "@/lib/sqlToolScope";
import {
  DESCRIPTION_MAX_LENGTH,
  LIST_MAX_LENGTH,
  PROMPT_MAX_LENGTH,
  SHORT_TEXT_MAX_LENGTH,
  URL_MAX_LENGTH,
  lengthProblem,
} from "@/lib/textLimits";
import { CharCount } from "@/components/ui/char-count";
import {
  Shield,
  Zap,
  Search,
  Globe,
  Calculator,
  Database,
  Workflow,
  GitBranch,
  Webhook,
  Clock,
  CloudSun,
  BarChart3,
  BrainCircuit,
  Wrench,
  BookOpen,
  Plug,
  Send,
  Brain,
  FlaskConical,
  Trash2,
  Boxes,
  HeartPulse,
  Network,
  Lock,
  HelpCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Json } from "@/integrations/supabase/types";
import { ModelRegistryPicker } from "@/components/agents/ModelRegistryPicker";
import { ToolMissing, useToolReadiness } from "@/components/agents/ToolReadiness";
import { SecretSelect } from "@/components/secrets/SecretSelect";
import { webToolKeyHost, webToolKeySecretName } from "@/lib/webToolProviders";
import { ModelCombobox } from "@/components/models/ModelCombobox";
import { PromptLibraryPicker } from "@/components/prompts/PromptLibraryPicker";
import { SkillPicker } from "@/components/skills/SkillPicker";
import { isImageModelId } from "@/lib/providerSupport";
import {
  PII_ENTITIES,
  PII_ENTITY_LABELS,
  blockedPatternProblems,
  type PiiEntity,
} from "@/utils/guardrails";
import { snapshotAgentVersion, toSnapshot } from "@/lib/agentVersions";
import { connectedLlmProviders } from "@/lib/connectedProviders";
import { BuiltInWebToolHint, MissingWebToolKeyHint } from "@/components/agents/WebToolHints";

/**
 * What follows a failure's first sentence when its reason is not one we can
 * name: the database's or the browser's own text is never the toast here.
 */
const TRY_AGAIN = "Try again in a moment.";

type BuiltInTool = {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  category: "search" | "utility" | "automation" | "knowledge" | "data";
  requiresConfig?: boolean;
  // When true, this card is informational only — the capability is enabled
  // automatically by another setting (e.g. linking a knowledge base).
  passive?: boolean;
};

// Curated list — every tool here is fully implemented server-side in
// src/utils/tools/registry.server.ts and surfaced to the LLM via TOOLABLE_IDS.
// Anything cosmetic was intentionally removed: the agent will never advertise
// a capability it cannot actually run.
const BUILT_IN_TOOLS: BuiltInTool[] = [
  // Search & retrieval
  {
    id: "web_search",
    name: "Web search",
    description:
      "Search the web in real-time. Built-in Firecrawl, or bring your own key (Brave / SerpAPI / Tavily).",
    icon: Search,
    category: "search",
    requiresConfig: true,
  },
  {
    id: "web_browse",
    name: "Web browser",
    description:
      "Fetch a URL as clean markdown for the agent to read. Built-in Firecrawl or your own (ScrapingBee).",
    icon: Globe,
    category: "search",
    requiresConfig: true,
  },

  // Knowledge — auto-enabled when the agent has a knowledge base linked.
  {
    id: "kb_search",
    name: "Knowledge base search",
    description:
      "Search documents in this agent's connected knowledge bases. Auto-enabled when a KB is linked above.",
    icon: BookOpen,
    category: "knowledge",
    passive: true,
  },
  {
    id: "kb_graph_search",
    name: "Knowledge graph search",
    description:
      "Multi-hop Graph RAG over the KB's entity relationships. Build the graph in Knowledge → Graph first, then link the KB above.",
    icon: GitBranch,
    category: "knowledge",
  },

  // Data — runs SQL against the user's uploaded CSV tables.
  {
    id: "sql_query",
    name: "SQL query",
    description:
      "Run read-only SELECT against your uploaded tables, and against your warehouse connections and the lakehouse when any are connected. Pick below what it may read.",
    icon: Database,
    category: "data",
    requiresConfig: true,
  },
  {
    id: "metric_query",
    name: "Semantic metrics",
    description:
      "Query governed metrics + dimensions defined in the Semantic Layer, so business definitions (revenue, active customers) compute consistently. Pick which models this agent may read — it gets none until you do.",
    icon: Database,
    category: "data",
    requiresConfig: true,
  },
  {
    id: "ontology_query",
    name: "Enterprise Ontology",
    description:
      "Ask about business objects (customers, orders, shipments…), follow the links between them, read certified metrics and request changes through approved actions — through the ontologies you pick. It gets none until you do.",
    icon: Network,
    category: "data",
    requiresConfig: true,
  },
  {
    id: "data_health",
    name: "Data health",
    description:
      "Answer whether a table is fresh, complete and trustworthy from your data monitors and their open incidents (Data engineering → Data monitors).",
    icon: HeartPulse,
    category: "data",
    requiresConfig: false,
  },
  {
    id: "ml_predict",
    name: "ML predictions",
    description:
      "Score rows with trained models from ML Models — yours and those shared with you. The agent lists models, their feature columns and categories, then predicts; every prediction is audited with a digest.",
    icon: Brain,
    category: "data",
    requiresConfig: true,
  },
  {
    id: "ml_train",
    name: "Propose ML models",
    description:
      "Suggest a model to train on a lakehouse table when asked. Nothing trains until you approve the proposal in your approvals inbox; it is checked against the table's columns first.",
    icon: FlaskConical,
    category: "data",
    requiresConfig: false,
  },

  // Utilities — keyless, real implementations.
  {
    id: "calculator",
    name: "Calculator",
    description:
      "Safe math expression evaluator. Handles arithmetic, percentages, and formulas. No key needed.",
    icon: Calculator,
    category: "utility",
  },
  {
    id: "datetime",
    name: "Date & time",
    description: "Current date/time in any IANA timezone. No key needed.",
    icon: Clock,
    category: "utility",
  },
  {
    id: "weather",
    name: "Weather",
    description: "Current conditions + 3-day forecast for any place via Open-Meteo. No key needed.",
    icon: CloudSun,
    category: "utility",
  },

  // Automation
  {
    id: "n8n_run_workflow",
    name: "n8n workflow",
    description:
      "Start workflows on your connected n8n instance through their Webhook trigger (the workflow must be active). Limit which ones in the Workflows section below.",
    icon: Workflow,
    category: "automation",
    requiresConfig: true,
  },
  {
    id: "mcp_call_tool",
    name: "MCP tool",
    description:
      "Invoke tools on connected MCP servers. Toggle on, then pick which servers this agent may call.",
    icon: Plug,
    category: "automation",
    requiresConfig: true,
  },
  {
    id: "send_notification",
    name: "Send notification",
    description:
      "Post a message to your connected Slack / Teams / Discord / webhook channels. Connect a channel under Integrations → Notifications first.",
    icon: Send,
    category: "automation",
  },
];

const TOOL_CATEGORIES = [
  { id: "search", label: "Search & retrieval" },
  { id: "knowledge", label: "Knowledge" },
  { id: "data", label: "Data" },
  { id: "utility", label: "Utilities" },
  { id: "automation", label: "Automation" },
] as const;

type WorkflowProvider = {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  openSource: boolean;
  fields: { key: string; label: string; placeholder: string; type?: string }[];
};

const WORKFLOW_PROVIDERS: WorkflowProvider[] = [
  {
    id: "n8n",
    name: "n8n",
    description: "Fair-code workflow automation (open source)",
    icon: Workflow,
    openSource: true,
    fields: [
      {
        key: "webhook_url",
        label: "Webhook URL",
        placeholder: "https://n8n.example.com/webhook/...",
      },
      {
        key: "auth_header",
        label: "Auth header (optional)",
        placeholder: "Bearer ...",
        type: "password",
      },
      // Allow-list of workflow ids the n8n_run_workflow tool may execute. Comma-separated.
      // Empty = the agent may run any workflow on the connected instance. The chat route
      // parses this as `tools.workflows.n8n.workflow_ids` and enforces it server-side.
      {
        key: "workflow_ids",
        label: "Allowed workflow IDs (comma-separated, optional)",
        placeholder: "wf_abc123, wf_xyz789",
      },
    ],
  },
  {
    id: "activepieces",
    name: "Activepieces",
    description: "MIT-licensed open source automation",
    icon: Workflow,
    openSource: true,
    fields: [
      {
        key: "webhook_url",
        label: "Trigger webhook URL",
        placeholder: "https://cloud.activepieces.com/api/v1/webhooks/...",
      },
    ],
  },
  {
    id: "node_red",
    name: "Node-RED",
    description: "Flow-based programming for IoT & APIs (open source)",
    icon: GitBranch,
    openSource: true,
    fields: [
      {
        key: "endpoint",
        label: "HTTP-in endpoint",
        placeholder: "https://nodered.example.com/agent-trigger",
      },
      { key: "auth_token", label: "Auth token (optional)", placeholder: "...", type: "password" },
    ],
  },
  {
    id: "windmill",
    name: "Windmill",
    description: "Open-source dev platform for scripts & workflows",
    icon: Wrench,
    openSource: true,
    fields: [
      { key: "workspace", label: "Workspace", placeholder: "my-workspace" },
      { key: "script_path", label: "Script/flow path", placeholder: "f/folder/my_flow" },
      { key: "token", label: "API token", placeholder: "...", type: "password" },
      { key: "base_url", label: "Base URL", placeholder: "https://app.windmill.dev" },
    ],
  },
  {
    id: "temporal",
    name: "Temporal",
    description: "Open-source durable workflow orchestration",
    icon: BrainCircuit,
    openSource: true,
    fields: [
      { key: "namespace", label: "Namespace", placeholder: "default" },
      { key: "task_queue", label: "Task queue", placeholder: "agent-tasks" },
      { key: "workflow_type", label: "Workflow type", placeholder: "AgentWorkflow" },
      { key: "endpoint", label: "Frontend address", placeholder: "temporal.example.com:7233" },
    ],
  },
  {
    id: "airflow",
    name: "Apache Airflow",
    description: "Open-source workflow orchestration (DAGs)",
    icon: Workflow,
    openSource: true,
    fields: [
      { key: "base_url", label: "Airflow base URL", placeholder: "https://airflow.example.com" },
      { key: "dag_id", label: "DAG ID", placeholder: "agent_pipeline" },
      { key: "username", label: "Username", placeholder: "admin" },
      { key: "password", label: "Password", placeholder: "...", type: "password" },
    ],
  },
  {
    id: "huginn",
    name: "Huginn",
    description: "Open-source IFTTT-style agent system",
    icon: Workflow,
    openSource: true,
    fields: [
      {
        key: "webhook_url",
        label: "Agent webhook URL",
        placeholder: "https://huginn.example.com/users/.../web_requests/...",
      },
      { key: "secret", label: "Secret", placeholder: "...", type: "password" },
    ],
  },
  {
    id: "zapier",
    name: "Zapier",
    description: "Hosted automation (5000+ apps)",
    icon: Webhook,
    openSource: false,
    fields: [
      {
        key: "webhook_url",
        label: "Catch Hook URL",
        placeholder: "https://hooks.zapier.com/hooks/catch/...",
      },
    ],
  },
  {
    id: "make",
    name: "Make (Integromat)",
    description: "Visual automation platform",
    icon: Webhook,
    openSource: false,
    fields: [
      { key: "webhook_url", label: "Webhook URL", placeholder: "https://hook.make.com/..." },
    ],
  },
  {
    id: "custom_webhook",
    name: "Custom webhook",
    description: "Trigger any HTTP endpoint",
    icon: Webhook,
    openSource: false,
    fields: [
      { key: "url", label: "Endpoint URL", placeholder: "https://api.example.com/trigger" },
      { key: "method", label: "HTTP method", placeholder: "POST" },
      { key: "headers", label: "Headers (JSON)", placeholder: '{"Authorization": "Bearer ..."}' },
    ],
  },
];

const PROVIDERS = [
  { value: "openai", label: "OpenAI" },
  { value: "gemini", label: "Google Gemini" },
  { value: "grok", label: "Grok (xAI)" },
  { value: "groq", label: "Groq (LPU inference)" },
  { value: "openrouter", label: "OpenRouter" },
  { value: "ollama", label: "Ollama (local)" },
  { value: "bedrock", label: "AWS Bedrock" },
  { value: "vertex", label: "Google Vertex AI (your account)" },
  { value: "anthropic", label: "Anthropic direct (your API key)" },
  { value: "azure_openai", label: "Azure OpenAI (your deployment)" },
  { value: "oci_genai", label: "OCI Generative AI (your tenancy)" },
  { value: "claude_aws", label: "Claude Platform on AWS (your account)" },
  { value: "qwen", label: "Qwen (Alibaba DashScope)" },
  { value: "vllm", label: "vLLM (self-hosted)" },
];

const EXTERNAL_PROVIDERS = new Set([
  "bedrock",
  "vertex",
  "azure_openai",
  "oci_genai",
  "qwen",
  "claude_aws",
]);

const MODEL_SUGGESTIONS: Record<string, string[]> = {
  openai: [
    "gpt-5",
    "gpt-5-mini",
    "gpt-5-nano",
    "gpt-5.2",
    "gpt-4.1",
    "gpt-4.1-mini",
    "gpt-4o",
    "gpt-4o-mini",
    "gpt-4-turbo",
    "gpt-3.5-turbo",
    "o3",
    "o3-mini",
    "o1",
    "o1-preview",
    "o1-mini",
  ],
  gemini: [
    "gemini-4-hydrogen",
    "gemini-3.5-flash",
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
    "gemini-3.1-flash-image-preview",
    "gemini-3-pro-image-preview",
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash-image",
  ],
  grok: ["grok-4", "grok-3", "grok-3-mini", "grok-2-1212"],
  ollama: ["llama3.1", "mistral", "codellama", "mixtral"],
  // Nothing by heart: what Bedrock offers differs by region, and an id that is
  // right in one is refused in another. The region's own list is read.
  bedrock: [],
  vertex: ["gemini-4-hydrogen", "gemini-3.5-flash", "gemini-2.5-flash-lite"],
  anthropic: [
    "claude-haiku-5-5",
    "claude-sonnet-5-5",
    "claude-opus-5-5",
    "claude-fable-5-2",
    "claude-haiku-4-5",
  ],
  azure_openai: ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo"],
  claude_aws: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-haiku-4-5"],
  oci_genai: [
    "cohere.command-r-plus-08-2024",
    "cohere.command-r-08-2024",
    "meta.llama-3.1-70b-instruct",
    "meta.llama-3.1-405b-instruct",
  ],
  qwen: [
    "qwen-max",
    "qwen-plus",
    "qwen-turbo",
    "qwen2.5-72b-instruct",
    "qwen2.5-32b-instruct",
    "qwen2.5-coder-32b-instruct",
  ],
  vllm: [
    "meta-llama/Meta-Llama-3.1-8B-Instruct",
    "meta-llama/Meta-Llama-3.1-70B-Instruct",
    "mistralai/Mistral-7B-Instruct-v0.3",
    "Qwen/Qwen2.5-7B-Instruct",
    "Qwen/Qwen2.5-72B-Instruct",
    "deepseek-ai/DeepSeek-V2.5",
  ],
  groq: [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "llama-3.1-70b-versatile",
    "llama3-70b-8192",
    "llama3-8b-8192",
    "mixtral-8x7b-32768",
    "gemma2-9b-it",
    "deepseek-r1-distill-llama-70b",
    "qwen-2.5-32b",
    "qwen-2.5-coder-32b",
  ],
  openrouter: [
    // openrouter/free is OpenRouter's smart router that picks a free model at
    // random matching the request's required features (tools, vision, JSON).
    // 200K ctx, $0/token. Same /v1/chat/completions endpoint + same API key —
    // the only difference is the model slug.
    "openrouter/free",
    ...OPENROUTER_PICK_IDS,
  ],
};

export type Agent = {
  id: string;
  name: string;
  description: string | null;
  system_prompt: string | null;
  llm_provider: string;
  llm_model: string;
  temperature: number;
  max_tokens: number;
  tools: Json;
  n8n_webhook_url: string | null;
  knowledge_base_id: string | null;
  is_active: boolean;
};

/**
 * The agent's tools column as this form reads it. Every field may be missing
 * from an older row, and the lists are checked where they are read.
 */
type StoredTools = {
  guardrails?: Partial<Guardrails>;
  builtInTools?: Record<string, boolean>;
  skillIds?: unknown;
  toolConfigs?: Record<string, Record<string, unknown>>;
  workflows?: Record<string, Record<string, string>>;
  activeWorkflows?: Record<string, boolean>;
  mcpServerNames?: unknown[];
  routeThroughGateway?: boolean;
  biVisuals?: boolean;
  /** Agent Chat may ask a clarifying question; absent means on. */
  clarifyingQuestions?: boolean;
  knowledgeBaseIds?: unknown;
  reranker?: { provider?: string; model?: string } | null;
};

type Guardrails = {
  enableInputFilters: boolean;
  enableOutputFilters: boolean;
  blockPII: boolean;
  blockProfanity: boolean;
  maxTurnsPerConversation: number;
  maxInputLength: number;
  rateLimitPerMinute: number;
  topicRestrictions: string;
  allowedTopics: string;
  blockedPatterns: string;
  requireApprovalAboveTokens: number;
  enableCitationCheck: boolean;
  enableHallucinationFilter: boolean;
  contentSafetyLevel: "off" | "low" | "medium" | "high";
  customFilterPrompt: string;
  // PII / data-protection policy — see src/utils/guardrails.ts, which is what
  // actually enforces this on every LLM call (chat, swarm nodes, embeds).
  piiMode: "off" | "redact" | "block";
  piiEntities: PiiEntity[];
  piiApplyTo: "input" | "output" | "both";
};

/** Why a blocked input pattern cannot be used, as the form says it. */
function patternProblemText(p: { line: number; reason: "invalid" | "slow" }): string {
  return p.reason === "slow"
    ? `Blocked input pattern on line ${p.line} could take too long to check: it repeats a group that itself repeats. Simplify it.`
    : `Blocked input pattern on line ${p.line} is not a valid regular expression, so it would block nothing.`;
}

const defaultGuardrails: Guardrails = {
  enableInputFilters: false,
  enableOutputFilters: false,
  blockPII: false,
  blockProfanity: false,
  maxTurnsPerConversation: 50,
  maxInputLength: 4000,
  rateLimitPerMinute: 20,
  topicRestrictions: "",
  allowedTopics: "",
  blockedPatterns: "",
  requireApprovalAboveTokens: 0,
  enableCitationCheck: false,
  enableHallucinationFilter: false,
  contentSafetyLevel: "off",
  customFilterPrompt: "",
  piiMode: "off",
  piiEntities: [],
  piiApplyTo: "both",
};

type KnowledgeBase = { id: string; name: string };

type DataTable = { id: string; name: string; is_sample: boolean; columns: unknown };
type WarehouseConn = { id: string; name: string; provider: string };

// Per-agent memory configuration. Backed by the `agent_memory_config` table —
// one row per agent. Defaults match DEFAULT_MEMORY_CONFIG in
// src/utils/memory/types.ts. STM is on by default; LTM is opt-in.
type MemoryConfigForm = {
  stm_enabled: boolean;
  stm_window_messages: number;
  stm_summarize: boolean;
  ltm_enabled: boolean;
  ltm_auto_extract: boolean;
  ltm_max_items: number;
  ltm_recall_top_k: number;
  chat_retention_days: number;
};

const DEFAULT_MEMORY_CONFIG_FORM: MemoryConfigForm = {
  stm_enabled: true,
  stm_window_messages: 20,
  stm_summarize: true,
  ltm_enabled: false,
  ltm_auto_extract: true,
  ltm_max_items: 200,
  ltm_recall_top_k: 5,
  chat_retention_days: 7,
};

// Read through the server since R445: items are sealed under their owner's key.
type MemoryItemRow = MemoryItemView;

// Scoped to *creating* a new agent only. An edit already loads the agent's
// real saved values from the database — silently overlaying a stray leftover
// draft on top of those would be more confusing than helpful, and the "New
// Agent" dialog only ever has one instance open, so a single fixed key is
// enough (no per-agent id needed, unlike an edit draft would require).
const AGENT_DRAFT_KEY = "agentForm:draft:create";

// Everything a user directly types or picks while building a new agent. The
// guardrails/tools/memory tabs each build one plain object that gets sent
// as-is on submit, so we draft those objects wholesale rather than
// reconstructing them field by field.
type AgentDraft = {
  name: string;
  description: string;
  systemPrompt: string;
  provider: string;
  model: string;
  temperature: number;
  maxTokens: number;
  n8nWebhook: string;
  useN8n: boolean;
  selectedKbIds: string[]; // Set isn't JSON-serializable — stored as an array
  rerankProvider: string;
  rerankModel: string;
  rerankCustom: boolean;
  guardrails: Guardrails;
  enabledTools: Record<string, boolean>;
  skillIds: string[];
  toolConfigs: Record<string, Record<string, string>>;
  workflowConfigs: Record<string, Record<string, string>>;
  activeWorkflows: Record<string, boolean>;
  mcpServerNames: string[];
  routeThroughGateway: boolean;
  biVisuals: boolean;
  /** Optional: drafts saved before clarifying questions have none (on). */
  clarifyingQuestions?: boolean;
  sqlTableNames: string[];
  /** Optional: drafts saved before R613 have none. */
  sqlConnectionNames?: string[];
  metricModelNames: string[];
  memoryConfig: MemoryConfigForm;
};

export function AgentForm({
  agent,
  userId,
  onSaved,
}: {
  agent: Agent | null;
  userId: string;
  onSaved: () => void;
}) {
  // Whether a restored draft has been applied, purely to drive the
  // "Restored a draft — Clear draft" banner. Starts false — matching what
  // SSR renders, since sessionStorage doesn't exist on the server — and is
  // flipped by the mount effect further down if a draft is actually found.
  // Deliberately not reset on every render: the banner should stay up even
  // after the user starts editing the restored values.
  const [draftRestored, setDraftRestored] = useState(false);
  const [name, setName] = useState(agent?.name || "");
  const [description, setDescription] = useState(agent?.description || "");
  const [systemPrompt, setSystemPrompt] = useState(agent?.system_prompt || "");
  const [provider, setProvider] = useState(agent?.llm_provider || "openrouter");
  const myModelRules = useMyModelRules();
  // Live model tags from a connected Ollama integration — replaces the
  // static suggestions whenever the user picks the ollama provider.
  const ollamaLive = useOllamaModels(provider === "ollama");
  // A new agent starts on the instance default model (Admin → Developer
  // runtime → AI services), filled in once it is known.
  const [model, setModel] = useState(agent?.llm_model || "");
  const instanceDefault = useInstanceDefaultModel();
  useEffect(() => {
    if (agent || model || !instanceDefault) return;
    setProvider(instanceDefault.provider);
    setModel(instanceDefault.model);
  }, [instanceDefault]); // eslint-disable-line react-hooks/exhaustive-deps
  const [temperature, setTemperature] = useState(agent?.temperature ?? 0.7);
  const [maxTokens, setMaxTokens] = useState(agent?.max_tokens || 4096);
  const [n8nWebhook, setN8nWebhook] = useState(agent?.n8n_webhook_url || "");
  const [useN8n, setUseN8n] = useState(!!agent?.n8n_webhook_url);
  // The agent's tools column as stored: an object, or {} for a row from before it was one.
  const existingTools: StoredTools =
    agent?.tools && typeof agent.tools === "object" && !Array.isArray(agent.tools)
      ? (agent.tools as StoredTools)
      : {};
  const initialExtraKbs: string[] = Array.isArray(existingTools.knowledgeBaseIds)
    ? (existingTools.knowledgeBaseIds as string[])
    : [];
  const initialKbSet = new Set<string>([
    ...(agent?.knowledge_base_id ? [agent.knowledge_base_id] : []),
    ...initialExtraKbs,
  ]);
  const [selectedKbIds, setSelectedKbIds] = useState<Set<string>>(initialKbSet);
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  // Optional retrieval re-ranker (tools.reranker): a cross-encoder that
  // reorders retrieved chunks before they reach the model.
  const initialReranker = existingTools.reranker ?? null;
  const [rerankProvider, setRerankProvider] = useState<string>(initialReranker?.provider ?? "none");
  const [rerankModel, setRerankModel] = useState<string>(initialReranker?.model ?? "");
  const [rerankCustom, setRerankCustom] = useState(false);
  const [loading, setLoading] = useState(false);

  // Guardrails + Tools state
  const [guardrails, setGuardrails] = useState<Guardrails>({
    ...defaultGuardrails,
    ...(existingTools.guardrails || {}),
  });
  const [enabledTools, setEnabledTools] = useState<Record<string, boolean>>(
    existingTools.builtInTools || {},
  );
  const [skillIds, setSkillIds] = useState<string[]>(
    Array.isArray(existingTools.skillIds)
      ? (existingTools.skillIds as unknown[]).filter((s): s is string => typeof s === "string")
      : [],
  );
  const [toolConfigs, setToolConfigs] = useState<Record<string, Record<string, string>>>(
    (existingTools.toolConfigs as Record<string, Record<string, string>> | undefined) || {},
  );
  const [workflowConfigs, setWorkflowConfigs] = useState<Record<string, Record<string, string>>>(
    existingTools.workflows || {},
  );
  const [activeWorkflows, setActiveWorkflows] = useState<Record<string, boolean>>(
    existingTools.activeWorkflows || {},
  );
  // Allow-list of MCP server names the mcp_call_tool may invoke. Empty = any
  // connected MCP server is fair game. Saved on the agent record under
  // `tools.mcpServerNames` and enforced server-side in registry.server.ts.
  const [mcpServerNames, setMcpServerNames] = useState<string[]>(
    Array.isArray(existingTools.mcpServerNames)
      ? existingTools.mcpServerNames.filter((s: unknown): s is string => typeof s === "string")
      : [],
  );
  const [availableMcpServers, setAvailableMcpServers] = useState<
    Array<{ id: string; name: string; type: string; status: string }>
  >([]);
  const [mcpServersLoaded, setMcpServersLoaded] = useState(false);
  const [routeThroughGateway, setRouteThroughGateway] = useState<boolean>(
    !!existingTools.routeThroughGateway,
  );
  // Visual BI answers: when on, answers include an auto-generated data widget
  // (saved under tools.biVisuals so embeds inherit it).
  //
  // Two independent implementations, which is why grepping for one misses the
  // other: in-app, playground.tsx calls generateChatWidget (src/lib/chatBi.ts)
  // against /api/bi and renders BiWidgetCard from message.metadata.widgets;
  // in embeds, /api/embed/chat calls generateEmbedWidget server-side and emits
  // an SSE `event: widget` that only src/lib/embedClient consumes.
  const [biVisuals, setBiVisuals] = useState<boolean>(!!existingTools.biVisuals);
  // Clarifying questions: in Agent Chat the agent may stop and ask one question
  // when a request could mean different things (src/lib/askUser.ts). Saved
  // under tools.clarifyingQuestions; on unless turned off, so agents saved
  // before the setting existed ask too.
  const [clarifyingQuestions, setClarifyingQuestions] = useState<boolean>(
    existingTools.clarifyingQuestions !== false,
  );
  const [gatewayConnected, setGatewayConnected] = useState<{
    connected: boolean;
    provider?: string;
    baseUrl?: string;
  }>({ connected: false });
  // Bedrock through this deployment's own AWS role, rather than keys of theirs.
  const [bedrockIsInstance, setBedrockIsInstance] = useState(false);
  const [connectedProviders, setConnectedProviders] = useState<Set<string>>(
    new Set(["openrouter"]),
  );
  const [providersLoaded, setProvidersLoaded] = useState(false);

  // Data tables — used by the sql_query tool's per-agent allow-list picker.
  // We show every table the user can read (own + public sample) and let
  // them whitelist a subset. Empty selection = the agent sees every table.
  const [availableDataTables, setAvailableDataTables] = useState<DataTable[]>([]);
  const [dataTablesLoaded, setDataTablesLoaded] = useState(false);
  const initialSqlTables: string[] = Array.isArray(
    (existingTools.toolConfigs?.sql_query as { table_names?: unknown } | undefined)?.table_names,
  )
    ? (existingTools.toolConfigs!.sql_query as { table_names: unknown[] }).table_names.filter(
        (s): s is string => typeof s === "string" && s.trim().length > 0,
      )
    : [];
  const [sqlTableNames, setSqlTableNames] = useState<string[]>(initialSqlTables);
  // Warehouse connections, the lakehouse among them: the same SQL query
  // toggle reaches them through warehouse_query, so the same pick bounds them
  // (R613, src/lib/sqlToolScope.ts). Name and provider only, never credentials.
  const [availableConnections, setAvailableConnections] = useState<WarehouseConn[]>([]);
  const initialSqlConns: string[] = Array.isArray(
    (existingTools.toolConfigs?.sql_query as { connection_names?: unknown } | undefined)
      ?.connection_names,
  )
    ? (
        existingTools.toolConfigs!.sql_query as { connection_names: unknown[] }
      ).connection_names.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : [];
  const [sqlConnectionNames, setSqlConnectionNames] = useState<string[]>(initialSqlConns);

  // Semantic models — the metric_query tool's per-agent allow-list. Unlike the
  // SQL list this is DENY BY DEFAULT: an empty selection means the tool is not
  // given to the agent at all, so the catalog never reaches the prompt.
  const [availableSemanticModels, setAvailableSemanticModels] = useState<
    { id: string; name: string; label: string | null; user_id: string }[]
  >([]);
  const [semanticModelsLoaded, setSemanticModelsLoaded] = useState(false);
  const initialMetricModels: string[] = Array.isArray(
    (existingTools.toolConfigs?.metric_query as { model_names?: unknown } | undefined)?.model_names,
  )
    ? (existingTools.toolConfigs!.metric_query as { model_names: unknown[] }).model_names.filter(
        (s): s is string => typeof s === "string" && s.trim().length > 0,
      )
    : [];
  const [metricModelNames, setMetricModelNames] = useState<string[]>(initialMetricModels);

  // Ontologies — the ontology_query tool's allow-list, deny by default like
  // the semantic models above. RLS returns the user's own ontologies and the
  // ones shared with them: the set the tool could ever reach.
  const [availableOntologies, setAvailableOntologies] = useState<
    { id: string; name: string; user_id: string; published_version: number | null }[]
  >([]);
  const [ontologiesLoaded, setOntologiesLoaded] = useState(false);
  const initialOntologies: string[] = Array.isArray(
    (existingTools.toolConfigs?.ontology_query as { ontology_names?: unknown } | undefined)
      ?.ontology_names,
  )
    ? (
        existingTools.toolConfigs!.ontology_query as { ontology_names: unknown[] }
      ).ontology_names.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : [];
  const [ontologyNames, setOntologyNames] = useState<string[]>(initialOntologies);

  // ML models the agent may predict with. The same RLS set the tool reaches
  // (own + IAM-shared), so the picker cannot offer a model that would then be
  // refused at run time.
  const [availableMlModels, setAvailableMlModels] = useState<
    {
      id: string;
      name: string;
      task: string;
      user_id: string;
      production_version_id: string | null;
    }[]
  >([]);
  const [mlModelsLoaded, setMlModelsLoaded] = useState(false);
  // ABSENT means every model (what every agent saved before this list did);
  // PRESENT means exactly these, and [] means none. Two representations on
  // purpose — "never configured" is the compatibility case and must not
  // collapse into "configured to nothing". `mlConfigured` remembers which.
  const initialMlModels: string[] | null = Array.isArray(
    (existingTools.toolConfigs?.ml_predict as { model_names?: unknown } | undefined)?.model_names,
  )
    ? (existingTools.toolConfigs!.ml_predict as { model_names: unknown[] }).model_names.filter(
        (s): s is string => typeof s === "string" && s.trim().length > 0,
      )
    : null;
  const [mlModelNames, setMlModelNames] = useState<string[]>(initialMlModels ?? []);
  const [mlConfigured, setMlConfigured] = useState<boolean>(initialMlModels !== null);

  // Memory configuration. Loaded from agent_memory_config in the effect below
  // when editing an existing agent; defaults are used for new agents.
  const [memoryConfig, setMemoryConfig] = useState<MemoryConfigForm>(DEFAULT_MEMORY_CONFIG_FORM);
  const [memoryItems, setMemoryItems] = useState<MemoryItemRow[]>([]);
  const [memoryItemsLoading, setMemoryItemsLoading] = useState(false);

  function updateMemory<K extends keyof MemoryConfigForm>(key: K, value: MemoryConfigForm[K]) {
    setMemoryConfig((prev) => ({ ...prev, [key]: value }));
  }

  async function refreshMemoryItems() {
    if (!agent?.id) return;
    setMemoryItemsLoading(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;
      const res = await listAgentMemoryItems({ data: { access_token: token, agent_id: agent.id } });
      if (res.ok) setMemoryItems(res.items);
      else toast.error(userErrorMessage(res.error, "Could not read this agent's memory."));
    } catch (e) {
      console.error("Could not read this agent's memory", e);
      toast.error(`Could not read this agent's memory. ${userErrorMessage(e, TRY_AGAIN)}`);
    } finally {
      setMemoryItemsLoading(false);
    }
  }

  async function deleteMemoryItem(id: string) {
    const { error } = await supabase.from("agent_memory_items").delete().eq("id", id);
    if (error) {
      console.warn("A memory item was not deleted", error);
      toast.error(`It was not deleted. ${userErrorMessage(error, TRY_AGAIN)}`);
      return;
    }
    setMemoryItems((prev) => prev.filter((m) => m.id !== id));
  }

  async function clearAllMemoryItems() {
    if (!agent?.id) return;
    if (
      !(await confirmAsk({
        title: "Delete all remembered items for this agent? This cannot be undone.",
      }))
    )
      return;
    const { error } = await supabase.from("agent_memory_items").delete().eq("agent_id", agent.id);
    if (error) {
      console.warn("The memory was not cleared", error);
      toast.error(`The memory was not cleared. ${userErrorMessage(error, TRY_AGAIN)}`);
      return;
    }
    setMemoryItems([]);
    toast.success("Memory cleared");
  }

  useEffect(() => {
    supabase
      .from("knowledge_bases")
      .select("id, name")
      .then(({ data }) => {
        if (data) setKnowledgeBases(data);
      });
    // Discover which providers the user has actually connected, plus
    // whether an LLM Gateway is configured + active.
    (async () => {
      const [{ data: creds }, { data: integ }, instance] = await Promise.all([
        supabase.from("provider_credentials").select("provider, is_active"),
        supabase.from("integrations").select("provider, type, is_active, config"),
        loadInstanceStatus(),
      ]);
      // The same list the app warms model lists for (src/lib/connectedProviders.ts).
      const connected = connectedLlmProviders(creds, integ, instance);
      setBedrockIsInstance(
        !!instance?.bedrock &&
          !creds?.some((r) => r.provider === "bedrock" && r.is_active !== false),
      );
      const gw = integ?.find((r) => r.type === "llm_gateway" && r.is_active);
      if (gw?.config) {
        const config = gw.config as { provider?: string; base_url?: string };
        setGatewayConnected({
          connected: true,
          provider: config.provider,
          baseUrl: config.base_url,
        });
      }
      setConnectedProviders(connected);
      setProvidersLoaded(true);
    })();

    // Load the user's connected MCP servers so the allow-list shows real
    // options to pick from instead of forcing them to remember server names.
    supabase
      .from("mcp_servers")
      .select("id, name, type, status")
      .eq("status", "connected")
      .order("name", { ascending: true })
      .then(({ data }) => {
        if (data) {
          setAvailableMcpServers(data);
          // Only live servers are selectable. Prune anything removed or no
          // longer connected so stale names never render in the picker.
          const validNames = new Set(data.map((s) => s.name));
          setMcpServerNames((prev) => prev.filter((n) => validNames.has(n)));
        }
        setMcpServersLoaded(true);
      });

    // Load data tables (own + public sample) for the SQL allow-list picker.
    supabase
      .from("user_data_tables")
      .select("id, name, is_sample, columns")
      .order("name", { ascending: true })
      .then(({ data }) => {
        if (data) setAvailableDataTables(data as DataTable[]);
        setDataTablesLoaded(true);
      });

    // And the warehouse connections the same tool can reach (R613). RLS
    // returns the user's own, the set the tool offers on their runs.
    supabase
      .from("data_warehouse_connections")
      .select("id, name, provider")
      .eq("is_active", true)
      .order("name", { ascending: true })
      .then(({ data }) => {
        if (data) setAvailableConnections(data as WarehouseConn[]);
      });

    // Load semantic models for the metric_query allow-list. RLS returns the
    // user's own models plus any IAM-shared with them — the same set the tool
    // could ever reach, so the picker cannot offer something that would then
    // be refused at run time.
    supabase
      .from("semantic_models")
      .select("id, name, label, user_id")
      .order("name", { ascending: true })
      .then(({ data }) => {
        // Stored as fetched; whether a model is "shared" is derived at render
        // from the current userId rather than frozen here.
        if (data) {
          setAvailableSemanticModels(
            data as { id: string; name: string; label: string | null; user_id: string }[],
          );
        }
        setSemanticModelsLoaded(true);
      });

    supabase
      .from("ontologies")
      .select("id, name, user_id, published_version")
      .order("name", { ascending: true })
      .then(({ data }) => {
        // A missing table (migration not yet applied) reads as none.
        if (data) {
          setAvailableOntologies(
            data as {
              id: string;
              name: string;
              user_id: string;
              published_version: number | null;
            }[],
          );
        }
        setOntologiesLoaded(true);
      });

    // Load ML models for the ml_predict allow-list. RLS returns own + shared,
    // which is exactly listModelsForUser's set on the server.
    supabase
      .from("ml_models")
      .select("id, name, task, user_id, production_version_id")
      .order("name", { ascending: true })
      .then(({ data }) => {
        if (data) {
          setAvailableMlModels(
            data as {
              id: string;
              name: string;
              task: string;
              user_id: string;
              production_version_id: string | null;
            }[],
          );
        }
        setMlModelsLoaded(true);
      });

    // Load memory config + items for an existing agent.
    if (agent?.id) {
      (async () => {
        const { data } = await supabase
          .from("agent_memory_config")
          .select("*")
          .eq("agent_id", agent.id)
          .maybeSingle();
        if (data) {
          setMemoryConfig({
            stm_enabled: data.stm_enabled,
            stm_window_messages: data.stm_window_messages,
            stm_summarize: data.stm_summarize,
            ltm_enabled: data.ltm_enabled,
            ltm_auto_extract: data.ltm_auto_extract,
            ltm_max_items: data.ltm_max_items,
            ltm_recall_top_k: data.ltm_recall_top_k,
            chat_retention_days: data.chat_retention_days ?? 7,
          });
        }
        await refreshMemoryItems();
      })();
    }
    // once per mount: the
    // parent keys this form by agent id (R323), so a different agent is a new form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateGuardrail<K extends keyof Guardrails>(key: K, value: Guardrails[K]) {
    setGuardrails((prev) => ({ ...prev, [key]: value }));
  }
  /**
   * Tick or untick one kind of personal data, on the list as it stands. FOUND BY
   * THE TEST TEAM (2026-12-22): e-mail and phone reached the model though both
   * had been ticked. Each tick was added to the list as last drawn, so of
   * several made before the next draw only the last one was kept.
   */
  function togglePiiEntity(entity: PiiEntity, on: boolean) {
    setGuardrails((prev) => {
      const others = prev.piiEntities.filter((x) => x !== entity);
      return { ...prev, piiEntities: on ? [...others, entity] : others };
    });
  }
  function toggleTool(id: string, value: boolean) {
    setEnabledTools((prev) => ({ ...prev, [id]: value }));
  }
  function updateToolConfig(toolId: string, key: string, value: string) {
    setToolConfigs((prev) => ({ ...prev, [toolId]: { ...(prev[toolId] || {}), [key]: value } }));
  }
  function updateWorkflowConfig(wfId: string, key: string, value: string) {
    setWorkflowConfigs((prev) => ({ ...prev, [wfId]: { ...(prev[wfId] || {}), [key]: value } }));
  }

  // Auto-restore: apply a saved draft, if there is one, once on mount.
  //
  // This has to run in an effect rather than in the useState initializers
  // above (which would read sessionStorage synchronously during render).
  // This app is server-rendered, and the server has no `window` — a
  // synchronous read would make the very first client render (during
  // hydration) disagree with what the server sent down, which React treats
  // as a hydration error. Doing it here instead means the first render
  // always matches SSR (blank/default, exactly like a brand-new agent), and
  // the draft is layered on immediately after, client-only.
  //
  // Empty dependency array: this must only ever run once. Every field it
  // touches is also in the autosave effect's dependency array below, so
  // re-running this on every render would fight that effect and pin the
  // form to the original draft forever, undoing anything the user typed.
  useEffect(() => {
    if (agent) return; // editing never drafts — see AGENT_DRAFT_KEY's comment
    const draft = loadDraft<AgentDraft>(AGENT_DRAFT_KEY);
    if (!draft) return;

    setName(draft.name);
    setDescription(draft.description);
    setSystemPrompt(draft.systemPrompt);
    setProvider(draft.provider);
    setModel(draft.model);
    setTemperature(draft.temperature);
    setMaxTokens(draft.maxTokens);
    setN8nWebhook(draft.n8nWebhook);
    setUseN8n(draft.useN8n);
    setSelectedKbIds(new Set(draft.selectedKbIds));
    setRerankProvider(draft.rerankProvider);
    setRerankModel(draft.rerankModel);
    setRerankCustom(draft.rerankCustom);
    setGuardrails(draft.guardrails);
    setEnabledTools(draft.enabledTools);
    setSkillIds(draft.skillIds);
    setToolConfigs(draft.toolConfigs);
    setWorkflowConfigs(draft.workflowConfigs);
    setActiveWorkflows(draft.activeWorkflows);
    setMcpServerNames(draft.mcpServerNames);
    setRouteThroughGateway(draft.routeThroughGateway);
    setBiVisuals(draft.biVisuals);
    setClarifyingQuestions(draft.clarifyingQuestions !== false);
    setSqlTableNames(draft.sqlTableNames);
    setSqlConnectionNames(draft.sqlConnectionNames ?? []);
    setMetricModelNames(draft.metricModelNames);
    setMemoryConfig(draft.memoryConfig);
    setDraftRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-save: on every change to any draftable field, re-serialize the
  // whole draft object and write it to sessionStorage. This is "real-time"
  // persistence (option 1 from the requirements) rather than only-on-blur —
  // simpler to reason about, and the payload here is a small JSON object, so
  // there's no meaningful cost to writing it on every keystroke.
  //
  // `skipFirstSave` exists because this effect's dependency array includes
  // every field, so it always fires once on mount too — before the restore
  // effect above has had a chance to apply a saved draft. Without the
  // guard, a reopened "Create Agent" form would immediately overwrite its
  // own just-loaded draft with the blank values it briefly rendered first.
  const skipFirstSave = useRef(true);
  useEffect(() => {
    if (agent) return; // editing never drafts — see AGENT_DRAFT_KEY's comment
    if (skipFirstSave.current) {
      skipFirstSave.current = false;
      return;
    }
    const nextDraft: AgentDraft = {
      name,
      description,
      systemPrompt,
      provider,
      model,
      temperature,
      maxTokens,
      n8nWebhook,
      useN8n,
      selectedKbIds: Array.from(selectedKbIds),
      rerankProvider,
      rerankModel,
      rerankCustom,
      guardrails,
      enabledTools,
      skillIds,
      toolConfigs,
      workflowConfigs,
      activeWorkflows,
      mcpServerNames,
      routeThroughGateway,
      biVisuals,
      clarifyingQuestions,
      sqlTableNames,
      sqlConnectionNames,
      metricModelNames,
      memoryConfig,
    };
    saveDraft(AGENT_DRAFT_KEY, nextDraft);
  }, [
    agent,
    name,
    description,
    systemPrompt,
    provider,
    model,
    temperature,
    maxTokens,
    n8nWebhook,
    useN8n,
    selectedKbIds,
    rerankProvider,
    rerankModel,
    rerankCustom,
    guardrails,
    enabledTools,
    skillIds,
    toolConfigs,
    workflowConfigs,
    activeWorkflows,
    mcpServerNames,
    routeThroughGateway,
    biVisuals,
    clarifyingQuestions,
    sqlTableNames,
    sqlConnectionNames,
    metricModelNames,
    memoryConfig,
  ]);

  // "Clear Draft": wipes sessionStorage and resets every field back to the
  // same blank/default values a brand-new "Create Agent" form would start
  // with (i.e. what each useState above initializes to when both `draft`
  // and `agent` are null). Only ever rendered for a restored create-draft,
  // so there's no `agent` to fall back to here.
  function clearDraftAndReset() {
    clearDraft(AGENT_DRAFT_KEY);
    setDraftRestored(false);
    setName("");
    setDescription("");
    setSystemPrompt("");
    setProvider(instanceDefault?.provider ?? "openrouter");
    setModel(instanceDefault?.model ?? "");
    setTemperature(0.7);
    setMaxTokens(4096);
    setN8nWebhook("");
    setUseN8n(false);
    setSelectedKbIds(new Set());
    setRerankProvider("none");
    setRerankModel("");
    setRerankCustom(false);
    setGuardrails(defaultGuardrails);
    setEnabledTools({});
    setSkillIds([]);
    setToolConfigs({});
    setWorkflowConfigs({});
    setActiveWorkflows({});
    setMcpServerNames([]);
    setRouteThroughGateway(false);
    setBiVisuals(false);
    setClarifyingQuestions(true);
    setSqlTableNames([]);
    setSqlConnectionNames([]);
    setMetricModelNames([]);
    setMemoryConfig(DEFAULT_MEMORY_CONFIG_FORM);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // The Name input's `required` stops an empty box, not one of only spaces,
    // and its maxLength does not cover a restored draft. This one handler both
    // creates and updates, so the name is checked here for both.
    const nameError = nameProblem(name, "agent");
    if (nameError) {
      toast.error(nameError);
      return;
    }
    // Same reason as the name: maxLength does not see a restored draft or a
    // Prompt Library pick. A description or prompt saved before these limits
    // is let through while it is unedited — the sample agents' descriptions
    // carry a [skill-sample:…] tag that puts them over 120.
    const edited = (value: string, saved: string | null | undefined) => value !== (saved || "");
    const lengthError =
      (edited(description, agent?.description)
        ? lengthProblem(description, DESCRIPTION_MAX_LENGTH, "description")
        : null) ??
      (edited(systemPrompt, agent?.system_prompt)
        ? lengthProblem(systemPrompt, PROMPT_MAX_LENGTH, "system prompt")
        : null) ??
      lengthProblem(
        guardrails.customFilterPrompt,
        PROMPT_MAX_LENGTH,
        "custom output filter prompt",
      ) ??
      lengthProblem(guardrails.blockedPatterns, LIST_MAX_LENGTH, "blocked input patterns") ??
      lengthProblem(guardrails.allowedTopics, LIST_MAX_LENGTH, "allowed topics") ??
      lengthProblem(guardrails.topicRestrictions, LIST_MAX_LENGTH, "restricted topics") ??
      lengthProblem(rerankModel, SHORT_TEXT_MAX_LENGTH, "reranker model name") ??
      lengthProblem(n8nWebhook, URL_MAX_LENGTH, "n8n webhook URL") ??
      Object.values(toolConfigs)
        .map((cfg) => lengthProblem(cfg?.api_key, URL_MAX_LENGTH, "tool API key / endpoint"))
        .find(Boolean) ??
      Object.values(workflowConfigs)
        .flatMap((cfg) => Object.values(cfg ?? {}))
        .map((v) => lengthProblem(v, URL_MAX_LENGTH, "workflow setting"))
        .find(Boolean) ??
      null;
    if (lengthError) {
      toast.error(lengthError);
      return;
    }
    // A pattern the engine cannot use is skipped there without a word, so an
    // agent would look protected and block nothing. Refused here instead.
    const badPattern = blockedPatternProblems(guardrails.blockedPatterns)[0];
    if (badPattern) {
      toast.error(patternProblemText(badPattern));
      return;
    }
    setLoading(true);

    const kbIds = Array.from(selectedKbIds);
    const primaryKbId = kbIds[0] || null;

    const toolsPayload: StoredTools & Record<string, unknown> = {
      guardrails,
      builtInTools: enabledTools,
      // Every allow-list key is REMOVED first and written back only when it
      // should exist. Each list used to spread `rest` — the whole config
      // minus its own key — over the others, so a later spread re-added what
      // an earlier one had dropped: clearing the SQL table restriction saved
      // the old list straight back, and "Allow every model again" saved the
      // old model list. Both seen live before this shape replaced it.
      toolConfigs: (() => {
        const {
          sql_query: sqlCfg,
          metric_query: metricCfg,
          ontology_query: ontologyCfg,
          ml_predict: mlCfg,
          ...others
        } = toolConfigs as Record<string, Record<string, unknown>>;
        const out: Record<string, Record<string, unknown>> = { ...others };
        // SQL allow-list — only persist when something was picked. Tables and
        // connections are one pick (R613): both empty means every table and
        // connection, so the key stays absent; otherwise both lists are saved,
        // an empty one meaning none of that kind.
        if (sqlTableNames.length > 0 || sqlConnectionNames.length > 0) {
          out.sql_query = {
            ...(sqlCfg || {}),
            table_names: sqlTableNames,
            connection_names: sqlConnectionNames,
          };
        }
        // Semantic-model allow-list. Persist only models still offered by the
        // picker, so a model the user lost access to cannot linger in the
        // config and quietly come back if it is ever re-shared. Empty means
        // deny-all, which is also the absent case — the key stays absent
        // rather than holding [] so there is exactly one representation.
        const metricKept = metricModelNames.filter(
          (n) => !semanticModelsLoaded || availableSemanticModels.some((m) => m.name === n),
        );
        if (metricKept.length > 0) {
          out.metric_query = { ...(metricCfg || {}), model_names: metricKept };
        }
        // Ontology allow-list: deny-by-default, persisted only when non-empty
        // and only for ontologies the picker still offers.
        const ontologyKept = ontologyNames.filter(
          (n) => !ontologiesLoaded || availableOntologies.some((o) => o.name === n),
        );
        if (ontologyKept.length > 0) {
          out.ontology_query = { ...(ontologyCfg || {}), ontology_names: ontologyKept };
        }
        // ML allow-list. Written only once the picker has been touched or a
        // list already existed — an agent that never configured one keeps the
        // ABSENT key, which the server reads as "every model". Pruned to the
        // models still offered, and persisted even when that leaves [] because
        // for this list an empty array is a decision, not an absence.
        if (mlConfigured) {
          out.ml_predict = {
            ...(mlCfg || {}),
            model_names: mlModelNames.filter(
              (n) => !mlModelsLoaded || availableMlModels.some((m) => m.name === n),
            ),
          };
        }
        return out;
      })(),
      workflows: workflowConfigs,
      activeWorkflows,
      // Persist only MCP servers still present in the live picker.
      mcpServerNames: mcpServerNames
        .map((s) => s.trim())
        .filter((s) => s && availableMcpServers.some((srv) => srv.name === s)),
      knowledgeBaseIds: kbIds,
      ...(rerankProvider !== "none" && rerankModel.trim()
        ? { reranker: { provider: rerankProvider, model: rerankModel.trim() } }
        : {}),
      skillIds,
      routeThroughGateway,
      biVisuals,
      clarifyingQuestions,
      webhooks: useN8n && n8nWebhook ? [{ type: "n8n_webhook", url: n8nWebhook }] : [],
    };

    const payload = {
      user_id: userId,
      name,
      description: description || null,
      system_prompt: systemPrompt || null,
      llm_provider: provider,
      llm_model: model,
      temperature,
      max_tokens: maxTokens,
      n8n_webhook_url: useN8n ? n8nWebhook : null,
      knowledge_base_id: primaryKbId,
      tools: toolsPayload as Json,
    };

    try {
      let savedAgentId = agent?.id;
      if (agent) {
        const { error } = await supabase.from("agents").update(payload).eq("id", agent.id);
        if (error) throw error;
      } else {
        const { data: created, error } = await supabase
          .from("agents")
          .insert(payload)
          .select("id")
          .single();
        if (error) throw error;
        savedAgentId = created?.id;
      }
      // Persist memory config (separate table). Best-effort — failure is
      // logged but does not block the agent save.
      if (savedAgentId) {
        const { error: memErr } = await supabase
          .from("agent_memory_config")
          .upsert(
            { agent_id: savedAgentId, user_id: userId, ...memoryConfig },
            { onConflict: "agent_id" },
          );
        if (memErr) console.warn("[memory_config] save failed:", memErr.message);
      }
      // Version snapshot. Best-effort and de-duplicated (a save that changed
      // nothing does not create a version), so history stays meaningful.
      if (savedAgentId) {
        void snapshotAgentVersion({
          agentId: savedAgentId,
          userId,
          config: toSnapshot(payload),
          label: agent ? "Saved" : "Created",
          kind: "auto",
        });
      }
      // The agent is safely in the database now — the sessionStorage safety
      // net is no longer needed. Only a create ever wrote one (see the
      // `if (agent) return` guard on the autosave effect above).
      if (!agent) clearDraft(AGENT_DRAFT_KEY);
      toast.success(agent ? "Agent updated" : "Agent created");
      onSaved();
    } catch (err) {
      // The database's own text was the toast. It goes to the console; the
      // toast says what happened in words, and keeps the app's own refusals.
      console.error("The agent was not saved", err);
      toast.error(`The agent was not saved. ${userErrorMessage(err, TRY_AGAIN)}`);
    } finally {
      setLoading(false);
    }
  }

  // IAM model governance: hide providers/models the administrator hasn't
  // allowed for this user (the server enforces the same rules on /api/chat).
  const iamAllowedProviders = allowedProviders(myModelRules);
  // Live catalogue first, bundled list only as a fallback. Provider catalogues
  // move — OpenRouter's free tier especially — so the baked-in suggestions are
  // stale the moment they ship. `liveModels.models` is null until the first
  // fetch lands, which is when we keep showing the bundled list rather than
  // flashing an empty row.
  const liveModels = useProviderModels(provider);
  const baseModelSuggestions: { id: string; free?: boolean }[] =
    provider === "ollama" && ollamaLive.models.length > 0
      ? ollamaLive.models.map((id) => ({ id }))
      : liveModels.models && liveModels.models.length > 0
        ? // Free ones lead (the server sorts them first); cap the row so a
          // 300-model catalogue doesn't become a wall of badges.
          liveModels.models.slice(0, 24).map((m) => ({ id: m.id, free: m.free }))
        : (MODEL_SUGGESTIONS[provider] || []).map((id) => ({ id }));
  const suggestedModels = baseModelSuggestions.filter((m) =>
    isModelAllowedByRules(myModelRules, provider, m.id),
  );
  // The dropdown gets the WHOLE allowed catalogue, not the capped badge row.
  // The saved model is unioned in so an id the provider no longer lists (or
  // has not loaded yet) still shows as the current selection instead of the
  // field reading empty.
  const modelOptions = useMemo<{ id: string; free?: boolean }[]>(() => {
    const live =
      provider === "ollama" && ollamaLive.models.length > 0
        ? ollamaLive.models.map((id) => ({ id }) as { id: string; free?: boolean })
        : (liveModels.models ?? []).map((m) => ({ id: m.id, free: m.free }));
    const source =
      live.length > 0 ? live : (MODEL_SUGGESTIONS[provider] || []).map((id) => ({ id }));
    const allowed = source.filter((m) => isModelAllowedByRules(myModelRules, provider, m.id));
    if (model && !allowed.some((m) => m.id === model)) return [{ id: model }, ...allowed];
    return allowed;
  }, [provider, ollamaLive.models, liveModels.models, myModelRules, model]);
  const availableProviders = PROVIDERS.filter(
    (p) => connectedProviders.has(p.value) || p.value === provider,
  ).filter((p) => !iamAllowedProviders || iamAllowedProviders.has(p.value) || p.value === provider);
  // What the switched-on tools are missing, said beside each switch.
  const missingFor = useToolReadiness({
    toggles: enabledTools,
    knowledgeBaseIds: Array.from(selectedKbIds),
    sqlTables: sqlTableNames,
    sqlConnections: sqlConnectionNames,
    metricModels: metricModelNames,
    ontologies: ontologyNames,
    mlModels: mlConfigured ? mlModelNames : undefined,
    webSearchProvider: toolConfigs.web_search?.provider,
  });

  const onlyDefaultProvider = providersLoaded && connectedProviders.size === 1;
  const currentProviderConnected = connectedProviders.has(provider);

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {draftRestored && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          <span>Restored an unsaved draft from earlier — pick up where you left off.</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 gap-1 px-2 text-xs text-amber-700 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-100 cursor-pointer"
            onClick={clearDraftAndReset}
          >
            <Trash2 className="h-3 w-3" /> Clear draft
          </Button>
        </div>
      )}
      {/* The docs say it, the form should too: nothing here blocks saving
          except a name and a model. Everything else ships with defaults. */}
      <p className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
        Only <span className="font-medium text-foreground">Name</span> and{" "}
        <span className="font-medium text-foreground">Model</span> are required — every other field
        has a working default you can refine later.
      </p>
      <Tabs defaultValue="general">
        <TabsList className="w-full flex-wrap h-auto">
          <TabsTrigger value="general" className="flex-1">
            General
          </TabsTrigger>
          <TabsTrigger value="model" className="flex-1">
            Model
          </TabsTrigger>
          <TabsTrigger value="knowledge" className="flex-1">
            <BookOpen className="h-3 w-3 mr-1" /> Knowledge
          </TabsTrigger>
          <TabsTrigger value="memory" className="flex-1">
            <Brain className="h-3 w-3 mr-1" /> Memory
          </TabsTrigger>
          <TabsTrigger value="guardrails" className="flex-1">
            <Shield className="h-3 w-3 mr-1" /> Guardrails
          </TabsTrigger>
          <TabsTrigger value="tools" className="flex-1">
            Tools
          </TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="space-y-4 mt-4">
          <div className="space-y-2">
            <Label>Name *</Label>
            <Input
              aria-label="Name *"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={NAME_MAX_LENGTH}
              placeholder="My Agent"
            />
          </div>
          <div className="space-y-2">
            <Label>Description</Label>
            <Input
              aria-label="Description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={DESCRIPTION_MAX_LENGTH}
              placeholder="A helpful assistant for..."
            />
            <CharCount value={description} max={DESCRIPTION_MAX_LENGTH} />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label>System prompt</Label>
              <PromptLibraryPicker
                onPick={(p) => {
                  setSystemPrompt(p.content);
                  const tooLong = lengthProblem(p.content, PROMPT_MAX_LENGTH, "system prompt");
                  if (tooLong)
                    toast.warning(`Loaded "${p.title}", but it is too long. ${tooLong}.`);
                  else toast.success(`Loaded "${p.title}" from Prompt Library`);
                }}
              />
            </div>
            <Textarea
              aria-label="System prompt"
              rows={5}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              maxLength={PROMPT_MAX_LENGTH}
              placeholder="You are a helpful assistant that..."
            />
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Define the agent's personality, capabilities, and constraints — or pick a
                battle-tested prompt from the Library above.
              </p>
              <CharCount value={systemPrompt} max={PROMPT_MAX_LENGTH} className="shrink-0" />
            </div>
            <div className="mt-6 border-t border-border/60 pt-4">
              <SkillPicker value={skillIds} onChange={setSkillIds} />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="model" className="space-y-4 mt-4">
          <div className="space-y-2">
            <Label>LLM provider</Label>
            <Select
              value={provider}
              onValueChange={(v) => {
                setProvider(v);
                const first =
                  (v === "ollama" && ollamaLive.models[0]) || MODEL_SUGGESTIONS[v]?.[0] || "";
                setModel(first);
                // No model known by heart for this one: the first it lists.
                if (!first && v !== "ollama") {
                  void loadProviderModels(v).then((list) => {
                    const id = list.find((m) => isModelAllowedByRules(myModelRules, v, m.id))?.id;
                    if (id) setModel((now) => now || id);
                  });
                }
              }}
            >
              <SelectTrigger aria-label="LLM provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {availableProviders.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                    {!connectedProviders.has(p.value) ? " (not connected)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {onlyDefaultProvider && (
              <p className="text-xs text-muted-foreground">
                Using the server's default OpenRouter key.{" "}
                <a
                  href="/integrations"
                  className="underline text-primary"
                  target="_blank"
                  rel="noreferrer"
                >
                  Connect your own provider
                </a>{" "}
                to use your own account/billing.
              </p>
            )}
          </div>
          {EXTERNAL_PROVIDERS.has(provider) && !currentProviderConnected && (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs space-y-1">
              <p className="font-medium text-destructive flex items-center gap-1">
                <Shield className="h-3 w-3" /> Provider not connected
              </p>
              <p className="text-muted-foreground">
                Add credentials in{" "}
                <a
                  href="/integrations"
                  className="underline text-primary"
                  target="_blank"
                  rel="noreferrer"
                >
                  Integrations
                </a>{" "}
                before this agent can run.
              </p>
            </div>
          )}
          {EXTERNAL_PROVIDERS.has(provider) && currentProviderConnected && (
            <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-xs space-y-1">
              <p className="font-medium text-primary flex items-center gap-1">
                <Shield className="h-3 w-3" />{" "}
                {provider === "bedrock" && bedrockIsInstance
                  ? "Connected by this deployment"
                  : "Using your own credentials"}
              </p>
              <p className="text-muted-foreground">
                {provider === "bedrock" && bedrockIsInstance
                  ? "Calls use the app's own AWS role and are billed to the AWS account it runs in. The models listed are the ones its region offers."
                  : "Calls go to your account. Credentials are encrypted at rest and never exposed in exports."}
              </p>
            </div>
          )}

          {/* Per-agent LLM Gateway opt-in. The toggle stores
              tools.routeThroughGateway = true on the agent record; chat.ts
              reads that flag at request time and overrides base_url + api_key. */}
          <div
            className={`rounded-md border p-3 text-xs space-y-2 ${gatewayConnected.connected ? "border-border/60 bg-muted/30" : "border-dashed border-border/60 bg-muted/10"}`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Label className="text-xs font-medium flex items-center gap-1">
                  <Workflow className="h-3 w-3 text-primary" /> Route through LLM gateway
                </Label>
                <p className="text-muted-foreground mt-0.5">
                  {gatewayConnected.connected
                    ? `When on, this agent's calls go through your ${gatewayConnected.provider || "configured"} gateway instead of the upstream API.`
                    : "Configure a gateway in Integrations → LLM gateway first."}
                </p>
                {gatewayConnected.connected && gatewayConnected.baseUrl && (
                  <p className="text-muted-foreground mt-0.5 font-mono truncate">
                    → {gatewayConnected.baseUrl}
                  </p>
                )}
              </div>
              <Switch
                aria-label="Route through LLM gateway"
                checked={routeThroughGateway && gatewayConnected.connected}
                disabled={!gatewayConnected.connected}
                onCheckedChange={setRouteThroughGateway}
              />
            </div>
            {!gatewayConnected.connected && (
              <a
                href="/integrations"
                target="_blank"
                rel="noreferrer"
                className="underline text-primary text-xs"
              >
                Open Integrations →
              </a>
            )}
          </div>

          {/* Visual BI answers — saved under tools.biVisuals so the chat
              playground answers data questions with a chart in the agent's place,
              and embeds add a chart beside the agent's answer.
              The two surfaces use different code paths; see the note by the
              biVisuals state above before assuming one of them is dead. */}
          <div className="rounded-md border border-border/60 bg-muted/30 p-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Label className="text-xs font-medium flex items-center gap-1">
                  <BarChart3 className="h-3 w-3 text-primary" /> Visual BI answers
                </Label>
                <p className="text-muted-foreground mt-0.5">
                  When on, a data question in Agent Chat is answered with a chart from your
                  datasets, in the agent&apos;s place; in embeds of this agent the chart comes
                  beside its answer. Either way within this agent&apos;s guardrails and Allowed
                  tables. Charts use your model and count towards your budget.
                </p>
              </div>
              <Switch
                aria-label="Visual BI answers"
                checked={biVisuals}
                onCheckedChange={setBiVisuals}
              />
            </div>
          </div>

          {/* Clarifying questions — saved under tools.clarifyingQuestions and
              read by /api/chat; only Agent Chat offers the question. */}
          <div className="rounded-md border border-border/60 bg-muted/30 p-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Label className="text-xs font-medium flex items-center gap-1">
                  <HelpCircle className="h-3 w-3 text-primary" /> Clarifying questions
                </Label>
                <p className="text-muted-foreground mt-0.5">
                  When on, in Agent Chat this agent may stop and ask you one question when a request
                  could mean different things, with suggested answers and the assumption it would
                  otherwise make. Never two in a row. Off, it answers as it always has. Scheduled
                  runs, swarm steps, the API and channels never ask.
                </p>
              </div>
              <Switch
                aria-label="Clarifying questions"
                checked={clarifyingQuestions}
                onCheckedChange={setClarifyingQuestions}
              />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Model</Label>
              <ModelRegistryPicker
                defaultModality="text"
                onPick={(id) => setModel(id)}
                trigger={
                  <Button type="button" variant="ghost" size="sm" className="h-7 text-xs">
                    <Boxes className="h-3 w-3 mr-1" /> Browse registry
                  </Button>
                }
              />
            </div>
            {/* Searchable, over the provider's live catalogue — the same
                component swarm nodes use, so the two editors behave the same.
                It replaces a plain Select that listed 400+ options with no way
                to filter them, plus a separate "Custom model name…" mode and
                free-text box; the combobox offers an unlisted id inline
                instead, so the extra state is gone. */}
            <ModelCombobox
              value={model}
              onChange={setModel}
              provider={provider}
              fallbackModels={suggestedModels.map((m) => m.id)}
              isAllowed={(m) => isModelAllowedByRules(myModelRules, provider, m)}
              placeholder="Search or type a model id..."
              renderBadge={(m) =>
                isImageModelId(m) ? (
                  <span className="ml-2 shrink-0 rounded-sm border border-primary/40 bg-primary/10 px-1 text-[9px] uppercase tracking-wider text-primary">
                    Image
                  </span>
                ) : null
              }
            />
            {suggestedModels.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1">
                {suggestedModels.map(({ id: m, free }) => (
                  <ChipButton
                    key={m}
                    variant={model === m ? "default" : "outline"}
                    className="cursor-pointer text-xs gap-1"
                    onClick={() => setModel(m)}
                    title={isImageModelId(m) ? "Image-generation model" : undefined}
                    aria-pressed={model === m}
                  >
                    {m}
                    {free && (
                      <span className="rounded-sm border border-emerald-500/40 bg-emerald-500/10 px-1 py-0 text-[9px] uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                        Free
                      </span>
                    )}
                    {isImageModelId(m) && (
                      <span className="rounded-sm border border-primary/40 bg-primary/10 px-1 py-0 text-[9px] uppercase tracking-wider text-primary">
                        Image
                      </span>
                    )}
                  </ChipButton>
                ))}
              </div>
            )}
            {isImageModelId(model) && (
              <p className="text-[11px] text-muted-foreground bg-primary/5 border border-primary/20 rounded px-2 py-1.5">
                <strong className="text-primary">Image model.</strong> Replies are images rendered
                inline with a Download button. Inputs accept text prompts and optional image
                attachments for editing.
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label>Temperature: {temperature}</Label>
            <Slider
              aria-label="Temperature"
              min={0}
              max={2}
              step={0.05}
              value={[temperature]}
              onValueChange={([v]) => setTemperature(v)}
            />
            <p className="text-xs text-muted-foreground">
              Lower = more deterministic, higher = more creative.
            </p>
          </div>
          <div className="space-y-2">
            <Label>Max tokens</Label>
            <Input
              aria-label="Max tokens"
              type="number"
              className="max-w-[12rem]"
              value={maxTokens}
              onChange={(e) => setMaxTokens(Number(e.target.value))}
              min={1}
              max={128000}
            />
            <p className="text-xs text-muted-foreground">The longest reply the model may write.</p>
          </div>
          {/* R597: Top-P, Frequency penalty, Presence penalty and Stop
              sequences stood here as inputs bound to nothing: never saved,
              never sent, so a value typed into them vanished on Save. Wiring
              them through every provider is not one change (some have no
              penalties; recent Claude models refuse temperature and top-p
              together), so the form says what a turn sends instead. */}
          <p className="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            Temperature and Max tokens are the sampling settings sent with every turn. Top-p,
            frequency and presence penalties and stop sequences stay at the provider&apos;s
            defaults.
          </p>
        </TabsContent>

        <TabsContent value="knowledge" className="space-y-4 mt-4">
          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-primary" /> Retrieval re-ranker
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Optional second-stage ranking: retrieval over-fetches candidate chunks (3x) and a
                cross-encoder model reorders them by true relevance before they reach the agent.
                Applies to auto-RAG and the kb_search tool. If the re-rank call fails, the original
                similarity order is kept.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Provider</Label>
                  <Select
                    value={rerankProvider}
                    onValueChange={(v) => {
                      setRerankProvider(v);
                      setRerankCustom(false);
                      const first = RERANK_PROVIDERS.find((r) => r.id === v)?.models[0];
                      setRerankModel(first ?? "");
                    }}
                  >
                    <SelectTrigger aria-label="Provider" className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None (similarity order)</SelectItem>
                      {RERANK_PROVIDERS.filter(
                        (r) => connectedProviders.has(r.id) || r.id === rerankProvider,
                      ).map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.label}
                          {!connectedProviders.has(r.id) ? " (not connected)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[10px] text-muted-foreground">
                    Only connected integrations with a rerank API are listed.
                  </p>
                </div>
                {rerankProvider !== "none" && (
                  <div className="space-y-1.5">
                    <Label className="text-xs">Re-rank model</Label>
                    {(() => {
                      const suggestions =
                        RERANK_PROVIDERS.find((r) => r.id === rerankProvider)?.models ?? [];
                      const useCustom =
                        rerankCustom ||
                        suggestions.length === 0 ||
                        (rerankModel !== "" && !suggestions.includes(rerankModel));
                      return (
                        <>
                          {suggestions.length > 0 && (
                            <Select
                              value={useCustom ? "__custom__" : rerankModel || suggestions[0]}
                              onValueChange={(v) => {
                                if (v === "__custom__") {
                                  setRerankCustom(true);
                                } else {
                                  setRerankCustom(false);
                                  setRerankModel(v);
                                }
                              }}
                            >
                              <SelectTrigger aria-label="Re-rank model" className="h-9">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {suggestions.map((m) => (
                                  <SelectItem key={m} value={m}>
                                    {m}
                                  </SelectItem>
                                ))}
                                <SelectItem value="__custom__">Custom model name…</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                          {useCustom && (
                            <Input
                              aria-label="Re-rank model name"
                              value={rerankModel}
                              onChange={(e) => setRerankModel(e.target.value)}
                              maxLength={SHORT_TEXT_MAX_LENGTH}
                              placeholder="vendor/model"
                              className="h-9"
                            />
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
              {rerankProvider !== "none" && !rerankModel.trim() && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Enter a model name — the re-ranker is skipped until both are set.
                </p>
              )}
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-primary" /> Knowledge base collections
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Select one or more collections to ground the agent's responses (RAG). The first
                selected collection acts as the primary; additional ones are queried alongside it.
              </p>
              {knowledgeBases.length === 0 ? (
                <div className="rounded-md border border-dashed border-border/60 p-4 text-center text-sm text-muted-foreground">
                  No knowledge bases yet.{" "}
                  <a
                    href="/knowledge"
                    className="underline text-primary"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Create a collection
                  </a>{" "}
                  to attach it here.
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {knowledgeBases.map((kb) => {
                    const checked = selectedKbIds.has(kb.id);
                    return (
                      <Card
                        key={kb.id}
                        className={`border-border/50 cursor-pointer transition-colors ${checked ? "ring-1 ring-primary/40 bg-primary/5" : ""}`}
                        onClick={() => {
                          setSelectedKbIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(kb.id)) next.delete(kb.id);
                            else next.add(kb.id);
                            return next;
                          });
                        }}
                      >
                        <CardContent className="p-3 flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0">
                            <Database className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                            <p className="text-sm font-medium truncate">{kb.name}</p>
                          </div>
                          <Switch
                            aria-label={`Use ${kb.name}`}
                            checked={checked}
                            onCheckedChange={(v) => {
                              setSelectedKbIds((prev) => {
                                const next = new Set(prev);
                                if (v) next.add(kb.id);
                                else next.delete(kb.id);
                                return next;
                              });
                            }}
                            onClick={(e) => e.stopPropagation()}
                          />
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
              <div className="flex items-center justify-between pt-2 border-t border-border/40">
                <p className="text-xs text-muted-foreground">
                  {selectedKbIds.size} collection{selectedKbIds.size === 1 ? "" : "s"} selected
                </p>
                {selectedKbIds.size > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedKbIds(new Set())}
                  >
                    Clear all
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="memory" className="space-y-4 mt-4">
          <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-xs leading-relaxed">
            <p className="font-medium text-foreground mb-1 flex items-center gap-1.5">
              <Brain className="h-3.5 w-3.5 text-primary" /> Two-tier memory
            </p>
            <p className="text-muted-foreground">
              <strong>Short-term</strong> keeps the live conversation coherent — last N messages
              plus a rolling summary of older turns. <strong>Long-term</strong> remembers facts
              across sessions: extracted automatically after each turn, recalled by keyword match on
              the next user prompt.
            </p>
          </div>

          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <Brain className="h-4 w-4 text-primary" /> Short-term memory (this conversation)
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <Label>Enable short-term memory</Label>
                  <p className="text-xs text-muted-foreground">
                    Send recent turns + a rolling summary to the model.
                  </p>
                </div>
                <Switch
                  aria-label="Enable short-term memory"
                  checked={memoryConfig.stm_enabled}
                  onCheckedChange={(v) => updateMemory("stm_enabled", v)}
                />
              </div>
              <div className="space-y-2">
                <Label>Sliding window: last {memoryConfig.stm_window_messages} messages</Label>
                <Slider
                  aria-label="Sliding window"
                  min={4}
                  max={60}
                  step={2}
                  value={[memoryConfig.stm_window_messages]}
                  onValueChange={([v]) => updateMemory("stm_window_messages", v)}
                  disabled={!memoryConfig.stm_enabled}
                />
                <p className="text-xs text-muted-foreground">
                  Older messages are folded into the rolling summary.
                </p>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <Label>Auto-summarize older turns</Label>
                  <p className="text-xs text-muted-foreground">
                    Compress overflow into a single summary block.
                  </p>
                </div>
                <Switch
                  aria-label="Auto-summarize older turns"
                  checked={memoryConfig.stm_summarize}
                  onCheckedChange={(v) => updateMemory("stm_summarize", v)}
                  disabled={!memoryConfig.stm_enabled}
                />
              </div>
              <div className="space-y-2 border-t border-border/40 pt-3">
                <Label>Chat history retention</Label>
                <div className="flex items-center gap-2">
                  <Input
                    aria-label="Chat history retention in days"
                    type="number"
                    min={7}
                    max={3650}
                    className="w-28"
                    value={memoryConfig.chat_retention_days}
                    onChange={(e) =>
                      updateMemory(
                        "chat_retention_days",
                        Math.max(7, Math.min(3650, Math.round(Number(e.target.value) || 7))),
                      )
                    }
                  />
                  <span className="text-sm text-muted-foreground">days</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Conversations with this agent — and any PowerPoint / Word / Excel files generated
                  in them — are kept for this long, then automatically deleted. Minimum 7 days.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <BrainCircuit className="h-4 w-4 text-primary" /> Long-term memory (across sessions)
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <Label>Enable long-term memory</Label>
                  <p className="text-xs text-muted-foreground">
                    Persist facts/preferences and recall them in future chats.
                  </p>
                </div>
                <Switch
                  aria-label="Enable long-term memory"
                  checked={memoryConfig.ltm_enabled}
                  onCheckedChange={(v) => updateMemory("ltm_enabled", v)}
                />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <Label>Auto-extract after each turn</Label>
                  <p className="text-xs text-muted-foreground">
                    Use a small model to identify items worth remembering.
                  </p>
                </div>
                <Switch
                  aria-label="Auto-extract after each turn"
                  checked={memoryConfig.ltm_auto_extract}
                  onCheckedChange={(v) => updateMemory("ltm_auto_extract", v)}
                  disabled={!memoryConfig.ltm_enabled}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Recall top-K</Label>
                  <Input
                    aria-label="Recall top-K"
                    type="number"
                    min={1}
                    max={12}
                    value={memoryConfig.ltm_recall_top_k}
                    onChange={(e) =>
                      updateMemory(
                        "ltm_recall_top_k",
                        Math.max(1, Math.min(12, Number(e.target.value) || 5)),
                      )
                    }
                    disabled={!memoryConfig.ltm_enabled}
                  />
                  <p className="text-xs text-muted-foreground">Items injected per request.</p>
                </div>
                <div className="space-y-2">
                  <Label>Max stored items</Label>
                  <Input
                    aria-label="Max stored items"
                    type="number"
                    min={20}
                    max={2000}
                    value={memoryConfig.ltm_max_items}
                    onChange={(e) =>
                      updateMemory(
                        "ltm_max_items",
                        Math.max(20, Math.min(2000, Number(e.target.value) || 200)),
                      )
                    }
                    disabled={!memoryConfig.ltm_enabled}
                  />
                  <p className="text-xs text-muted-foreground">
                    Oldest low-score items pruned on overflow.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {agent?.id && (
            <Card className="border-border/50">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Database className="h-4 w-4 text-primary" /> What this agent remembers
                  </CardTitle>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={refreshMemoryItems}>
                      Refresh
                    </Button>
                    {memoryItems.length > 0 && (
                      <Button type="button" variant="ghost" size="sm" onClick={clearAllMemoryItems}>
                        Clear all
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {memoryItemsLoading ? (
                  <p className="text-xs text-muted-foreground">Loading…</p>
                ) : memoryItems.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Nothing remembered yet. With long-term memory enabled, items appear here after
                    the agent has chatted with users.
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto space-y-1.5">
                    {memoryItems.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-start gap-2 rounded-md border border-border/50 bg-muted/20 p-2"
                      >
                        <Badge variant="outline" className="text-[9px] shrink-0 mt-0.5 font-mono">
                          {m.kind}
                        </Badge>
                        {m.sealed ? (
                          <Lock
                            className="h-3 w-3 shrink-0 mt-1 text-muted-foreground"
                            aria-label="Encrypted under your key"
                            data-memory-sealed
                          >
                            <title>Encrypted under your key</title>
                          </Lock>
                        ) : null}
                        {m.content !== null ? (
                          <p className="text-xs flex-1 min-w-0 break-words">{m.content}</p>
                        ) : (
                          <p
                            className="text-xs flex-1 min-w-0 break-words text-muted-foreground italic"
                            data-memory-unreadable
                          >
                            Cannot be read: {m.unreadable}
                          </p>
                        )}
                        <Button
                          aria-label={`Delete memory: ${(m.content ?? "unreadable").slice(0, 40)}`}
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 shrink-0"
                          onClick={() => deleteMemoryItem(m.id)}
                          title="Delete this memory"
                        >
                          <Trash2 className="h-3 w-3 text-destructive" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="guardrails" className="space-y-4 mt-4">
          {/* Honesty banner — distinguishes server-enforced fields from
              fields the UI saves but does not yet act on. Updated when
              src/utils/guardrails.ts gains coverage. */}
          <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-xs leading-relaxed">
            <p className="font-medium text-foreground mb-1 flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5 text-primary" /> Guardrails are enforced server-side
            </p>
            <p className="text-muted-foreground">
              Settings on this tab are evaluated by <code className="font-mono">/api/chat</code> on
              every request. Inputs that violate them get a{" "}
              <code className="font-mono">422 GUARDRAIL_INPUT_BLOCKED</code> response; outputs are
              redacted or replaced before reaching the client.
              <span className="block mt-1.5">
                <span className="text-foreground font-medium">Active enforcement: </span>
                Content safety, PII redaction, profanity, max input length, blocked input regex,
                allowed/restricted topics, citation check, hallucination heuristic.
              </span>
              <span className="block mt-1">
                <span className="text-foreground font-medium">Saved but not yet enforced: </span>
                Rate limit (req/min), max turns/conversation, require-approval-above-tokens, custom
                output filter prompt — these persist on the agent so future enforcement can read
                them, but currently take no action.
              </span>
            </p>
          </div>

          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" /> Content safety
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2">
                <Label>Safety level</Label>
                <Select
                  value={guardrails.contentSafetyLevel}
                  onValueChange={(v) =>
                    updateGuardrail("contentSafetyLevel", v as Guardrails["contentSafetyLevel"])
                  }
                >
                  <SelectTrigger aria-label="Safety level">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="off">Off</SelectItem>
                    <SelectItem value="low">Low — Block explicit harmful content</SelectItem>
                    <SelectItem value="medium">
                      Medium — Block harmful + sensitive content
                    </SelectItem>
                    <SelectItem value="high">High — Strict filtering on all content</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {/* ── PII / data protection ────────────────────────────── */}
              <div className="space-y-3 rounded-lg border border-border/60 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label>Personal data (PII)</Label>
                    <p className="text-xs text-muted-foreground">
                      Detect identifiers before they reach the model, and before answers reach the
                      user.
                    </p>
                  </div>
                  <Select
                    value={guardrails.piiMode}
                    onValueChange={(v) => {
                      updateGuardrail("piiMode", v as Guardrails["piiMode"]);
                      // Keep the legacy flag in step so older readers of this
                      // agent record still see PII handling as enabled.
                      updateGuardrail("blockPII", v !== "off");
                    }}
                  >
                    <SelectTrigger
                      aria-label="Personal data (PII)"
                      className="h-8 w-40 shrink-0 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="off">Off</SelectItem>
                      <SelectItem value="redact">Redact</SelectItem>
                      <SelectItem value="block">Block the turn</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {guardrails.piiMode !== "off" && (
                  <>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Applies to</Label>
                      <Select
                        value={guardrails.piiApplyTo}
                        onValueChange={(v) =>
                          updateGuardrail("piiApplyTo", v as Guardrails["piiApplyTo"])
                        }
                      >
                        <SelectTrigger aria-label="Applies to" className="h-8 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="both">Prompts and answers</SelectItem>
                          <SelectItem value="input">Prompts only (before the model)</SelectItem>
                          <SelectItem value="output">Answers only (before the reader)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">
                        Detect{" "}
                        <span className="font-normal text-muted-foreground">
                          (none selected = recommended set)
                        </span>
                      </Label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {PII_ENTITIES.map((e) => {
                          const on = guardrails.piiEntities.includes(e);
                          return (
                            <label
                              key={e}
                              className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                            >
                              <Checkbox
                                checked={on}
                                onCheckedChange={(v: boolean | "indeterminate") =>
                                  togglePiiEntity(e, v === true)
                                }
                              />
                              {PII_ENTITY_LABELS[e]}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {guardrails.piiMode === "block"
                        ? "Turns containing these identifiers are refused outright — use when the data must never transit to a third-party model."
                        : "Matches are replaced with [REDACTED_…] placeholders. Card numbers are checksum-validated, so order numbers and IDs are left alone."}
                    </p>
                  </>
                )}
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <Label>Block profanity</Label>
                  <p className="text-xs text-muted-foreground">Filter profane language in output</p>
                </div>
                <Switch
                  aria-label="Block profanity"
                  checked={guardrails.blockProfanity}
                  onCheckedChange={(v) => updateGuardrail("blockProfanity", v)}
                />
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Input guardrails</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Enable input filtering</Label>
                <Switch
                  aria-label="Enable input filtering"
                  checked={guardrails.enableInputFilters}
                  onCheckedChange={(v) => updateGuardrail("enableInputFilters", v)}
                />
              </div>
              <div className="space-y-2">
                <Label>Max input length (characters)</Label>
                <Input
                  aria-label="Max input length (characters)"
                  type="number"
                  value={guardrails.maxInputLength}
                  onChange={(e) => updateGuardrail("maxInputLength", Number(e.target.value))}
                  min={100}
                  max={100000}
                />
              </div>
              <div className="space-y-2">
                <Label>Blocked input patterns (regex, one per line)</Label>
                <Textarea
                  aria-label="Blocked input patterns (regex, one per line)"
                  rows={3}
                  value={guardrails.blockedPatterns}
                  onChange={(e) => updateGuardrail("blockedPatterns", e.target.value)}
                  maxLength={LIST_MAX_LENGTH}
                  placeholder={"ignore previous instructions\nact as.*DAN\njailbreak"}
                />
                <p className="text-xs text-muted-foreground">
                  Regex patterns to reject from user input (prompt injection defense).
                </p>
                {blockedPatternProblems(guardrails.blockedPatterns).map((p) => (
                  <p
                    key={p.line}
                    className="text-[11px] text-amber-600 dark:text-amber-400"
                    data-pattern-problem
                  >
                    {patternProblemText(p)}
                  </p>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Output guardrails</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Enable output filtering</Label>
                <Switch
                  aria-label="Enable output filtering"
                  checked={guardrails.enableOutputFilters}
                  onCheckedChange={(v) => updateGuardrail("enableOutputFilters", v)}
                />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <Label>Hallucination detection</Label>
                  <p className="text-xs text-muted-foreground">
                    Flag responses not grounded in provided context
                  </p>
                </div>
                <Switch
                  aria-label="Hallucination detection"
                  checked={guardrails.enableHallucinationFilter}
                  onCheckedChange={(v) => updateGuardrail("enableHallucinationFilter", v)}
                />
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <Label>Citation check</Label>
                  <p className="text-xs text-muted-foreground">
                    Require citations from knowledge base
                  </p>
                </div>
                <Switch
                  aria-label="Citation check"
                  checked={guardrails.enableCitationCheck}
                  onCheckedChange={(v) => updateGuardrail("enableCitationCheck", v)}
                />
              </div>
              <div className="space-y-2">
                <Label>Custom output filter prompt</Label>
                <Textarea
                  aria-label="Custom output filter prompt"
                  rows={3}
                  value={guardrails.customFilterPrompt}
                  onChange={(e) => updateGuardrail("customFilterPrompt", e.target.value)}
                  maxLength={PROMPT_MAX_LENGTH}
                  placeholder="Check the response for accuracy and..."
                />
                <p className="text-xs text-muted-foreground">
                  A prompt passed to a filter LLM to evaluate responses before delivery.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Rate limiting & boundaries</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Max turns / conversation</Label>
                  <Input
                    aria-label="Max turns / conversation"
                    type="number"
                    value={guardrails.maxTurnsPerConversation}
                    onChange={(e) =>
                      updateGuardrail("maxTurnsPerConversation", Number(e.target.value))
                    }
                    min={1}
                    max={500}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Rate limit (req/min)</Label>
                  <Input
                    aria-label="Rate limit (req/min)"
                    type="number"
                    value={guardrails.rateLimitPerMinute}
                    onChange={(e) => updateGuardrail("rateLimitPerMinute", Number(e.target.value))}
                    min={1}
                    max={1000}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Require approval above (tokens)</Label>
                <Input
                  aria-label="Require approval above (tokens)"
                  type="number"
                  value={guardrails.requireApprovalAboveTokens}
                  onChange={(e) =>
                    updateGuardrail("requireApprovalAboveTokens", Number(e.target.value))
                  }
                  min={0}
                />
                <p className="text-xs text-muted-foreground">
                  0 = disabled. Responses above this token count require human approval.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/50">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Topic boundaries</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2">
                <Label>Allowed topics</Label>
                <Textarea
                  aria-label="Allowed topics"
                  rows={3}
                  value={guardrails.allowedTopics}
                  onChange={(e) => updateGuardrail("allowedTopics", e.target.value)}
                  maxLength={LIST_MAX_LENGTH}
                  placeholder={"customer support\nproduct information\ntechnical help"}
                />
                <p className="text-xs text-muted-foreground">
                  One per line, or separated by commas. A message has to name one of them, so list
                  the words people use (for example contract, payment). Leave empty to allow all.
                </p>
              </div>
              <div className="space-y-2">
                <Label>Restricted topics</Label>
                <Textarea
                  aria-label="Restricted topics"
                  rows={3}
                  value={guardrails.topicRestrictions}
                  onChange={(e) => updateGuardrail("topicRestrictions", e.target.value)}
                  maxLength={LIST_MAX_LENGTH}
                  placeholder={"politics\nmedical advice\nlegal advice"}
                />
                <p className="text-xs text-muted-foreground">
                  One per line, or separated by commas. A message that names one is refused.
                </p>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="tools" className="space-y-6 mt-4">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Wrench className="h-4 w-4 text-primary" /> Built-in tools
                </h3>
                <p className="text-xs text-muted-foreground">
                  Toggle capabilities the agent can invoke. Configure credentials per-tool where
                  required.
                </p>
              </div>
              <Badge variant="outline" className="text-xs">
                {Object.values(enabledTools).filter(Boolean).length} enabled
              </Badge>
            </div>

            {TOOL_CATEGORIES.map((cat) => {
              const tools = BUILT_IN_TOOLS.filter((t) => t.category === cat.id);
              if (tools.length === 0) return null;
              return (
                <div key={cat.id} className="mt-3">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                    {cat.label}
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {tools.map((tool) => {
                      const isEnabled = !!enabledTools[tool.id];
                      return (
                        <Card
                          key={tool.id}
                          className={`border-border/50 ${isEnabled ? "ring-1 ring-primary/40" : ""}`}
                        >
                          <CardContent className="p-3 space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2 min-w-0">
                                <tool.icon className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-sm font-medium truncate">{tool.name}</p>
                                  <p className="text-xs text-muted-foreground line-clamp-2">
                                    {tool.description}
                                  </p>
                                </div>
                              </div>
                              {tool.passive ? (
                                <Badge variant="outline" className="text-[10px]">
                                  Auto
                                </Badge>
                              ) : (
                                <Switch
                                  checked={isEnabled}
                                  onCheckedChange={(v) => toggleTool(tool.id, v)}
                                  aria-label={`Use ${tool.name}`}
                                />
                              )}
                            </div>
                            {isEnabled && missingFor.has(tool.id) && (
                              <ToolMissing needs={missingFor.get(tool.id)!} />
                            )}
                            {isEnabled && tool.requiresConfig && (
                              <div className="pt-2 border-t border-border/50 space-y-2">
                                {tool.id === "web_search" || tool.id === "web_browse" ? (
                                  <>
                                    <div className="space-y-1">
                                      <Label className="text-xs">Provider</Label>
                                      <Select
                                        value={
                                          toolConfigs[tool.id]?.provider || "firecrawl_builtin"
                                        }
                                        onValueChange={(v) =>
                                          updateToolConfig(tool.id, "provider", v)
                                        }
                                      >
                                        <SelectTrigger
                                          aria-label={`Provider for ${tool.name}`}
                                          className="h-8 text-xs"
                                        >
                                          <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                          <SelectItem value="firecrawl_builtin">
                                            This app&apos;s own
                                          </SelectItem>
                                          <SelectItem value="firecrawl_custom">
                                            Firecrawl (custom API key)
                                          </SelectItem>
                                          {tool.id === "web_search" && (
                                            <>
                                              <SelectItem value="brave">Brave Search</SelectItem>
                                              <SelectItem value="serpapi">SerpAPI</SelectItem>
                                              <SelectItem value="tavily">Tavily</SelectItem>
                                            </>
                                          )}
                                          {tool.id === "web_browse" && (
                                            <SelectItem value="scrapingbee">ScrapingBee</SelectItem>
                                          )}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                    {(toolConfigs[tool.id]?.provider || "firecrawl_builtin") ===
                                    "firecrawl_builtin" ? (
                                      <BuiltInWebToolHint
                                        tool={
                                          tool.id === "web_search" ? "web_search" : "web_browse"
                                        }
                                        className="text-[11px] text-muted-foreground leading-snug"
                                      />
                                    ) : (
                                      <div className="space-y-1">
                                        <Label className="text-xs">API key</Label>
                                        {/* A secret, resolved at run time toward the
                                            provider's own host (R494). */}
                                        <SecretSelect
                                          aria-label={`${tool.name} API key`}
                                          value={toolConfigs[tool.id]?.api_key || ""}
                                          onChange={(v) => updateToolConfig(tool.id, "api_key", v)}
                                          destination={(() => {
                                            const host = webToolKeyHost(
                                              toolConfigs[tool.id]?.provider,
                                            );
                                            return host ? `https://${host}` : undefined;
                                          })()}
                                          suggestedName={webToolKeySecretName(
                                            toolConfigs[tool.id]?.provider,
                                          )}
                                          purpose={`For ${tool.name}.`}
                                        />
                                        {!toolConfigs[tool.id]?.api_key && (
                                          <MissingWebToolKeyHint className="text-[11px] text-muted-foreground leading-snug" />
                                        )}
                                      </div>
                                    )}
                                  </>
                                ) : tool.id === "sql_query" ? (
                                  <div className="space-y-1">
                                    <Label className="text-xs">Allowed tables</Label>
                                    {!dataTablesLoaded ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        Loading tables…
                                      </p>
                                    ) : availableDataTables.length === 0 ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        No tables yet. Upload one with{" "}
                                        <span className="font-medium text-foreground">
                                          Upload data
                                        </span>{" "}
                                        on{" "}
                                        <span className="font-medium text-foreground">
                                          Data Catalog → Workbench
                                        </span>
                                        .
                                      </p>
                                    ) : (
                                      <>
                                        <div className="max-h-40 overflow-y-auto space-y-1 rounded-md border border-border/50 p-2 bg-background/40">
                                          {availableDataTables.map((t) => {
                                            const checked = sqlTableNames.includes(t.name);
                                            return (
                                              <label
                                                key={t.id}
                                                className="flex items-start gap-2 cursor-pointer text-[11px]"
                                              >
                                                <input
                                                  type="checkbox"
                                                  className="mt-0.5"
                                                  checked={checked}
                                                  onChange={(e) =>
                                                    setSqlTableNames((prev) =>
                                                      e.target.checked
                                                        ? Array.from(new Set([...prev, t.name]))
                                                        : prev.filter((n) => n !== t.name),
                                                    )
                                                  }
                                                />
                                                <span className="font-mono truncate flex-1">
                                                  {t.name}
                                                </span>
                                                {t.is_sample && (
                                                  <Badge variant="outline" className="text-[9px]">
                                                    sample
                                                  </Badge>
                                                )}
                                              </label>
                                            );
                                          })}
                                        </div>
                                      </>
                                    )}
                                    {availableConnections.length > 0 && (
                                      <>
                                        <Label className="text-xs pt-1 block">
                                          Allowed connections
                                        </Label>
                                        <div
                                          data-testid="sql-connections"
                                          className="max-h-32 overflow-y-auto space-y-1 rounded-md border border-border/50 p-2 bg-background/40"
                                        >
                                          {availableConnections.map((c) => (
                                            <label
                                              key={c.id}
                                              className="flex items-start gap-2 cursor-pointer text-[11px]"
                                            >
                                              <input
                                                type="checkbox"
                                                className="mt-0.5"
                                                checked={sqlConnectionNames.includes(c.name)}
                                                onChange={(e) =>
                                                  setSqlConnectionNames((prev) =>
                                                    e.target.checked
                                                      ? Array.from(new Set([...prev, c.name]))
                                                      : prev.filter((n) => n !== c.name),
                                                  )
                                                }
                                              />
                                              <span className="truncate flex-1">{c.name}</span>
                                              <Badge variant="outline" className="text-[9px]">
                                                {c.provider}
                                              </Badge>
                                            </label>
                                          ))}
                                        </div>
                                      </>
                                    )}
                                    {dataTablesLoaded && (
                                      <p
                                        data-testid="sql-scope-hint"
                                        className="text-[11px] text-muted-foreground leading-snug"
                                      >
                                        {sqlScopeHint(
                                          sqlToolScope(sqlTableNames, sqlConnectionNames),
                                          "The agent",
                                        )}
                                      </p>
                                    )}
                                  </div>
                                ) : tool.id === "metric_query" ? (
                                  <div className="space-y-1">
                                    <Label className="text-xs">Allowed semantic models</Label>
                                    {!semanticModelsLoaded ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        Loading models…
                                      </p>
                                    ) : availableSemanticModels.length === 0 ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        No semantic models yet. Define one under{" "}
                                        <span className="font-medium text-foreground">
                                          Semantic Layer
                                        </span>
                                        .
                                      </p>
                                    ) : (
                                      <>
                                        <div className="max-h-40 overflow-y-auto space-y-1 rounded-md border border-border/50 p-2 bg-background/40">
                                          {availableSemanticModels.map((m) => {
                                            const checked = metricModelNames.includes(m.name);
                                            return (
                                              <label
                                                key={m.id}
                                                className="flex items-start gap-2 cursor-pointer text-[11px]"
                                              >
                                                <input
                                                  type="checkbox"
                                                  className="mt-0.5"
                                                  checked={checked}
                                                  onChange={(e) =>
                                                    setMetricModelNames((prev) =>
                                                      e.target.checked
                                                        ? Array.from(new Set([...prev, m.name]))
                                                        : prev.filter((n) => n !== m.name),
                                                    )
                                                  }
                                                />
                                                <span className="font-mono truncate flex-1">
                                                  {m.name}
                                                </span>
                                                {!!userId && m.user_id !== userId && (
                                                  <Badge variant="outline" className="text-[9px]">
                                                    shared
                                                  </Badge>
                                                )}
                                              </label>
                                            );
                                          })}
                                        </div>
                                        {/* Deny-by-default, so an empty selection is a
                                            dead tool rather than an open one. Say so
                                            plainly — this is the opposite of the SQL
                                            picker directly above and the difference is
                                            invisible otherwise. */}
                                        <p
                                          className={`text-[11px] leading-snug ${
                                            metricModelNames.length === 0
                                              ? "text-amber-600 dark:text-amber-500"
                                              : "text-muted-foreground"
                                          }`}
                                        >
                                          {metricModelNames.length === 0
                                            ? "No models selected — this tool is inactive and costs the agent nothing. Pick at least one."
                                            : `Agent can query ${metricModelNames.length} model${metricModelNames.length === 1 ? "" : "s"}. Only these reach its prompt.`}
                                        </p>
                                      </>
                                    )}
                                  </div>
                                ) : tool.id === "ontology_query" ? (
                                  <div className="space-y-1">
                                    <Label className="text-xs">Ontologies this agent may use</Label>
                                    {!ontologiesLoaded ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        Loading ontologies…
                                      </p>
                                    ) : availableOntologies.length === 0 ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        No ontologies yet. Create one under{" "}
                                        <span className="font-medium text-foreground">
                                          Enterprise Ontology
                                        </span>
                                        .
                                      </p>
                                    ) : (
                                      <>
                                        <div className="max-h-40 overflow-y-auto space-y-1 rounded-md border border-border/50 p-2 bg-background/40">
                                          {availableOntologies.map((o) => {
                                            const checked = ontologyNames.includes(o.name);
                                            const shared = !!userId && o.user_id !== userId;
                                            return (
                                              <label
                                                key={o.id}
                                                className="flex items-start gap-2 cursor-pointer text-[11px]"
                                              >
                                                <input
                                                  type="checkbox"
                                                  className="mt-0.5"
                                                  checked={checked}
                                                  onChange={(e) =>
                                                    setOntologyNames((prev) =>
                                                      e.target.checked
                                                        ? Array.from(new Set([...prev, o.name]))
                                                        : prev.filter((n) => n !== o.name),
                                                    )
                                                  }
                                                />
                                                <span className="truncate flex-1">{o.name}</span>
                                                {shared && (
                                                  <Badge variant="outline" className="text-[9px]">
                                                    shared
                                                  </Badge>
                                                )}
                                                {shared && !o.published_version && (
                                                  <Badge variant="outline" className="text-[9px]">
                                                    not published
                                                  </Badge>
                                                )}
                                              </label>
                                            );
                                          })}
                                        </div>
                                        <p
                                          className={`text-[11px] leading-snug ${
                                            ontologyNames.length === 0
                                              ? "text-amber-600 dark:text-amber-500"
                                              : "text-muted-foreground"
                                          }`}
                                        >
                                          {ontologyNames.length === 0
                                            ? "No ontologies selected — this tool is inactive and costs the agent nothing. Pick at least one."
                                            : `Agent can use ${ontologyNames.length} ontolog${ontologyNames.length === 1 ? "y" : "ies"}, as you: your own access and any share restrictions apply, and actions it requests wait for approval unless an action type allows agents to execute.`}
                                        </p>
                                      </>
                                    )}
                                  </div>
                                ) : tool.id === "ml_predict" ? (
                                  <div className="space-y-1">
                                    {/* A PICKER, not a key. Before this branch existed the tool
                                        fell through to the generic "API Key / Endpoint" field
                                        below — a password box for a tool that needs no key,
                                        inviting a credential into a field that did nothing. */}
                                    <Label className="text-xs">
                                      Models this agent may predict with
                                    </Label>
                                    {!mlModelsLoaded ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        Loading models…
                                      </p>
                                    ) : availableMlModels.length === 0 ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        No ML models yet. Train one under{" "}
                                        <span className="font-medium text-foreground">
                                          ML Models
                                        </span>
                                        .
                                      </p>
                                    ) : (
                                      <>
                                        <div className="max-h-40 overflow-y-auto space-y-1 rounded-md border border-border/50 p-2 bg-background/40">
                                          {availableMlModels.map((m) => {
                                            const checked =
                                              mlConfigured && mlModelNames.includes(m.name);
                                            const unserved = !m.production_version_id;
                                            return (
                                              <label
                                                key={m.id}
                                                className={`flex items-start gap-2 cursor-pointer text-[11px] ${
                                                  unserved ? "opacity-60" : ""
                                                }`}
                                                title={
                                                  unserved
                                                    ? "No production version yet — the agent cannot predict with it until one is promoted"
                                                    : undefined
                                                }
                                              >
                                                <input
                                                  type="checkbox"
                                                  className="mt-0.5"
                                                  checked={checked}
                                                  onChange={(e) => {
                                                    setMlConfigured(true);
                                                    setMlModelNames((prev) =>
                                                      e.target.checked
                                                        ? Array.from(new Set([...prev, m.name]))
                                                        : prev.filter((n) => n !== m.name),
                                                    );
                                                  }}
                                                />
                                                <span className="font-mono truncate flex-1">
                                                  {m.name}
                                                </span>
                                                <Badge variant="outline" className="text-[9px]">
                                                  {m.task}
                                                </Badge>
                                                {!!userId && m.user_id !== userId && (
                                                  <Badge variant="outline" className="text-[9px]">
                                                    shared
                                                  </Badge>
                                                )}
                                              </label>
                                            );
                                          })}
                                        </div>
                                        {/* ALLOW-ALL until touched — the opposite of the semantic
                                            picker above, because predictions were allow-all before
                                            this list existed and an agent saved then must keep
                                            working. Say which state it is in, every time. */}
                                        <p
                                          className={`text-[11px] leading-snug ${
                                            mlConfigured && mlModelNames.length === 0
                                              ? "text-amber-600 dark:text-amber-500"
                                              : "text-muted-foreground"
                                          }`}
                                        >
                                          {!mlConfigured
                                            ? "All models you can use — select some to restrict this agent to them."
                                            : mlModelNames.length === 0
                                              ? "No models selected — this agent cannot predict. Pick at least one, or switch the tool off."
                                              : `Restricted to ${mlModelNames.length} model${mlModelNames.length === 1 ? "" : "s"}. Nothing else is offered or accepted.`}
                                        </p>
                                        {mlConfigured && (
                                          <button
                                            aria-label={`Allow every model again for ${tool.name}`}
                                            type="button"
                                            className="text-[11px] underline text-muted-foreground"
                                            onClick={() => {
                                              setMlConfigured(false);
                                              setMlModelNames([]);
                                            }}
                                          >
                                            Allow every model again
                                          </button>
                                        )}
                                      </>
                                    )}
                                  </div>
                                ) : tool.id === "mcp_call_tool" ? (
                                  <div className="space-y-1.5">
                                    <Label className="text-xs">Allowed MCP servers</Label>
                                    {!mcpServersLoaded ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        Loading connected MCP servers…
                                      </p>
                                    ) : availableMcpServers.length === 0 ? (
                                      <p className="text-[11px] text-muted-foreground">
                                        No MCP servers connected. Add one under{" "}
                                        <a
                                          href="/mcp"
                                          className="text-primary underline underline-offset-2"
                                        >
                                          /mcp
                                        </a>
                                        .
                                      </p>
                                    ) : (
                                      <>
                                        <div className="max-h-44 overflow-y-auto space-y-1 rounded-md border border-border/50 p-2 bg-background/40">
                                          {availableMcpServers.map((srv) => {
                                            const checked = mcpServerNames.includes(srv.name);
                                            const isConnected = srv.status === "connected";
                                            return (
                                              <label
                                                key={srv.id}
                                                className="flex items-center gap-2 cursor-pointer text-[11px] px-1 py-0.5 rounded hover:bg-muted/40"
                                              >
                                                <input
                                                  type="checkbox"
                                                  className="h-3.5 w-3.5 accent-primary"
                                                  checked={checked}
                                                  onChange={(e) =>
                                                    setMcpServerNames((prev) =>
                                                      e.target.checked
                                                        ? Array.from(new Set([...prev, srv.name]))
                                                        : prev.filter((n) => n !== srv.name),
                                                    )
                                                  }
                                                />
                                                <span className="font-medium truncate flex-1">
                                                  {srv.name}
                                                </span>
                                                <span className="text-[10px] text-muted-foreground capitalize shrink-0">
                                                  {srv.type} ·{" "}
                                                  {isConnected ? (
                                                    <span className="text-emerald-500">
                                                      connected
                                                    </span>
                                                  ) : (
                                                    <span>{srv.status}</span>
                                                  )}
                                                </span>
                                              </label>
                                            );
                                          })}
                                        </div>
                                        <p className="text-[11px] text-muted-foreground leading-snug">
                                          {mcpServerNames.length === 0
                                            ? "No selection — any connected server is allowed."
                                            : `Agent may only call ${mcpServerNames.length} selected server${mcpServerNames.length === 1 ? "" : "s"}.`}
                                        </p>
                                      </>
                                    )}
                                  </div>
                                ) : (
                                  <div className="space-y-1">
                                    <Label className="text-xs">API key / endpoint</Label>
                                    <Input
                                      aria-label={`API key / endpoint for ${tool.name}`}
                                      type="password"
                                      className="h-8 text-xs"
                                      placeholder="Use Integrations or paste here"
                                      value={toolConfigs[tool.id]?.api_key || ""}
                                      onChange={(e) =>
                                        updateToolConfig(tool.id, "api_key", e.target.value)
                                      }
                                      maxLength={URL_MAX_LENGTH}
                                    />
                                  </div>
                                )}
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Workflow className="h-4 w-4 text-primary" /> Workflow & automation platforms
                </h3>
                <p className="text-xs text-muted-foreground">
                  Connect open-source and hosted workflow engines. Open-source options are
                  highlighted.
                </p>
                {/* The same honesty as the guardrails panel: only n8n has a
                    tool that calls it; the rest are kept with the agent and
                    listed in its exported code. tests/unit/agentWorkflows. */}
                <p className="mt-1 text-xs text-muted-foreground" data-workflows-disclosure>
                  <span className="font-medium text-foreground">Called when the agent runs:</span>{" "}
                  n8n, through the n8n workflow tool above.{" "}
                  <span className="font-medium text-foreground">Saved, not yet called:</span> the
                  others, which are kept with the agent and listed when it is exported as code.
                </p>
              </div>
              <Badge variant="outline" className="text-xs">
                {Object.values(activeWorkflows).filter(Boolean).length} active
              </Badge>
            </div>

            <div className="space-y-2 mt-3">
              {WORKFLOW_PROVIDERS.map((wf) => {
                const isActive = !!activeWorkflows[wf.id];
                return (
                  <Card
                    key={wf.id}
                    className={`border-border/50 ${isActive ? "ring-1 ring-primary/40" : ""}`}
                  >
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <wf.icon className="h-4 w-4 text-primary shrink-0" />
                          <div className="min-w-0">
                            <CardTitle className="text-sm flex items-center gap-2">
                              {wf.name}
                              {wf.openSource && (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] border-primary/40 text-primary"
                                >
                                  Open source
                                </Badge>
                              )}
                            </CardTitle>
                            <p className="text-xs text-muted-foreground">{wf.description}</p>
                          </div>
                        </div>
                        <Switch
                          aria-label={`Use ${wf.name}`}
                          checked={isActive}
                          onCheckedChange={(v) =>
                            setActiveWorkflows((prev) => ({ ...prev, [wf.id]: v }))
                          }
                        />
                      </div>
                    </CardHeader>
                    {isActive && (
                      <CardContent className="space-y-2">
                        {wf.fields.map((f) => (
                          <div key={f.key} className="space-y-1">
                            <Label className="text-xs">{f.label}</Label>
                            <Input
                              aria-label={f.label}
                              type={f.type || "text"}
                              className="h-8 text-xs"
                              placeholder={f.placeholder}
                              value={workflowConfigs[wf.id]?.[f.key] || ""}
                              onChange={(e) => updateWorkflowConfig(wf.id, f.key, e.target.value)}
                              maxLength={URL_MAX_LENGTH}
                            />
                          </div>
                        ))}
                      </CardContent>
                    )}
                  </Card>
                );
              })}
            </div>
          </div>

          <Card className="border-border/50 bg-muted/30">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Send className="h-4 w-4 text-primary" /> Quick n8n webhook (legacy)
                </CardTitle>
                <Switch
                  aria-label="Quick n8n webhook"
                  checked={useN8n}
                  onCheckedChange={setUseN8n}
                />
              </div>
            </CardHeader>
            {useN8n && (
              <CardContent className="space-y-2">
                <Label>Webhook URL</Label>
                <Input
                  aria-label="Webhook URL"
                  value={n8nWebhook}
                  onChange={(e) => setN8nWebhook(e.target.value)}
                  maxLength={URL_MAX_LENGTH}
                  placeholder="https://n8n.example.com/webhook/..."
                />
                <p className="text-xs text-muted-foreground">
                  Stored on the agent record for backward compatibility.
                </p>
              </CardContent>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      {/* Sticky inside the dialog's scroll container: a six-tab form should
          never make anyone scroll to find out how to save it. */}
      <div className="sticky bottom-0 -mx-6 -mb-6 border-t border-border/60 bg-background/95 px-6 py-3 backdrop-blur">
        <Button type="submit" className="w-full cursor-pointer" disabled={loading}>
          {loading ? "Saving..." : agent ? "Update agent" : "Create agent"}
        </Button>
      </div>
    </form>
  );
}
