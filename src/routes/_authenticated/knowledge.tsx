import { PageHeader } from "@/components/PageHeader";

import { ListTable, ListToolbar, NameCell, type ListColumn } from "@/components/list/ListPage";

import { ago, matches } from "@/lib/listFormat";

import { EmptyState } from "@/components/ui/empty-state";

import { confirmAsk } from "@/components/ui/confirm-dialog";

import { createFileRoute } from "@tanstack/react-router";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";

import { listCountLabel, listState } from "@/lib/listState";

import { useDropzone, type FileRejection } from "react-dropzone";

import type { Json, TablesInsert } from "@/integrations/supabase/types";

import { supabase } from "@/integrations/supabase/client";

import { scanRows } from "@/lib/cursorScan";

import { useAuth } from "@/hooks/use-auth";

import { usePageIntent } from "@/hooks/use-page-intent";

import { readPageIntent } from "@/lib/pageIntent";

import { cn } from "@/lib/utils";

import { NAME_MAX_LENGTH, nameProblem } from "@/lib/visibleName";

import { DESCRIPTION_MAX_LENGTH, lengthProblem } from "@/lib/textLimits";

import { CharCount } from "@/components/ui/char-count";

import { parseFileToText } from "@/lib/fileParsers";

import { isUploadedFile, kbSourceBadge } from "@/lib/kbSourceLabel";

import { Card, CardContent } from "@/components/ui/card";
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

import { Switch } from "@/components/ui/switch";

import { Progress } from "@/components/ui/progress";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

import { Badge } from "@/components/ui/badge";

import { toast } from "sonner";

import { indexNote, stillIndexing, type EmbedOutcome } from "@/lib/kbIndexNote";
import { indexing, indexLine, indexTotal } from "@/lib/kbIndexProgress";
import { useKbIndexJobs } from "@/components/knowledge/useKbIndexJobs";
import {
  embedWarningText,
  fileReadText,
  kbErrorText,
  KB_TRY_AGAIN,
  rejectedFileText,
  sourceErrorText,
} from "@/lib/kbErrorText";

import {
  BookOpen,
  Plus,
  Trash2,
  FileText,
  Database,
  Settings2,
  Layers,
  UploadCloud,
  X,
  Loader2,
  AlertCircle,
  Globe,
  GitBranch,
  RefreshCw,
  Edit3,
  Eye,
  Download,
  Cloud,
  Clock,
  Lock,
  AlertTriangle,
  ArrowLeft,
} from "lucide-react";

import { Link } from "@tanstack/react-router";

import { useServerFn } from "@tanstack/react-start";

import { AddSourceDialog } from "@/components/knowledge/AddSourceDialog";

import { ConnectSourceDialog } from "@/components/knowledge/ConnectSourceDialog";

import { KnowledgeGraphTab } from "@/components/knowledge/KnowledgeGraphTab";

import {
  embedKbDocuments,
  backfillKbEmbeddings,
  kbEmbedProbe,
  kbEmbedStatus,
} from "@/utils/tools/kbEmbed.functions";

import {
  forgetVectors,
  saveKbChunkSettings,
  saveKbRetrievalSettings,
  vectorStoreBrief,
} from "@/utils/vector/vector.functions";

import { formatDistanceToNow } from "date-fns";

import { Slider } from "@/components/ui/slider";

import {
  CHUNK_STRATEGY_CHOICES,
  chunkSettingsJson,
  chunkSettingsProblem,
  DEFAULT_CHUNK_SETTINGS,
  PARENT_TOKENS_MAX,
  PARENT_TOKENS_MIN,
  resolveChunkSettings,
  type ChunkMode,
  type ChunkSettings,
  type ChunkStrategyChoice,
  type RetrievalMode,
  type VectorStoreChoice,
  resolveRetrievalSettings,
} from "@/lib/kbRag";

import { CHUNK_TOKENS_MAX, CHUNK_TOKENS_MIN } from "@/lib/kbChunking";

import { reportFailure } from "@/lib/silentFailureNet";

import { StarButton } from "@/components/StarButton";

import { useRecordOpened } from "@/hooks/use-object-marks";

// Chunks scanned to build the per-document counts. Well past any real
// collection — the point of the ceiling is that an unbounded client scan
// cannot be allowed to grow without one, not that it should ever bite.
const CHUNK_SCAN_MAX = 50_000;

export const Route = createFileRoute("/_authenticated/knowledge")({
  component: KnowledgePage,
  head: () => ({ meta: [{ title: "Knowledge Base — AgentSwarms" }] }),
  // `?new=1` starts a new knowledge base and `?open=<id>` selects one — how
  // search results and the "New" menu link here (src/lib/pageIntent.ts).
  validateSearch: (s: Record<string, unknown>) => readPageIntent(s),
});

type KnowledgeBase = {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  is_sample?: boolean;
  user_id?: string | null;
  /** How it is searched, and under `chunking` how its documents are cut (R684). */
  retrieval_settings?: unknown;
};
type KnowledgeDoc = {
  id: string;
  name: string;
  content: string | null;
  created_at: string;
  metadata?: Json;
  source_id?: string | null;
};
/** The embedding model a document's metadata names, when it names one. */
const embeddingModelOf = (m: Json | undefined): string | null =>
  m && typeof m === "object" && !Array.isArray(m) && typeof m.embedding_model === "string"
    ? m.embedding_model
    : null;
type KbSource = {
  id: string;
  knowledge_base_id: string;
  kind: "manual" | "pdf" | "csv" | "url" | "github" | ConnectorKind | string;
  label: string | null;
  status: "idle" | "syncing" | "ok" | "error" | "embedding_failed" | string;
  config: Record<string, unknown>;
  last_synced_at: string | null;
  error: string | null;
  is_sample: boolean;
  created_at: string;
  sync_schedule: string;
  next_sync_at: string | null;
  access_scope: string;
  last_sync_stats: {
    listed?: number;
    added?: number;
    updated?: number;
    unchanged?: number;
    removed?: number;
    skipped?: { name: string; reason: string }[];
    acl_unavailable?: number;
    /** Not seen, but kept: the listing could not read everything (R371). */
    kept?: number;
    incomplete?: string;
  } | null;
};

type ConnectorKind = "gdrive" | "notion" | "sharepoint" | "dropbox" | "web" | "confluence";
const CONNECTOR_KINDS = new Set<string>([
  "gdrive",
  "notion",
  "sharepoint",
  "dropbox",
  "web",
  "confluence",
]);
const CONNECTOR_LABELS: Record<ConnectorKind, string> = {
  gdrive: "Google Drive",
  notion: "Notion",
  sharepoint: "SharePoint",
  dropbox: "Dropbox",
  web: "Website",
  confluence: "Confluence",
};

// Embedding models, each reached through a provider the user has connected.
// All are truncated to 1536 dims via Matryoshka so they land in the same
// kb_chunks vector space and stay searchable side-by-side. Selecting a
// different model on an existing KB requires a Re-index.
type EmbeddingModelDef = { value: string; label: string; provider: string };
const ALL_EMBEDDING_MODELS: EmbeddingModelDef[] = [
  {
    value: "text-embedding-3-small",
    label: "OpenAI text-embedding-3-small (1536d) — your OpenAI key",
    provider: "openai",
  },
  {
    value: "text-embedding-3-large",
    label: "OpenAI text-embedding-3-large (→1536d) — your OpenAI key",
    provider: "openai",
  },
  {
    value: "openai/text-embedding-3-small",
    label: "OpenAI text-embedding-3-small (1536d) — via OpenRouter",
    provider: "openrouter",
  },
  {
    value: "openai/text-embedding-3-large",
    label: "OpenAI text-embedding-3-large (→1536d) — via OpenRouter",
    provider: "openrouter",
  },
  {
    value: "google/gemini-embedding-001",
    label: "Gemini embedding-001 (→1536d) — via OpenRouter",
    provider: "openrouter",
  },
  {
    value: "qwen/qwen3-embedding-8b",
    label: "Qwen3 embedding 8B (→1536d) — via OpenRouter",
    provider: "openrouter",
  },
];

// Providers whose integrations expose an OpenAI-compatible /embeddings
// endpoint. There is no operator-OpenAI-key option: embeddings come from a
// connected provider, the same place the models do.
// OpenRouter embedding models, every one probed against the live endpoint and
// confirmed to return 1536 dimensions — the width of the pgvector column.
//
// text-embedding-3-small leads deliberately: it is the same vector space the
// built-in OpenAI key produces, so moving a collection between the two does NOT
// invalidate chunks that are already embedded. The others are different spaces
// and selecting one means a re-index.
//
// Two nvidia/* models used to be listed here and both returned 404 "No
// endpoints found". Only add a model to this list after calling /embeddings
// with it: OpenRouter does not expose embedding models in its /models
// catalogue, so a plausible-looking id is not evidence that it exists.
const OPENROUTER_EMBED_MODELS = [
  "openai/text-embedding-3-small",
  "openai/text-embedding-3-large",
  "google/gemini-embedding-001",
  "qwen/qwen3-embedding-8b",
  "qwen/qwen3-embedding-4b",
];

const EMBED_PROVIDERS: { id: string; label: string; models: string[] }[] = [
  {
    id: "openai",
    label: "OpenAI (your integration)",
    models: ["text-embedding-3-small", "text-embedding-3-large"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    models: OPENROUTER_EMBED_MODELS,
  },
  // Notionally alphabetical below; OpenRouter sits high because it is the
  // default when connected (see DEFAULT_EMBED_PROVIDER).
  { id: "gemini", label: "Google Gemini", models: ["gemini-embedding-001"] },
  { id: "ollama", label: "Ollama", models: ["nomic-embed-text", "mxbai-embed-large"] },
  { id: "vllm", label: "vLLM", models: [] },
  { id: "nvidia", label: "NVIDIA NIM", models: ["nvidia/nv-embed-v1"] },
  { id: "qwen", label: "Qwen", models: ["text-embedding-v3"] },
];

/**
 * Preferred embedding provider when the user has it connected.
 *
 * OpenRouter rather than the operator's OpenAI key: it is the provider an
 * instance most likely already has credentials for, and it keeps embedding off
 * the OpenAI quota that chat, doc generation and retrieval otherwise share —
 * a quota that, once exhausted, takes knowledge-base search down with it.
 */
const DEFAULT_EMBED_PROVIDER = "openrouter";

function KnowledgePage() {
  const { user } = useAuth();
  const embedFn = useServerFn(embedKbDocuments);
  const embedStatusFn = useServerFn(kbEmbedStatus);
  const probeFn = useServerFn(kbEmbedProbe);
  const backfillFn = useServerFn(backfillKbEmbeddings);
  const forgetVectorsFn = useServerFn(forgetVectors);
  const storeBriefFn = useServerFn(vectorStoreBrief);
  const saveRetrievalFn = useServerFn(saveKbRetrievalSettings);
  const saveChunkingFn = useServerFn(saveKbChunkSettings);
  const [storeBrief, setStoreBrief] = useState<{
    kind: string;
    external: boolean;
    dims: number;
    externalAvailable: boolean;
  } | null>(null);
  useEffect(() => {
    let live = true;
    void storeBriefFn({ data: {} })
      .then((b) => {
        if (live) setStoreBrief(b);
      })
      // A store read-out that cannot load is a missing line of prose, not a
      // reason to break the settings dialog.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [storeBriefFn]);
  const search = Route.useSearch();
  const [bases, setBases] = useState<KnowledgeBase[]>([]);
  const [selectedBase, setSelectedBase] = useState<KnowledgeBase | null>(null);
  const [docs, setDocs] = useState<KnowledgeDoc[]>([]);
  const [sources, setSources] = useState<KbSource[]>([]);
  // Why a list could not be read. Each is rendered ahead of its empty state:
  // a read that failed is not "No knowledge bases yet".
  const [basesError, setBasesError] = useState<string | null>(null);
  // FOUND IN R192: until the first read landed the list said "No knowledge
  // bases yet." (two seconds and more on a slow read) beside "New Knowledge
  // Base", over an account with a dozen.
  const [basesLoaded, setBasesLoaded] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  // Whether the selected base's lists have been read. FOUND FROM THE UI
  // (R76): the previous base's twelve documents stayed listed under the next
  // base's name for the seven seconds its read spent failing, and the tab
  // kept "Documents (12)" after it had. The lists are cleared the moment a
  // base is picked, say "loading" until its read lands, and a read that
  // comes back for a base no longer selected is dropped.
  const [docsLoaded, setDocsLoaded] = useState(false);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const listReq = useRef(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [docOpen, setDocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addSourceOpen, setAddSourceOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [editingConnector, setEditingConnector] = useState<KbSource | null>(null);
  const [resyncingId, setResyncingId] = useState<string | null>(null);
  const [viewDoc, setViewDoc] = useState<KnowledgeDoc | null>(null);
  // Per-document indexing status, derived from kb_chunks. Map docId → chunk count.
  const [chunkCounts, setChunkCounts] = useState<Map<string, number>>(new Map());
  // Whether those counts are the whole story. False when the scan hit its
  // ceiling or failed — either way the page may not turn them into a verdict
  // about what is indexed, because a document missing from a partial scan
  // looks exactly like a document with no chunks.
  const [chunkCountsWhole, setChunkCountsWhole] = useState(true);
  const basesState = listState({ loaded: basesLoaded, error: basesError, count: bases.length });
  const [kbQuery, setKbQuery] = useState("");
  const shownBases = bases.filter((b) => matches(kbQuery, b.name, b.description));
  const kbColumns: ListColumn<KnowledgeBase>[] = [
    {
      id: "name",
      header: "Name",
      width: "52%",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (base) => (
        <NameCell
          icon={<BookOpen />}
          name={base.name}
          description={base.description}
          link={(children) => (
            <button
              type="button"
              className="min-w-0 truncate text-left"
              aria-label={`Knowledge base ${base.name}`}
              onClick={() => setSelectedBase(base)}
            >
              {children}
            </button>
          )}
        />
      ),
    },
    {
      id: "owner",
      header: "Owner",
      width: "16%",
      hideBelow: "sm",
      cell: (base) => (
        <span className="text-muted-foreground">
          {base.is_sample ? "Sample" : base.user_id === user?.id ? "You" : "Shared with you"}
        </span>
      ),
    },
    {
      id: "created",
      header: "Created",
      width: "7.5rem",
      hideBelow: "md",
      sort: (a, b) => a.created_at.localeCompare(b.created_at),
      cell: (base) => <span className="text-muted-foreground">{ago(base.created_at)}</span>,
    },
  ];
  const docsState = listState({ loaded: docsLoaded, error: docsError, count: docs.length });
  const sourcesState = listState({
    loaded: sourcesLoaded,
    error: sourcesError,
    count: sources.length,
  });
  const [backfilling, setBackfilling] = useState(false);

  // A link here can ask for a new knowledge base or for one to be selected.
  // Selecting waits for the list, so a base that is gone is said to be gone.
  usePageIntent(search, {
    ready: basesLoaded && !basesError,
    noun: "knowledge base",
    onNew: () => setCreateOpen(true),
    onOpen: (id) => {
      const base = bases.find((b) => b.id === id);
      if (!base) return false;
      setSelectedBase(base);
    },
  });
  // A base is only ever selected by choosing it: nothing is picked on load.
  useRecordOpened("knowledge_base", selectedBase?.id ?? null);

  // Create form
  const [newBaseName, setNewBaseName] = useState("");
  const [newBaseDesc, setNewBaseDesc] = useState("");

  // Doc form
  const [docName, setDocName] = useState("");
  const [docContent, setDocContent] = useState("");

  // Vector store settings
  const [embeddingModel, setEmbeddingModel] = useState("text-embedding-3-small");
  const [embedProvider, setEmbedProvider] = useState(DEFAULT_EMBED_PROVIDER);
  // Set once the user picks a provider or a model, so the auto-default stops
  // interfering. R220: only the provider set it, so a model picked under the
  // default provider was put back to that provider's first model whenever the
  // default ran again, which a session refresh made it do.
  const [embedChoiceTouched, setEmbedChoiceTouched] = useState(false);
  const [anyProviderResolvable, setAnyProviderResolvable] = useState<boolean | null>(null);
  // Result of actually calling the provider. The store is vector(1536) and
  // ingest hard-rejects any other width, so "has an embeddings API" is not the
  // same as "works here" — and which models honour the `dimensions` parameter
  // cannot be read off a model id. Measured, not predicted.
  const [probe, setProbe] = useState<{
    ok: boolean;
    dims?: number;
    message?: string;
  } | null>(null);
  const [probing, setProbing] = useState(false);
  const [openrouterAvailable, setOpenrouterAvailable] = useState<boolean | null>(null);
  const [customEmbedModel, setCustomEmbedModel] = useState("");
  // The Chunking tab's form. It opens on what the selected knowledge base
  // saved (R684); `savedChunking` is that saved value, which is what cuts
  // every document added to it.
  const [chunkStrategy, setChunkStrategy] = useState<ChunkStrategyChoice>(
    DEFAULT_CHUNK_SETTINGS.strategy,
  );
  const [chunkSize, setChunkSize] = useState(DEFAULT_CHUNK_SETTINGS.chunkSize);
  const [chunkOverlap, setChunkOverlap] = useState(DEFAULT_CHUNK_SETTINGS.chunkOverlap);
  const [savedChunking, setSavedChunking] = useState<ChunkSettings>(DEFAULT_CHUNK_SETTINGS);
  const [savingChunking, setSavingChunking] = useState(false);
  const [autoEmbed, setAutoEmbed] = useState(true);
  // How a document becomes rows: flat | parent_child | qa. Applied to documents
  // added AFTER the change — existing chunks keep whatever they were built with
  // until they are re-embedded, which the UI says out loud.
  const [chunkMode, setChunkMode] = useState<ChunkMode>(DEFAULT_CHUNK_SETTINGS.mode);
  const [parentChunkSize, setParentChunkSize] = useState(DEFAULT_CHUNK_SETTINGS.parentSize);
  const formChunking: ChunkSettings = {
    mode: chunkMode,
    strategy: chunkStrategy,
    chunkSize,
    chunkOverlap,
    parentSize: parentChunkSize,
  };
  const chunkProblem = chunkSettingsProblem(formChunking);
  const chunkingChanged = (Object.keys(formChunking) as (keyof ChunkSettings)[]).some(
    (k) => formChunking[k] !== savedChunking[k],
  );
  // Retrieval settings belong to the knowledge base, not the document.
  const [retrievalMode, setRetrievalMode] = useState<RetrievalMode>("semantic");
  const [semanticWeight, setSemanticWeight] = useState(0.7);
  const [vectorStoreChoice, setVectorStoreChoice] = useState<VectorStoreChoice>("default");
  // What is on the server, so the dialog can say that a change has to move
  // vectors before it takes effect — the one retrieval setting that is not
  // free to flip.
  const [savedVectorStore, setSavedVectorStore] = useState<VectorStoreChoice>("default");
  const [savingRetrieval, setSavingRetrieval] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  // Connected embedding providers. Starts empty: nothing is available until
  // the user connects it, or the operator's OPENROUTER_API_KEY makes OpenRouter
  // available (reported separately by kbEmbedStatus).
  const [connectedProviders, setConnectedProviders] = useState<Set<string>>(new Set());

  // Multi-file upload state
  const [uploadFiles, setUploadFiles] = useState<{ name: string; content: string; size: number }[]>(
    [],
  );
  // Busy from the first click until the documents are indexed, not just saved:
  // the button used to come back after the insert, and a second click during
  // the embedding added the same document twice. The ref catches a double
  // click that lands before the state update renders.
  const [adding, setAdding] = useState<null | "saving" | "indexing">(null);
  const addingRef = useRef(false);

  // "Usable" means the SERVER can reach it, not that this user added a personal
  // integration. Two providers are backed by operator keys and never appear in
  // connectedProviders; three separate places used to ask this question and
  // answered it differently, which is how the dialog ended up defaulting to
  // OpenRouter while warning that OpenRouter was not connected.
  const providerUsable = useCallback(
    (id: string) =>
      connectedProviders.has(id) || (id === "openrouter" && openrouterAvailable === true),
    [connectedProviders, openrouterAvailable],
  );

  // How much of the selected base is actually searchable semantically.
  //
  // Everything on the Retrieval tab — search mode, the semantic/keyword slider,
  // parent expansion, Q&A pairs — steers vector search, keyword search over
  // chunks, and the fusion between them. All three read kb_chunks. With no
  // chunks, retrieval falls through to a substring scan over whole documents
  // that consults none of those settings.
  //
  // That is not hypothetical here. Measured on this instance: every one of the
  // 17 shipped sample collections has zero chunks, and asking the same question
  // of one at semanticWeight 1.0 and at 0.0 returned byte-identical citations.
  // The panel looked like configuration and was decoration.
  //
  // A document whose indexing is not finished is not counted as indexed, however
  // many of its passages are there: one with 7,808 of 8,400 was.
  const { jobs: indexJobs, reload: followIndexing } = useKbIndexJobs(
    selectedBase?.id ?? null,
    () => {
      if (selectedBase) void loadChunkCounts(selectedBase.id);
    },
  );
  const indexGoing = useMemo(() => indexTotal(indexJobs.values()), [indexJobs]);
  const indexCoverage = useMemo(() => {
    const withContent = docs.filter((d) => (d.content?.trim().length ?? 0) > 0);
    const indexed = withContent.filter(
      (d) => (chunkCounts.get(d.id) ?? 0) > 0 && !indexJobs.has(d.id),
    ).length;
    return { total: withContent.length, indexed };
  }, [docs, chunkCounts, indexJobs]);

  const availableEmbeddingModels = useMemo(
    () =>
      ALL_EMBEDDING_MODELS.filter((m) => providerUsable(m.provider) || m.value === embeddingModel),
    [providerUsable, embeddingModel],
  );
  const embedProviderOptions = EMBED_PROVIDERS.filter((p) => providerUsable(p.id));

  // Default to OpenRouter when it is available: it is the provider most
  // instances already have a key for, so embedding works without connecting a
  // second account. Falls back to any other connected embedding-capable
  // integration. Only ever moves off an untouched default — once the user picks
  // a provider or model themselves, `embedChoiceTouched` stops this from
  // overriding it.
  useEffect(() => {
    if (embedChoiceTouched) return;
    // Mirrors resolveEmbedTarget on the server: a connected OpenRouter
    // integration, then the operator's OpenRouter key, then any other connected
    // provider. If this order disagreed with the server's, the dialog would
    // name one provider while ingest quietly used another — and the stamp on
    // each document would be the only evidence.
    const preferred =
      EMBED_PROVIDERS.find(
        (p) => p.id === DEFAULT_EMBED_PROVIDER && connectedProviders.has(p.id),
      ) ??
      (openrouterAvailable === true
        ? EMBED_PROVIDERS.find((p) => p.id === DEFAULT_EMBED_PROVIDER)
        : undefined) ??
      EMBED_PROVIDERS.find((p) => connectedProviders.has(p.id));
    if (preferred) {
      setEmbedProvider(preferred.id);
      if (preferred.models[0]) setEmbeddingModel(preferred.models[0]);
    }
  }, [anyProviderResolvable, openrouterAvailable, connectedProviders, embedChoiceTouched]);
  const embedModelSuggestions = EMBED_PROVIDERS.find((p) => p.id === embedProvider)?.models ?? [];
  const effectiveEmbedModel = customEmbedModel.trim() || embeddingModel;
  const currentEmbeddingDef = ALL_EMBEDDING_MODELS.find((m) => m.value === embeddingModel);
  const isEmbeddingProviderConnected = currentEmbeddingDef
    ? providerUsable(currentEmbeddingDef.provider)
    : true;

  useEffect(() => {
    loadBases();
    loadConnectedProviders();
    embedStatusFn({})
      .then((r) => {
        setAnyProviderResolvable(r.anyProviderResolvable);
        setOpenrouterAvailable(r.openrouterAvailable);
      })
      .catch(() => setAnyProviderResolvable(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (selectedBase) {
      // The previous base's rows are not this base's (R76).
      listReq.current += 1;
      setDocs([]);
      setSources([]);
      setChunkCounts(new Map());
      setDocsError(null);
      setSourcesError(null);
      setDocsLoaded(false);
      setSourcesLoaded(false);
      loadDocs(selectedBase.id);
      loadSources(selectedBase.id);
    }
    // a load per selected
    // base; the loaders are recreated each render and are not a reason to reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBase]);

  async function loadConnectedProviders() {
    if (!user) return;
    const connected = new Set<string>();
    const { data: integ } = await supabase
      .from("integrations")
      .select("provider, type, is_active")
      .eq("type", "llm_provider")
      .eq("is_active", true);
    integ?.forEach((row) => row.provider && connected.add(row.provider));
    const { data: creds } = await supabase
      .from("provider_credentials")
      .select("provider, is_active")
      .eq("is_active", true);
    creds?.forEach((row) => row.provider && connected.add(row.provider));
    setConnectedProviders(connected);
  }

  // R220: keyed on the user's id, not the user object, which is new on every
  // session refresh: each refresh reloaded the providers into a new Set and
  // ran the embedding default above again.
  const userId = user?.id;
  useEffect(() => {
    if (userId) loadConnectedProviders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // The dialog must open showing what this KB actually does. Leaving the
  // controls on their defaults would tell a user with hybrid enabled that they
  // are on semantic, and the first save would then silently undo their setting.
  useEffect(() => {
    if (!selectedBase) return;
    const r = resolveRetrievalSettings(
      (selectedBase as { retrieval_settings?: unknown }).retrieval_settings,
    );
    setRetrievalMode(r.mode);
    // resolveRetrievalSettings pins the weight to 1/0 outside hybrid mode; the
    // slider only means something in hybrid, so keep a usable value otherwise.
    setSemanticWeight(r.mode === "hybrid" ? r.semanticWeight : 0.7);
    setVectorStoreChoice(r.vectorStore);
    setSavedVectorStore(r.vectorStore);
    // The same for chunking: the form opens on what this base saved (R684).
    const c = resolveChunkSettings(
      (selectedBase as { retrieval_settings?: { chunking?: unknown } | null }).retrieval_settings
        ?.chunking,
    );
    setSavedChunking(c);
    setChunkMode(c.mode);
    setChunkStrategy(c.strategy);
    setChunkSize(c.chunkSize);
    setChunkOverlap(c.chunkOverlap);
    setParentChunkSize(c.parentSize);
  }, [selectedBase]);

  async function loadBases() {
    const { data, error } = await supabase
      .from("knowledge_bases")
      .select("*")
      .order("created_at", { ascending: false });
    // The database's own text was the page's message. It goes to the console;
    // the page says what happened in words.
    if (error) console.warn("The knowledge bases could not be loaded", error);
    setBasesError(error ? kbErrorText(error) : null);
    if (data) setBases(data);
    setBasesLoaded(true);
  }

  /**
   * Save the Chunking tab onto the selected knowledge base (R684). True when
   * the saved settings now match the form.
   */
  async function saveChunking(): Promise<boolean> {
    if (!selectedBase || chunkProblem) return false;
    setSavingChunking(true);
    try {
      const r = await saveChunkingFn({
        data: { knowledgeBaseId: selectedBase.id, ...formChunking },
      });
      if (!r.ok) {
        toast.error(`Chunking was not saved. ${kbErrorText(r.error)}`);
        return false;
      }
      const saved = { ...formChunking };
      setSavedChunking(saved);
      // The list keeps the saved value too, so choosing this base again opens
      // on it. selectedBase itself is left as it is: replacing it would reset
      // any retrieval change not saved yet.
      const id = selectedBase.id;
      setBases((bs) =>
        bs.map((b) => {
          if (b.id !== id) return b;
          const rs =
            b.retrieval_settings && typeof b.retrieval_settings === "object"
              ? (b.retrieval_settings as Record<string, unknown>)
              : {};
          return { ...b, retrieval_settings: { ...rs, chunking: chunkSettingsJson(saved) } };
        }),
      );
      toast.success(`Chunking saved for “${selectedBase.name}”`);
      return true;
    } catch (err) {
      console.error("Chunking was not saved", err);
      toast.error(`Chunking was not saved. ${kbErrorText(err)}`);
      return false;
    } finally {
      setSavingChunking(false);
    }
  }

  async function reindexWithCurrentSettings() {
    if (!selectedBase) return;
    // Re-index with what is saved, so the knowledge base and its chunks agree.
    if (chunkingChanged && !(await saveChunking())) return;
    setReindexing(true);
    const t = toast.loading("Re-indexing with the current chunking settings\u2026");
    try {
      const r = await backfillFn({
        data: {
          knowledgeBaseId: selectedBase.id,
          limit: 100,
          provider: embedProvider,
          model: effectiveEmbedModel,
          // force, because every document in this KB already has chunks — that
          // is exactly the case a mode change needs to rebuild.
          force: true,
          chunkSettings: {
            mode: chunkMode,
            strategy: chunkStrategy,
            chunkSize: chunkSize,
            chunkOverlap: chunkOverlap,
            parentSize: parentChunkSize,
          },
        },
      });
      if (r.skipped) {
        toast.error("Embeddings are unavailable on this workspace.", { id: t });
      } else if (r.error) {
        toast.error(`The re-index did not finish. ${r.error}`, { id: t });
      } else if (r.running > 0) {
        toast.success("Re-indexing in the background. The Documents tab shows how far it is.", {
          id: t,
        });
      } else if (r.documentsProcessed === 0) {
        toast.success("Nothing to re-index.", { id: t });
      } else {
        toast.success(
          `Re-indexed ${r.documentsProcessed} document(s) into ${r.chunksInserted} chunks.`,
          { id: t },
        );
      }
      // Q&A generation can fail per document without failing the run. Saying so
      // matters: the alternative is a knowledge base that quietly disagrees
      // with the mode shown in this dialog.
      for (const w of r.warnings ?? []) toast.warning(embedWarningText(w));
      followIndexing();
      await loadChunkCounts(selectedBase.id);
    } catch (err) {
      console.error("The re-index did not finish", err);
      toast.error(`The re-index did not finish. ${kbErrorText(err)}`, { id: t });
    } finally {
      setReindexing(false);
    }
  }

  async function saveRetrievalSettings() {
    if (!selectedBase) return;
    setSavingRetrieval(true);
    // Through the server rather than a direct update: changing the index means
    // moving the vectors that are already written, and a browser cannot do
    // that. Mode and weighting go the same way so there is one saved shape.
    try {
      const r = await saveRetrievalFn({
        data: {
          knowledgeBaseId: selectedBase.id,
          mode: retrievalMode,
          semanticWeight,
          vectorStore: vectorStoreChoice,
        },
      });
      if (!r.ok) {
        toast.error(`Retrieval settings were not saved. ${kbErrorText(r.error)}`);
        return;
      }
      setSavedVectorStore(vectorStoreChoice);
      toast.success(
        r.movedTo
          ? `Retrieval settings saved \u2014 ${r.moved.toLocaleString()} vector(s) moved into ${r.movedTo}`
          : "Retrieval settings saved",
      );
      loadBases();
    } catch (err) {
      console.error("Retrieval settings were not saved", err);
      toast.error(`Retrieval settings were not saved. ${kbErrorText(err)}`);
    } finally {
      setSavingRetrieval(false);
    }
  }

  async function loadDocs(kbId: string) {
    const req = listReq.current;
    const { data, error } = await supabase
      .from("knowledge_documents")
      .select("*")
      .eq("knowledge_base_id", kbId)
      .order("created_at", { ascending: false });
    if (req !== listReq.current) return; // another base was picked meanwhile
    if (error) console.warn("The documents could not be loaded", error);
    setDocsError(error ? kbErrorText(error) : null);
    if (data) setDocs(data as KnowledgeDoc[]);
    setDocsLoaded(true);
    await loadChunkCounts(kbId);
  }

  async function loadChunkCounts(kbId: string) {
    // This was an unbounded `.select("document_id")`, which PostgREST answers
    // with at most `db-max-rows` — 1,000 on a default Supabase project — and
    // supabase-js hands back the short page with no error. Chunks are the
    // numerous thing here: one modest document set passes a thousand of them,
    // and every document whose chunks landed past the cut then showed an amber
    // "Pending embedding" badge while being fully indexed, and was counted as
    // missing by "Indexed N/M" and by "Embed X pending".
    //
    // Cursor paging rather than `.range()` on purpose: offset paging that stops
    // at the first short page is wrong whenever the server's cap is smaller
    // than the page it was asked for, which is the assumption that produced the
    // bug in the first place.
    try {
      const scan = await scanRows<{ id: string; document_id: string }>(
        async (after, pageSize) => {
          let q = supabase
            .from("kb_chunks")
            .select("id, document_id")
            .eq("knowledge_base_id", kbId)
            .order("id", { ascending: true })
            .limit(pageSize);
          if (after) q = q.gt("id", after);
          const { data: rows, error } = await q;
          if (error) throw new Error(error.message);
          return (rows ?? []) as { id: string; document_id: string }[];
        },
        (r) => r.id,
        { maxRows: CHUNK_SCAN_MAX },
      );
      const counts = new Map<string, number>();
      scan.rows.forEach((r) => counts.set(r.document_id, (counts.get(r.document_id) ?? 0) + 1));
      setChunkCounts(counts);
      setChunkCountsWhole(scan.complete);
    } catch {
      // A scan that failed knows nothing, which is not the same as knowing
      // there are no chunks. Say nothing rather than saying zero.
      setChunkCounts(new Map());
      setChunkCountsWhole(false);
    }
  }

  async function loadSources(kbId: string) {
    const req = listReq.current;
    // Explicit columns — the row also carries encrypted connector credentials,
    // which have no business in a browser even ciphertext-form.
    const { data, error } = await supabase
      .from("kb_sources")
      .select(
        "id, knowledge_base_id, kind, label, status, config, last_synced_at, error, is_sample, created_at, sync_schedule, next_sync_at, access_scope, last_sync_stats",
      )
      .eq("knowledge_base_id", kbId)
      .order("created_at", { ascending: false });
    if (req !== listReq.current) return; // another base was picked meanwhile
    if (error) console.warn("The sources could not be loaded", error);
    setSourcesError(error ? kbErrorText(error) : null);
    if (data) setSources(data as KbSource[]);
    setSourcesLoaded(true);
  }

  // Re-sync a URL or GitHub source via the same ingest endpoint with the
  // existing source_id, so it replaces the stored docs in place. Connector
  // sources (Drive/Notion/SharePoint/Dropbox) go through the sync engine,
  // which skips unchanged items instead of replacing everything.
  async function resyncSource(src: KbSource) {
    if (CONNECTOR_KINDS.has(src.kind)) {
      setResyncingId(src.id);
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        const res = await fetch("/api/kb/sources/sync", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ source_id: src.id }),
        });
        const json = await res.json().catch(() => ({}));
        // The route's text, or "Sync failed (500)", was the toast. What the
        // sync recorded goes to the console; the toast says it in words.
        if (json.error) console.warn("The source sync reported", json.error);
        if (!res.ok && res.status !== 207) {
          toast.error(
            `The sync did not finish. ${json.error ? sourceErrorText(json.error) : KB_TRY_AGAIN}`,
          );
        } else {
          const s = json.stats ?? {};
          toast.success(
            `Synced — ${s.added ?? 0} added, ${s.updated ?? 0} updated, ` +
              `${s.unchanged ?? 0} unchanged, ${s.removed ?? 0} removed` +
              (json.error ? `. ${sourceErrorText(json.error)}` : ""),
          );
        }
        if (selectedBase) {
          loadDocs(selectedBase.id);
          loadSources(selectedBase.id);
        }
      } catch (e) {
        reportFailure("sync the source", e);
      } finally {
        setResyncingId(null);
      }
      return;
    }
    if (src.kind !== "url" && src.kind !== "github") {
      toast.error("Only URL, GitHub and connector sources can be re-synced");
      return;
    }
    setResyncingId(src.id);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const cfg = src.config as { url?: string; repo?: string; branch?: string; globs?: string[] };
      const endpoint = src.kind === "url" ? "/api/kb/ingest-url" : "/api/kb/ingest-github";
      const body =
        src.kind === "url"
          ? {
              knowledge_base_id: src.knowledge_base_id,
              source_id: src.id,
              url: cfg.url,
              label: src.label || undefined,
            }
          : {
              knowledge_base_id: src.knowledge_base_id,
              source_id: src.id,
              repo: cfg.repo,
              branch: cfg.branch || undefined,
              globs: cfg.globs,
            };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error) console.warn("The source re-sync reported", json.error);
        toast.error(
          `The re-sync did not finish. ${json.error ? sourceErrorText(json.error) : KB_TRY_AGAIN}`,
        );
      } else {
        toast.success(
          `Re-synced — ${json.documents ?? 1} document${json.documents === 1 ? "" : "s"}`,
        );
        if (selectedBase) {
          loadDocs(selectedBase.id);
          loadSources(selectedBase.id);
        }
      }
    } catch (e) {
      reportFailure("re-sync the source", e);
    } finally {
      setResyncingId(null);
    }
  }

  async function deleteSource(src: KbSource) {
    if (src.is_sample) {
      toast.error("Sample sources can't be removed");
      return;
    }
    // Removing a source CASCADES its documents — every page crawled or synced
    // from it, and their chunks and vectors. The guard added for deleteBase
    // sat right next to this one while this deleted more on a single click.
    if (
      !(await confirmAsk({
        title: `Remove "${src.label ?? src.kind}"?`,
        body: "Every document synced from it goes too, with their chunks and embeddings. Retrieval stops using them at once. This cannot be undone.",
        actionLabel: "Remove source",
      }))
    )
      return;
    // Vectors first, while the rows that prove ownership still exist. On the
    // default pgvector store this is a no-op — the vector is a column on the
    // chunk and the cascade takes it.
    await forgetVectorsFn({ data: { sourceIds: [src.id] } }).catch(() => {});
    // FOUND FROM THE UI (R68). The documents delete here, and the base and
    // document deletes below, dropped their error and said "Deleted" over a
    // row that was still there. Each keeps its error now — and says what the
    // forget above means: the embeddings are gone, the row is not.
    const { error: docsError } = await supabase
      .from("knowledge_documents")
      .delete()
      .eq("source_id", src.id);
    if (docsError) {
      console.warn("The source's documents were not removed", docsError);
      toast.error("Could not remove the source's documents", {
        description: `${kbErrorText(docsError)} Their embeddings were already removed — re-index the knowledge base to restore retrieval.`,
      });
      return;
    }
    const { error } = await supabase.from("kb_sources").delete().eq("id", src.id);
    if (error) {
      console.warn("The source was not removed", error);
      toast.error("Could not remove the source", { description: kbErrorText(error) });
      return;
    }
    toast.success("Source removed");
    if (selectedBase) {
      loadDocs(selectedBase.id);
      loadSources(selectedBase.id);
    }
  }

  async function createBase() {
    if (!user) return;
    // The button stops a blank name; the length is checked here too, for a
    // pasted name the input's maxLength does not get to see.
    const formError =
      nameProblem(newBaseName, "knowledge base") ??
      lengthProblem(newBaseDesc, DESCRIPTION_MAX_LENGTH, "description");
    if (formError) {
      toast.error(formError);
      return;
    }
    const { error } = await supabase.from("knowledge_bases").insert({
      user_id: user.id,
      name: newBaseName,
      description: newBaseDesc || null,
    });
    if (error) {
      console.warn("The knowledge base was not created", error);
      toast.error(`The knowledge base was not created. ${kbErrorText(error)}`);
      return;
    }
    toast.success("Knowledge base created");
    setCreateOpen(false);
    setNewBaseName("");
    setNewBaseDesc("");
    loadBases();
  }

  async function deleteBase(id: string) {
    const target = bases.find((b) => b.id === id);
    if (target?.is_sample) {
      toast.error("Sample knowledge bases can't be deleted");
      return;
    }
    // FOUND FROM THE UI. This deleted a knowledge base -- every document,
    // chunk and connected source in it -- on one click, with no question
    // asked. The native-dialog sweep could not see it: it hunts confirm()
    // calls that exist, not confirmations that never did.
    const name = target?.name ?? "this knowledge base";
    if (
      !(await confirmAsk({
        title: `Delete "${name}"?`,
        body: "Every document, chunk and connected source in it is removed. Agents wired to it lose their knowledge. This cannot be undone.",
        actionLabel: "Delete knowledge base",
      }))
    )
      return;
    await forgetVectorsFn({ data: { knowledgeBaseIds: [id] } }).catch(() => {});
    const { error } = await supabase.from("knowledge_bases").delete().eq("id", id);
    if (error) {
      console.warn("The knowledge base was not deleted", error);
      toast.error("Could not delete the knowledge base", {
        description: `${kbErrorText(error)} Its embeddings were already removed — re-index it to restore retrieval.`,
      });
      return;
    }
    if (selectedBase?.id === id) {
      setSelectedBase(null);
      setDocs([]);
    }
    toast.success("Deleted");
    loadBases();
  }

  async function addDoc() {
    if (!user || !selectedBase) return;
    const meta = {
      embedding_model: effectiveEmbedModel,
      embedding_provider: embedProvider,
      auto_embed: autoEmbed,
      // How it is cut is not stamped here: the knowledge base's saved chunking
      // applies, the same as for a URL, GitHub or a sync (R684).
    };

    // Combined: paste + uploaded files
    const rows: TablesInsert<"knowledge_documents">[] = [];
    if (docName.trim() && docContent.trim()) {
      rows.push({
        user_id: user.id,
        knowledge_base_id: selectedBase.id,
        name: docName,
        content: docContent,
        metadata: meta,
      });
    }
    uploadFiles.forEach((f) => {
      rows.push({
        user_id: user.id,
        knowledge_base_id: selectedBase.id,
        name: f.name,
        content: f.content,
        metadata: { ...meta, source: "upload", size_bytes: f.size },
      });
    });

    if (rows.length === 0) {
      toast.error("Add some content or upload at least one file");
      return;
    }

    if (addingRef.current) return;
    addingRef.current = true;
    setAdding("saving");
    try {
      const { data: inserted, error } = await supabase
        .from("knowledge_documents")
        .insert(rows)
        .select("id");
      if (error) {
        console.warn("The documents were not added", error);
        toast.error(`The documents were not added. ${kbErrorText(error)}`);
        return;
      }
      const insertedIds = (inserted ?? []).map((r) => r.id);
      // Say why a document was saved but not indexed — a budget refusal, a
      // provider error, no embedding key — as the Add Source dialog does (R208).
      // This path only logged it, so the page said "added" over "Pending
      // embedding" and nothing explained the difference.
      let note: string | null = null;
      let going: string | null = null;
      if (insertedIds.length > 0) {
        setAdding("indexing");
        let outcome: EmbedOutcome;
        try {
          outcome = {
            ok: await embedFn({
              data: {
                documentIds: insertedIds,
                provider: embedProvider,
                model: effectiveEmbedModel,
              },
            }),
          };
        } catch (err) {
          outcome = { error: err };
        }
        note = indexNote(outcome);
        going = stillIndexing(outcome);
      }
      const added = `${rows.length} document${rows.length === 1 ? "" : "s"} added`;
      if (note) toast.warning(`${added}, not fully indexed`, { description: note });
      else if (going) toast.success(added, { description: going });
      else toast.success(added);
      setDocOpen(false);
      setDocName("");
      setDocContent("");
      setUploadFiles([]);
      loadDocs(selectedBase.id);
      followIndexing();
    } catch (e) {
      // The insert or the request itself threw (the connection dropped, say):
      // say so, rather than leaving a button that stopped spinning.
      reportFailure("add the documents", e);
    } finally {
      addingRef.current = false;
      setAdding(null);
    }
  }

  const onDropFiles = useCallback((accepted: File[], rejected: FileRejection[]) => {
    if (rejected && rejected.length > 0) {
      rejected.forEach((r) => toast.error(rejectedFileText(r.file?.name || "A file", r.errors)));
    }
    accepted.forEach(async (file) => {
      if (file.size > 50 * 1024 * 1024) {
        toast.error(`${file.name} exceeds 50MB limit`);
        return;
      }
      try {
        const text = await parseFileToText(file);
        if (!text || !text.trim()) {
          toast.error(`${file.name}: no extractable text found`);
          return;
        }
        setUploadFiles((prev) => [...prev, { name: file.name, content: text, size: file.size }]);
      } catch (err) {
        console.warn(`${file.name} could not be read`, err);
        toast.error(`${file.name} could not be read. ${fileReadText(err)}`);
      }
    });
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: onDropFiles,
    // Validate by extension via a custom validator. Browsers report inconsistent
    // MIME types for many doc formats, so extension-based matching is safer.
    validator: (file: File) => {
      const allowed = [
        ".txt",
        ".md",
        ".markdown",
        ".csv",
        ".tsv",
        ".log",
        ".html",
        ".htm",
        ".xml",
        ".yaml",
        ".yml",
        ".json",
        ".rtf",
        ".pdf",
        ".docx",
      ];
      const lower = file.name.toLowerCase();
      const ok = allowed.some((ext) => lower.endsWith(ext));
      return ok
        ? null
        : {
            code: "file-invalid-type",
            message: `Unsupported extension. Allowed: ${allowed.join(", ")}`,
          };
    },
    multiple: true,
    maxSize: 50 * 1024 * 1024,
  } as unknown as Parameters<typeof useDropzone>[0]);

  async function deleteDoc(id: string) {
    const doc = docs.find((d) => d.id === id);
    if (
      !(await confirmAsk({
        title: `Delete "${doc?.name ?? "this document"}"?`,
        body: "Its chunks and embeddings go with it, so answers stop citing it. This cannot be undone.",
        actionLabel: "Delete document",
      }))
    )
      return;
    await forgetVectorsFn({ data: { documentIds: [id] } }).catch(() => {});
    const { error } = await supabase.from("knowledge_documents").delete().eq("id", id);
    if (error) {
      console.warn("The document was not deleted", error);
      toast.error("Could not delete the document", {
        description: `${kbErrorText(error)} Its embeddings were already removed — re-index the knowledge base to restore retrieval.`,
      });
      return;
    }
    if (selectedBase) loadDocs(selectedBase.id);
    toast.success("Document deleted");
  }

  function downloadDoc(doc: KnowledgeDoc) {
    const content = doc.content ?? "";
    // Pick an extension based on the original filename if it already has one,
    // otherwise default to .txt so it opens cleanly anywhere.
    const hasExt = /\.[a-z0-9]{1,8}$/i.test(doc.name);
    const filename = hasExt ? doc.name : `${doc.name || "document"}.txt`;
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /**
   * Index / re-index the selected collection.
   *
   * Lifted out of the owner-only action row. A sample collection is read-only
   * in the sense that matters — you cannot add, edit or delete its documents —
   * but indexing is not a content change, and hiding this button was the last
   * of four reasons no sample could ever be searched semantically.
   *
   * Shown for collections you own and for samples. NOT shown for a collection
   * shared with you by someone else: those chunks belong to its owner and the
   * kb_chunks insert policy refuses them, so the button would only ever fail.
   */
  async function runIndex(force: boolean) {
    if (!selectedBase) return;
    const pending = docs.filter(
      (d) => (d.content?.trim().length ?? 0) > 0 && (!chunkCounts.has(d.id) || indexJobs.has(d.id)),
    ).length;
    setBackfilling(true);
    const t = toast.loading(
      force
        ? `Re-indexing ${docs.length} document${docs.length === 1 ? "" : "s"}…`
        : pending > 0
          ? `Embedding ${pending} pending document${pending === 1 ? "" : "s"}…`
          : "Checking for pending documents…",
    );
    try {
      const r = await backfillFn({
        data: {
          knowledgeBaseId: selectedBase.id,
          limit: 100,
          provider: embedProvider,
          model: effectiveEmbedModel,
          ...(force ? { force: true } : {}),
        },
      });
      if (r.skipped) toast.error("Embeddings are unavailable on this workspace.", { id: t });
      else if (r.error) toast.error(`Indexing did not finish. ${r.error}`, { id: t });
      else if (r.running > 0)
        toast.success("Indexing in the background. You can leave this page.", { id: t });
      else if (r.documentsProcessed === 0)
        toast.success("All documents are already indexed.", { id: t });
      else
        toast.success(
          `Indexed ${r.documentsProcessed} document(s) into ${r.chunksInserted} chunks.`,
          { id: t },
        );
      followIndexing();
      await loadChunkCounts(selectedBase.id);
    } catch (err) {
      console.error("Indexing did not finish", err);
      toast.error(`Indexing did not finish. ${kbErrorText(err)}`, { id: t });
    } finally {
      setBackfilling(false);
    }
  }

  /** One document whose indexing stopped: on from the passages it has stored. */
  async function retryIndexing(documentId: string) {
    try {
      const outcome: EmbedOutcome = { ok: await embedFn({ data: { documentIds: [documentId] } }) };
      const note = indexNote(outcome);
      if (note) toast.warning("Not fully indexed", { description: note });
      followIndexing();
      if (selectedBase) await loadChunkCounts(selectedBase.id);
    } catch (e) {
      reportFailure("index the document", e);
    }
  }

  // Nothing with content means nothing to index — an "Index 0 documents"
  // button is an action that cannot do anything.
  const canIndexSelected =
    !!selectedBase &&
    indexCoverage.total > 0 &&
    (selectedBase.is_sample || selectedBase.user_id === user?.id);

  const indexButton = canIndexSelected ? (
    <Button
      size="sm"
      variant="outline"
      disabled={backfilling || !!indexGoing}
      // Forcing is a full RE-index of everything. Deciding to do that from
      // counts that may be a prefix is how a partial scan turns into a bill.
      onClick={() =>
        void runIndex(chunkCountsWhole && indexCoverage.indexed >= indexCoverage.total)
      }
    >
      {backfilling || indexGoing ? (
        <Loader2 className="h-3 w-3 mr-1 animate-spin" />
      ) : (
        <RefreshCw className="h-3 w-3 mr-1" />
      )}
      {indexGoing
        ? "Indexing…"
        : !chunkCountsWhole
          ? "Index pending documents"
          : indexCoverage.indexed === 0
            ? `Index ${indexCoverage.total} document${indexCoverage.total === 1 ? "" : "s"}`
            : indexCoverage.indexed < indexCoverage.total
              ? `Embed ${indexCoverage.total - indexCoverage.indexed} pending`
              : "Re-index"}
    </Button>
  ) : null;

  return (
    <div className="flex">
      <div className="min-w-0 flex-1 space-y-6 p-6">
        <PageHeader
          title="Knowledge Base"
          description="The documents your agents look things up in. Add sources here, then attach a knowledge base to an agent."
          actions={
            <>
              <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
                <DialogTrigger asChild>
                  <Button variant="outline">
                    <Settings2 className="h-4 w-4 mr-2" /> RAG settings
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>RAG pipeline settings</DialogTitle>
                  </DialogHeader>
                  <Tabs defaultValue="vectorstore">
                    <TabsList className="w-full">
                      <TabsTrigger value="vectorstore" className="flex-1">
                        Vector store
                      </TabsTrigger>
                      <TabsTrigger value="embedding" className="flex-1">
                        Embedding
                      </TabsTrigger>
                      <TabsTrigger value="chunking" className="flex-1">
                        Chunking
                      </TabsTrigger>
                      <TabsTrigger value="retrieval" className="flex-1">
                        Retrieval
                      </TabsTrigger>
                    </TabsList>

                    {/*
                     * READ-ONLY, and that is the honest shape.
                     *
                     * This tab used to be a "Vector Store Provider" dropdown
                     * with one option, backed by a `useState` nothing read and
                     * nothing saved — a control that looked like a choice and
                     * was not one. Where vectors are searched is a deployment
                     * setting (VECTOR_STORE / QDRANT_URL), not a per-collection
                     * one: splitting it per collection would put one knowledge
                     * base's vectors in Postgres and another's in Qdrant, and a
                     * switch would strand half of one in each.
                     *
                     * So it says which store this deployment uses, and where to
                     * change it. Nothing here is sensitive — no endpoint, no
                     * counts, no key — because any collection owner can open it.
                     */}
                    <TabsContent value="vectorstore" className="space-y-4 mt-4">
                      <div className="rounded-lg border border-border/60 p-3 space-y-2">
                        <div className="flex items-center gap-2">
                          <Database className="h-4 w-4 text-muted-foreground" />
                          <span className="text-sm font-medium">
                            {storeBrief?.external
                              ? `Searched in ${storeBrief.kind}`
                              : "Searched in Postgres (pgvector)"}
                          </span>
                          <Badge variant="secondary" className="text-[10px]">
                            {storeBrief ? `${storeBrief.dims} dimensions` : "…"}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {storeBrief?.external ? (
                            <>
                              Embeddings are searched in an external{" "}
                              <strong>{storeBrief.kind}</strong> store. It holds vectors and two
                              ids; the chunk text, the parent passages and who may read them stay in
                              Postgres, so keyword search is unaffected and the index can always be
                              rebuilt.
                            </>
                          ) : (
                            <>
                              Embeddings live in <strong>Postgres</strong>, in the same rows as the
                              chunks they belong to. One thing to run, one thing to back up, and the
                              permission check is the row-level security already protecting those
                              rows.
                            </>
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          This applies to <strong>every</strong> collection — it is set once for the
                          deployment, not per knowledge base, because one collection&apos;s vectors
                          living somewhere else from another&apos;s is a way to strand half of each.
                          An operator changes it in{" "}
                          <strong>Admin → Developer runtime → AI services</strong>, which also shows
                          whether the store is answering and can re-index it.
                        </p>
                        <p className="text-xs text-muted-foreground">
                          What you set on the other tabs — chunking, the embedding model, retrieval
                          mode — applies wherever the vectors are searched.
                        </p>
                      </div>
                    </TabsContent>

                    <TabsContent value="embedding" className="space-y-4 mt-4">
                      <div className="space-y-2">
                        <Label>Embedding provider</Label>
                        <Select
                          value={embedProvider}
                          onValueChange={(v) => {
                            setEmbedProvider(v);
                            setEmbedChoiceTouched(true);
                            setCustomEmbedModel("");
                            setProbe(null);
                            const first = EMBED_PROVIDERS.find((p) => p.id === v)?.models[0];
                            if (first) setEmbeddingModel(first);
                          }}
                        >
                          <SelectTrigger aria-label="Embedding provider">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {embedProviderOptions.map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {anyProviderResolvable === false && (
                          <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive">
                            <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                            <span>
                              No connected provider can embed, so documents are saved with keyword
                              search only. Connect one with an embeddings API under Integrations.
                            </span>
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={probing || !embedProvider}
                            onClick={async () => {
                              setProbing(true);
                              setProbe(null);
                              try {
                                const r = await probeFn({
                                  data: {
                                    provider: embedProvider,
                                    model: effectiveEmbedModel || undefined,
                                  },
                                });
                                setProbe(r);
                              } catch (e) {
                                console.error("The embedding test did not run", e);
                                setProbe({ ok: false, message: kbErrorText(e) });
                              } finally {
                                setProbing(false);
                              }
                            }}
                          >
                            {probing ? "Testing…" : "Test embedding"}
                          </Button>
                          {probe?.ok && (
                            <span className="text-xs text-emerald-600 dark:text-emerald-400">
                              Works — {probe.dims} dimensions
                            </span>
                          )}
                        </div>
                        {probe && !probe.ok && (
                          <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive">
                            <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                            <span>{probe.message}</span>
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground">
                          Only providers with an embeddings API are listed. Chat-only providers
                          (e.g. Anthropic, Grok, Groq) can't embed documents — connect OpenRouter,
                          OpenAI, Gemini, Ollama, vLLM, NVIDIA or Qwen under{" "}
                          <Link to="/integrations" className="text-primary underline">
                            Integrations
                          </Link>{" "}
                          to see them here.
                        </p>
                        <Label className="pt-1">Embedding model</Label>
                        {embedModelSuggestions.length > 0 && (
                          <Select
                            value={
                              customEmbedModel
                                ? "__custom__"
                                : embedModelSuggestions.includes(embeddingModel)
                                  ? embeddingModel
                                  : "__custom__"
                            }
                            onValueChange={(v) => {
                              setEmbedChoiceTouched(true);
                              if (v === "__custom__") setCustomEmbedModel(embeddingModel);
                              else {
                                setEmbeddingModel(v);
                                setCustomEmbedModel("");
                              }
                            }}
                          >
                            <SelectTrigger aria-label="Embedding model">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {embedModelSuggestions.map((m) => (
                                <SelectItem key={m} value={m}>
                                  {m}
                                </SelectItem>
                              ))}
                              <SelectItem value="__custom__">Custom model name…</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                        {(customEmbedModel !== "" || embedModelSuggestions.length === 0) && (
                          <Input
                            aria-label={
                              embedModelSuggestions.length > 0
                                ? "Custom model name"
                                : "Embedding model"
                            }
                            value={customEmbedModel}
                            onChange={(e) => setCustomEmbedModel(e.target.value)}
                            placeholder="Model name, e.g. text-embedding-3-small"
                          />
                        )}
                        <p className="text-xs text-muted-foreground">
                          Custom models must return 1536-dim vectors (or support dimension
                          truncation) to match the pgvector column — mismatches are rejected with a
                          clear error.
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Only models from connected providers are listed.{" "}
                          <Link to="/integrations" className="text-primary underline">
                            Connect more providers
                          </Link>
                          .
                        </p>
                        {!isEmbeddingProviderConnected && (
                          <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive">
                            <AlertCircle className="h-3 w-3 mt-0.5 shrink-0" />
                            <span>
                              The selected model's provider is not connected. Connect it before
                              embedding.
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-between">
                        <div>
                          <Label>Auto-embed on upload</Label>
                          <p className="text-xs text-muted-foreground">
                            Automatically generate embeddings when documents are added
                          </p>
                        </div>
                        <Switch
                          aria-label="Auto-embed on upload"
                          checked={autoEmbed}
                          onCheckedChange={setAutoEmbed}
                        />
                      </div>
                    </TabsContent>

                    <TabsContent value="chunking" className="space-y-4 mt-4">
                      {!selectedBase ? (
                        <p className="text-sm text-muted-foreground">
                          Select a knowledge base to set how its documents are chunked.
                        </p>
                      ) : (
                        <>
                          <div className="space-y-2">
                            <Label>Chunking mode</Label>
                            <Select
                              value={chunkMode}
                              onValueChange={(v) => setChunkMode(v as ChunkMode)}
                            >
                              <SelectTrigger aria-label="Chunking mode">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="flat">Flat &mdash; one size for both</SelectItem>
                                <SelectItem value="parent_child">
                                  Parent-child &mdash; match small, read large
                                </SelectItem>
                                <SelectItem value="qa">
                                  Q&amp;A &mdash; index generated questions
                                </SelectItem>
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground">
                              {chunkMode === "flat"
                                ? "The chunk that matches is the text the model reads. Best for short documents."
                                : chunkMode === "parent_child"
                                  ? "Small chunks are embedded so matching stays precise; the surrounding parent is what reaches the model. Best for long reference documents."
                                  : "An LLM writes question/answer pairs and the QUESTION is embedded, so a user question is compared against a question. Costs one model call per passage at index time."}
                            </p>
                          </div>
                          {chunkMode === "parent_child" && (
                            <div className="space-y-2">
                              <Label>Parent size (tokens)</Label>
                              <Input
                                aria-label="Parent size (tokens)"
                                type="number"
                                value={parentChunkSize}
                                onChange={(e) => setParentChunkSize(Number(e.target.value))}
                                min={PARENT_TOKENS_MIN}
                                max={PARENT_TOKENS_MAX}
                              />
                              <p className="text-xs text-muted-foreground">
                                The chunk size below becomes the CHILD size &mdash; what gets
                                embedded. A child is capped at half the parent, so leave clear space
                                between the two.
                              </p>
                            </div>
                          )}
                          <div className="space-y-2">
                            <Label>Chunking strategy</Label>
                            <Select
                              value={chunkStrategy}
                              onValueChange={(v) => setChunkStrategy(v as ChunkStrategyChoice)}
                            >
                              <SelectTrigger aria-label="Chunking strategy">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {CHUNK_STRATEGY_CHOICES.map((s) => (
                                  <SelectItem key={s.value} value={s.value}>
                                    {s.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label>Chunk size (tokens)</Label>
                              <Input
                                aria-label="Chunk size (tokens)"
                                type="number"
                                value={chunkSize}
                                onChange={(e) => setChunkSize(Number(e.target.value))}
                                min={CHUNK_TOKENS_MIN}
                                max={CHUNK_TOKENS_MAX}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>Chunk overlap (tokens)</Label>
                              <Input
                                aria-label="Chunk overlap (tokens)"
                                type="number"
                                value={chunkOverlap}
                                onChange={(e) => setChunkOverlap(Number(e.target.value))}
                                min={0}
                                max={Math.floor(chunkSize / 2)}
                              />
                            </div>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Chunk size {CHUNK_TOKENS_MIN} to {CHUNK_TOKENS_MAX} tokens. Overlap
                            carries the end of one chunk into the next, up to half the chunk;
                            10&ndash;20% is usual.
                          </p>
                          {chunkProblem && (
                            <p className="text-xs text-destructive" role="alert">
                              {chunkProblem}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="sm"
                              disabled={savingChunking || !!chunkProblem || !chunkingChanged}
                              onClick={() => void saveChunking()}
                            >
                              {savingChunking ? "Saving\u2026" : "Save chunking settings"}
                            </Button>
                            <span className="text-xs text-muted-foreground">
                              {chunkingChanged ? "Not saved yet." : "Saved."}
                            </span>
                          </div>
                          <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                            <p>
                              Saved with &ldquo;{selectedBase.name}&rdquo;, these cut every document
                              added to it from now on: pasted, uploaded, from a URL or GitHub, or
                              synced. Documents that are already embedded keep the chunks they were
                              built with &mdash; changing the settings does not rewrite them,
                              because re-chunking means paying to embed the whole document again.
                            </p>
                            <Button
                              size="sm"
                              variant="outline"
                              className="max-w-full"
                              title={`Re-index \u201C${selectedBase.name}\u201D with these settings`}
                              disabled={reindexing || savingChunking || !!chunkProblem}
                              onClick={reindexWithCurrentSettings}
                            >
                              <span className="truncate">
                                {reindexing
                                  ? "Re-indexing\u2026"
                                  : `${chunkingChanged ? "Save and re-index" : "Re-index"} \u201C${selectedBase.name}\u201D with these settings`}
                              </span>
                            </Button>
                          </div>
                        </>
                      )}
                    </TabsContent>

                    <TabsContent value="retrieval" className="space-y-4 mt-4">
                      {!selectedBase ? (
                        <p className="text-sm text-muted-foreground">
                          Select a knowledge base to configure how it is searched.
                        </p>
                      ) : (
                        <>
                          {chunkCountsWhole &&
                            indexCoverage.total > 0 &&
                            indexCoverage.indexed === 0 && (
                              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed">
                                <p className="font-medium text-foreground">
                                  Nothing in this collection is indexed yet — these settings are not
                                  in effect.
                                </p>
                                <p className="mt-1 text-muted-foreground">
                                  All {indexCoverage.total} document
                                  {indexCoverage.total === 1 ? " has" : "s have"} zero chunks, so
                                  searching it falls back to matching words in the raw text. Search
                                  mode, the semantic/keyword balance, parent expansion and Q&amp;A
                                  pairs all operate on chunks, so they change nothing until it is
                                  indexed. The sample collections start this way and are indexed the
                                  first time an agent or a swarm searches them, or now.
                                </p>
                                {indexButton && <div className="mt-2">{indexButton}</div>}
                              </div>
                            )}
                          <div className="space-y-2">
                            <Label>Search mode</Label>
                            <Select
                              value={retrievalMode}
                              onValueChange={(v) => setRetrievalMode(v as RetrievalMode)}
                            >
                              <SelectTrigger aria-label="Search mode">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="semantic">
                                  Semantic &mdash; vector only
                                </SelectItem>
                                <SelectItem value="hybrid">
                                  Hybrid &mdash; vector + keyword
                                </SelectItem>
                                <SelectItem value="keyword">
                                  Keyword &mdash; full-text only
                                </SelectItem>
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground">
                              Semantic finds meaning and misses exact strings. Keyword finds part
                              numbers, error codes and names that vectors blur together. Hybrid runs
                              both and merges them.
                            </p>
                          </div>

                          {retrievalMode === "hybrid" && (
                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <Label>Weighting</Label>
                                <span className="text-xs font-mono text-muted-foreground">
                                  {Math.round(semanticWeight * 100)}% semantic /{" "}
                                  {Math.round((1 - semanticWeight) * 100)}% keyword
                                </span>
                              </div>
                              <Slider
                                aria-label="Weighting"
                                value={[semanticWeight]}
                                onValueChange={([v]) => setSemanticWeight(v)}
                                min={0}
                                max={1}
                                step={0.05}
                              />
                              <p className="text-xs text-muted-foreground">
                                Each retriever scores on a different scale &mdash; cosine similarity
                                and text rank are not the same kind of number &mdash; so both are
                                normalised before weighting. A chunk found by both is ranked above a
                                chunk found by only one.
                              </p>
                            </div>
                          )}

                          <div className="space-y-2">
                            <Label>Vector index</Label>
                            <Select
                              value={vectorStoreChoice}
                              onValueChange={(v) => setVectorStoreChoice(v as VectorStoreChoice)}
                            >
                              <SelectTrigger aria-label="Vector index">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="default">
                                  Instance default
                                  {storeBrief ? ` — ${storeBrief.kind}` : ""}
                                </SelectItem>
                                <SelectItem value="pgvector">
                                  Postgres (pgvector) &mdash; in this database
                                </SelectItem>
                                <SelectItem value="qdrant">
                                  Qdrant &mdash; dedicated vector service
                                </SelectItem>
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground">
                              Where this collection{"\u2019"}s nearest-neighbour search runs.
                              Postgres keeps the vector on the chunk row, so permissions are the
                              same row permissions and there is nothing to keep in sync &mdash; the
                              right answer for most collections. Qdrant holds a copy of the vectors
                              in a service built for them, which pays off on collections large
                              enough that the database is the bottleneck. The text, the permissions
                              and the embeddings stay in Postgres either way.
                            </p>
                            {vectorStoreChoice === "qdrant" &&
                              storeBrief &&
                              !storeBrief.externalAvailable && (
                                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                                  Qdrant is not configured on this deployment, so saving this would
                                  leave the collection searching Postgres anyway. Set QDRANT_URL and
                                  restart the app first.
                                </p>
                              )}
                            {vectorStoreChoice !== savedVectorStore && (
                              <p className="rounded-md border border-sky-500/40 bg-sky-500/10 p-2 text-xs">
                                Saving moves this collection{"\u2019"}s existing vectors into the
                                new index and clears the old one. Nothing is re-embedded, so this
                                costs no model calls &mdash; but it does read every chunk, so a
                                large collection takes a moment.
                              </p>
                            )}
                          </div>
                          <Button
                            size="sm"
                            disabled={savingRetrieval}
                            onClick={saveRetrievalSettings}
                          >
                            {savingRetrieval ? "Saving\u2026" : "Save retrieval settings"}
                          </Button>
                          <p className="text-xs text-muted-foreground">
                            Applies immediately to every agent and swarm that searches this
                            knowledge base. Nothing here re-embeds anything &mdash; search mode and
                            weighting change how the existing index is queried, and changing the
                            index moves the vectors that are already built.
                          </p>
                        </>
                      )}
                    </TabsContent>
                  </Tabs>
                </DialogContent>
              </Dialog>

              <Dialog open={createOpen} onOpenChange={setCreateOpen}>
                <DialogTrigger asChild>
                  <Button>
                    <Plus className="h-4 w-4 mr-2" /> New knowledge base
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Create knowledge base</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <Label>Name</Label>
                      <Input
                        aria-label="Name"
                        value={newBaseName}
                        onChange={(e) => setNewBaseName(e.target.value)}
                        maxLength={NAME_MAX_LENGTH}
                        placeholder="e.g. Product docs"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Description</Label>
                      <Input
                        aria-label="Description"
                        value={newBaseDesc}
                        onChange={(e) => setNewBaseDesc(e.target.value)}
                        maxLength={DESCRIPTION_MAX_LENGTH}
                      />
                      <CharCount value={newBaseDesc} max={DESCRIPTION_MAX_LENGTH} />
                    </div>
                    <Button onClick={createBase} disabled={!newBaseName.trim()}>
                      Create
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </>
          }
        />

        {/* The knowledge bases, in the shared list pattern (2026-12-17). A base
            opens full width; "All knowledge bases" comes back. */}
        {!selectedBase ? (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Searched as{" "}
              {storeBrief?.external
                ? `vectors in ${storeBrief.kind}`
                : "vectors in Postgres (pgvector)"}
              , {storeBrief?.dims ?? 1536}-dimensional, by cosine distance. The text and its
              permissions are always in Postgres, so a document not embedded yet still answers by
              keyword. RAG settings changes how.
            </p>
            {basesState === "error" ? (
              <p className="text-sm text-destructive py-8 text-center" role="alert">
                <AlertTriangle className="inline h-4 w-4 mr-1 align-text-bottom" />
                Could not load your knowledge bases. {basesError}
              </p>
            ) : basesState === "empty" ? (
              <EmptyState
                icon={BookOpen}
                title="No knowledge bases yet."
                description="A knowledge base holds the documents an agent answers from: files, pages, and connected sources kept in sync."
                action={
                  <Button onClick={() => setCreateOpen(true)}>
                    <Plus className="h-4 w-4 mr-2" /> New knowledge base
                  </Button>
                }
              />
            ) : (
              <>
                <ListToolbar
                  search={kbQuery}
                  onSearch={setKbQuery}
                  placeholder="Search knowledge bases by name or description"
                />
                <ListTable
                  label="Knowledge bases"
                  rows={shownBases}
                  columns={kbColumns}
                  rowKey={(b) => b.id}
                  loading={basesState === "loading"}
                  empty={null}
                  noMatch={
                    <p className="text-center text-sm text-muted-foreground">
                      No knowledge bases match “{kbQuery.trim()}”.
                    </p>
                  }
                  footer={`${shownBases.length} of ${bases.length} ${bases.length === 1 ? "knowledge base" : "knowledge bases"}`}
                  actions={(base) => (
                    <>
                      <StarButton kind="knowledge_base" id={base.id} name={base.name} />
                      {!base.is_sample && base.user_id === user?.id ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          aria-label={`Delete ${base.name}`}
                          title="Delete"
                          onClick={() => deleteBase(base.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      ) : null}
                    </>
                  )}
                />
              </>
            )}
          </div>
        ) : null}

        <div className="space-y-4">
          {selectedBase ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 h-8 gap-1 text-muted-foreground"
                onClick={() => setSelectedBase(null)}
              >
                <ArrowLeft className="h-3.5 w-3.5" /> All knowledge bases
              </Button>
              {/* A long name takes its own line and is cut there; the buttons wrap below it. */}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div className="flex min-w-0 flex-auto items-center gap-2">
                  <h2 className="min-w-0 truncate text-lg font-semibold" title={selectedBase.name}>
                    {selectedBase.name}
                  </h2>
                  {selectedBase.is_sample && (
                    <Badge variant="secondary" className="shrink-0">
                      Sample
                    </Badge>
                  )}
                  {!selectedBase.is_sample && selectedBase.user_id !== user?.id && (
                    <Badge variant="outline" className="shrink-0">
                      Shared
                    </Badge>
                  )}
                </div>
                {selectedBase.is_sample ? (
                  <div className="flex items-center gap-2">
                    <p className="text-xs text-muted-foreground">
                      Sample content is read-only — indexing is not
                    </p>
                    {indexButton}
                  </div>
                ) : selectedBase.user_id !== user?.id ? (
                  <p className="text-xs text-muted-foreground">
                    Shared with you (read-only) by an administrator
                  </p>
                ) : (
                  <div className="flex items-center gap-2">
                    {indexButton}
                    <Button size="sm" variant="outline" onClick={() => setAddSourceOpen(true)}>
                      <Plus className="h-3 w-3 mr-1" /> Add source
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingConnector(null);
                        setConnectOpen(true);
                      }}
                    >
                      <Cloud className="h-3 w-3 mr-1" /> Connect
                    </Button>
                    <Dialog open={docOpen} onOpenChange={setDocOpen}>
                      <DialogTrigger asChild>
                        <Button size="sm">
                          <Plus className="h-3 w-3 mr-1" /> Add document
                        </Button>
                      </DialogTrigger>
                      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
                        <DialogHeader>
                          <DialogTitle>Add documents</DialogTitle>
                        </DialogHeader>
                        <div className="space-y-4">
                          {/* Multi-file upload */}
                          <div className="space-y-2">
                            <Label>Upload files</Label>
                            <div
                              {...(getRootProps() as React.HTMLAttributes<HTMLDivElement>)}
                              className={cn(
                                "border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-all",
                                isDragActive
                                  ? "border-primary bg-primary/5"
                                  : "border-border hover:border-primary/50",
                              )}
                            >
                              <input
                                {...(getInputProps() as React.InputHTMLAttributes<HTMLInputElement>)}
                              />
                              <UploadCloud className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
                              <p className="text-sm font-medium">
                                Drop files here or click to browse
                              </p>
                              <p className="text-xs text-muted-foreground mt-1">
                                PDF, DOCX, TXT, MD, CSV, JSON, HTML, XML, YAML — up to 50MB each
                              </p>
                            </div>
                            {uploadFiles.length > 0 && (
                              <div className="space-y-1 max-h-40 overflow-y-auto">
                                {uploadFiles.map((f, i) => (
                                  <div
                                    key={i}
                                    className="flex items-center justify-between rounded-md border border-border/60 bg-muted/30 px-2 py-1.5 text-xs"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
                                      <span className="truncate">{f.name}</span>
                                      <span className="text-muted-foreground shrink-0">
                                        ({(f.size / 1024).toFixed(1)} KB)
                                      </span>
                                    </div>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-6 w-6 p-0"
                                      aria-label={`Remove ${f.name}`}
                                      title="Remove"
                                      onClick={() =>
                                        setUploadFiles((prev) => prev.filter((_, idx) => idx !== i))
                                      }
                                    >
                                      <X className="h-3 w-3" />
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="relative">
                            <div className="absolute inset-0 flex items-center">
                              <span className="w-full border-t border-border" />
                            </div>
                            <div className="relative flex justify-center text-xs">
                              <span className="bg-background px-2 text-muted-foreground">
                                or paste content
                              </span>
                            </div>
                          </div>

                          <div className="space-y-2">
                            <Label>Document name (optional)</Label>
                            <Input
                              aria-label="Document name (optional)"
                              value={docName}
                              onChange={(e) => setDocName(e.target.value)}
                              placeholder="e.g. Product FAQ"
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>Content (optional)</Label>
                            <Textarea
                              aria-label="Content (optional)"
                              rows={5}
                              value={docContent}
                              onChange={(e) => setDocContent(e.target.value)}
                              placeholder="Paste document content here..."
                            />
                          </div>

                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Layers className="h-3 w-3" />
                            Will be chunked using{" "}
                            {
                              CHUNK_STRATEGY_CHOICES.find((s) => s.value === savedChunking.strategy)
                                ?.label
                            }{" "}
                            ({savedChunking.chunkSize} tokens
                            {savedChunking.mode === "parent_child"
                              ? `, in parents of ${savedChunking.parentSize}`
                              : savedChunking.mode === "qa"
                                ? ", as questions and answers"
                                : ""}
                            ) and embedded with {currentEmbeddingDef?.label || embeddingModel}
                          </div>
                          <Button onClick={addDoc} disabled={adding !== null} className="w-full">
                            {adding ? (
                              <>
                                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                {adding === "saving" ? "Adding…" : "Indexing…"}
                              </>
                            ) : (
                              `Add ${uploadFiles.length + (docName.trim() && docContent.trim() ? 1 : 0) || ""} document${uploadFiles.length + (docName.trim() && docContent.trim() ? 1 : 0) === 1 ? "" : "s"} & process`
                            )}
                          </Button>
                        </div>
                      </DialogContent>
                    </Dialog>
                  </div>
                )}
              </div>

              <Tabs defaultValue="documents" className="w-full">
                <TabsList>
                  <TabsTrigger value="documents">
                    Documents ({listCountLabel(docsState, docs.length)})
                  </TabsTrigger>
                  <TabsTrigger value="sources">
                    Sources ({listCountLabel(sourcesState, sources.length)})
                  </TabsTrigger>
                  <TabsTrigger value="graph" className="gap-1">
                    <GitBranch className="h-3 w-3" /> Graph
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="documents" className="mt-3">
                  {docs.length > 0 &&
                    indexCoverage.total > 0 &&
                    (() => {
                      const { indexed, total } = indexCoverage;
                      // At zero, "Indexed 0/19 documents" beside an empty
                      // grey bar reads as a progress indicator that has not
                      // filled in yet — the same shape as a loading state.
                      // It is a resting state, and it means semantic search
                      // is off, so say that instead of implying it is coming.
                      const none = indexed === 0;
                      if (indexGoing) {
                        return (
                          <div className="mb-3 flex items-center gap-3" role="status">
                            <Progress value={indexGoing.percent} className="h-1.5 flex-1" />
                            <span className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              {indexGoing.text}
                            </span>
                          </div>
                        );
                      }
                      if (!chunkCountsWhole) {
                        // A bar drawn from a prefix is a measurement, and this
                        // one would read low. Nothing is a truer picture than
                        // a wrong fraction.
                        return (
                          <p className="mb-3 text-xs text-muted-foreground">
                            Index coverage could not be read in full for this collection.
                          </p>
                        );
                      }
                      return (
                        <div className="mb-3 flex items-center gap-3">
                          <Progress value={(indexed / total) * 100} className="h-1.5 flex-1" />
                          <span
                            className={`shrink-0 text-xs tabular-nums ${
                              none ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"
                            }`}
                          >
                            {none
                              ? `Not indexed — ${total} document${total === 1 ? "" : "s"}, keyword search only`
                              : `Indexed ${indexed}/${total} documents`}
                          </span>
                        </div>
                      );
                    })()}
                  {docsState === "error" ? (
                    <p className="text-sm text-destructive py-8 text-center" role="alert">
                      Could not load the documents. {docsError}
                    </p>
                  ) : docsState === "loading" ? (
                    <p className="text-sm text-muted-foreground py-8 text-center" role="status">
                      Loading documents…
                    </p>
                  ) : docs.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-8 text-center">
                      No documents in this knowledge base.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {docs.map((doc) => {
                        const sourceForDoc = sources.find((s) => s.id === doc.source_id);
                        const sourceBadge = kbSourceBadge(sourceForDoc);
                        return (
                          <Card
                            key={doc.id}
                            className="border-border/50 transition-colors hover:border-primary/30"
                          >
                            <CardContent className="flex items-center justify-between p-3.5">
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <div
                                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ring-1 ring-inset ring-border/50 ${
                                    sourceBadge === "PDF"
                                      ? "bg-rose-500/10 text-rose-500 dark:text-rose-400"
                                      : sourceBadge === "CSV"
                                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                        : sourceBadge === "URL"
                                          ? "bg-sky-500/10 text-sky-600 dark:text-sky-400"
                                          : "bg-muted text-muted-foreground"
                                  }`}
                                >
                                  <FileText className="h-4 w-4" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-medium truncate">{doc.name}</p>
                                  <p className="text-xs text-muted-foreground line-clamp-1">
                                    {doc.content?.slice(0, 100)}
                                  </p>
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    <Badge variant="outline" className="text-[10px] px-1 py-0">
                                      {sourceBadge}
                                    </Badge>
                                    {(() => {
                                      const n = chunkCounts.get(doc.id) ?? 0;
                                      const hasContent = (doc.content?.trim().length ?? 0) > 0;
                                      const job = indexJobs.get(doc.id);
                                      const line = job ? indexLine(job) : null;
                                      if (job && line) {
                                        return (
                                          <>
                                            <Badge
                                              title={line.why ?? undefined}
                                              className={cn(
                                                "gap-1 px-1 py-0 text-[10px] tabular-nums",
                                                line.kind === "going"
                                                  ? "border-sky-500/30 bg-sky-500/15 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300"
                                                  : "border-amber-500/30 bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300",
                                              )}
                                            >
                                              {indexing(job) && (
                                                <Loader2
                                                  className="h-2.5 w-2.5 animate-spin"
                                                  aria-hidden="true"
                                                />
                                              )}
                                              {line.text}
                                            </Badge>
                                            {line.kind === "stopped" && canIndexSelected && (
                                              <button
                                                type="button"
                                                className="text-[10px] font-medium text-primary underline-offset-2 hover:underline"
                                                onClick={() => void retryIndexing(doc.id)}
                                                aria-label={`Retry indexing ${doc.name}`}
                                              >
                                                Retry
                                              </button>
                                            )}
                                            {line.why && (
                                              <span className="text-[10px] text-muted-foreground">
                                                {line.why}
                                              </span>
                                            )}
                                          </>
                                        );
                                      }
                                      if (n > 0) {
                                        return (
                                          <Badge className="text-[10px] px-1 py-0 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/15">
                                            Indexed · {n} chunk{n === 1 ? "" : "s"}
                                          </Badge>
                                        );
                                      }
                                      if (!hasContent) {
                                        return (
                                          <Badge
                                            variant="outline"
                                            className="text-[10px] px-1 py-0 text-muted-foreground"
                                          >
                                            No text
                                          </Badge>
                                        );
                                      }
                                      if (!chunkCountsWhole) {
                                        // "Pending embedding" on a document
                                        // that is indexed is the whole defect.
                                        // Absent from a partial scan is not
                                        // absent from the table.
                                        return (
                                          <Badge
                                            variant="outline"
                                            className="text-[10px] px-1 py-0 text-muted-foreground"
                                          >
                                            Index status unknown
                                          </Badge>
                                        );
                                      }
                                      return (
                                        <Badge className="text-[10px] px-1 py-0 bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30 hover:bg-amber-500/15">
                                          Pending embedding
                                        </Badge>
                                      );
                                    })()}
                                    {embeddingModelOf(doc.metadata) && (
                                      <Badge variant="outline" className="text-[10px] px-1 py-0">
                                        {embeddingModelOf(doc.metadata)}
                                      </Badge>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <Button
                                  aria-label={`View content of ${doc.name}`}
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 w-7 p-0"
                                  title="View content"
                                  onClick={() => setViewDoc(doc)}
                                >
                                  <Eye className="h-3 w-3" />
                                </Button>
                                <Button
                                  aria-label={`Download ${doc.name}`}
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 w-7 p-0"
                                  title="Download"
                                  onClick={() => downloadDoc(doc)}
                                >
                                  <Download className="h-3 w-3" />
                                </Button>
                                {!selectedBase.is_sample && (
                                  <Button
                                    aria-label={`Delete ${doc.name}`}
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 w-7 p-0 text-destructive"
                                    title="Delete"
                                    onClick={() => deleteDoc(doc.id)}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                )}
                              </div>
                            </CardContent>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="sources" className="mt-3">
                  {sourcesState === "error" ? (
                    <p className="text-sm text-destructive py-8 text-center" role="alert">
                      Could not load the sources. {sourcesError}
                    </p>
                  ) : sourcesState === "loading" ? (
                    <p className="text-sm text-muted-foreground py-8 text-center" role="status">
                      Loading sources…
                    </p>
                  ) : sources.length === 0 ? (
                    <div className="text-center py-8 space-y-3">
                      <p className="text-sm text-muted-foreground">
                        No sources yet — add a URL or GitHub repo, upload a file, or connect Google
                        Drive, Notion, SharePoint or Dropbox.
                      </p>
                      {!selectedBase.is_sample && (
                        <div className="flex items-center justify-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setAddSourceOpen(true)}
                          >
                            <Plus className="h-3 w-3 mr-1" /> Add your first source
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditingConnector(null);
                              setConnectOpen(true);
                            }}
                          >
                            <Cloud className="h-3 w-3 mr-1" /> Connect a service
                          </Button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {sources.map((src) => {
                        const isConnector = CONNECTOR_KINDS.has(src.kind);
                        const Icon =
                          src.kind === "url"
                            ? Globe
                            : src.kind === "github"
                              ? GitBranch
                              : isConnector
                                ? Cloud
                                : src.kind === "pdf" || src.kind === "csv"
                                  ? FileText
                                  : Edit3;
                        const cfg = src.config as {
                          url?: string;
                          repo?: string;
                          branch?: string;
                          folder_id?: string;
                          path?: string;
                          folder_path?: string;
                          site_id?: string;
                          page_ids?: string[];
                          database_ids?: string[];
                        };
                        const subtitle =
                          src.kind === "url"
                            ? cfg.url
                            : src.kind === "github"
                              ? `${cfg.repo}${cfg.branch ? `@${cfg.branch}` : ""}`
                              : src.kind === "gdrive"
                                ? `Folder ${cfg.folder_id ?? "?"}`
                                : src.kind === "notion"
                                  ? `${(cfg.page_ids?.length ?? 0) + (cfg.database_ids?.length ?? 0)} page/database id(s)`
                                  : src.kind === "sharepoint"
                                    ? cfg.folder_path || cfg.site_id || "Document library"
                                    : src.kind === "confluence"
                                      ? ((cfg as { space_keys?: string[] }).space_keys ?? []).join(
                                          ", ",
                                        ) || "Confluence"
                                      : src.kind === "web"
                                        ? ((cfg as { start_urls?: string[] }).start_urls?.[0] ??
                                          "Website")
                                        : src.kind === "dropbox"
                                          ? cfg.path || "Entire Dropbox"
                                          : isUploadedFile(src)
                                            ? "Uploaded file"
                                            : "Manual paste";
                        const docCount = docs.filter((d) => d.source_id === src.id).length;
                        return (
                          <Card key={src.id} className="border-border/50">
                            <CardContent className="flex items-center justify-between p-4 gap-3">
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <p className="text-sm font-medium truncate">
                                      {src.label || subtitle}
                                    </p>
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] px-1 py-0 uppercase"
                                    >
                                      {isConnector
                                        ? CONNECTOR_LABELS[src.kind as ConnectorKind]
                                        : kbSourceBadge(src)}
                                    </Badge>
                                    {isConnector && src.sync_schedule !== "manual" && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] px-1 py-0 gap-0.5"
                                        title={
                                          src.next_sync_at
                                            ? `Next sync ${formatDistanceToNow(new Date(src.next_sync_at), { addSuffix: true })}`
                                            : undefined
                                        }
                                      >
                                        <Clock className="h-2.5 w-2.5" />
                                        {src.sync_schedule}
                                      </Badge>
                                    )}
                                    {isConnector && src.access_scope !== "inherit" && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] px-1 py-0 gap-0.5 border-sky-500/40 text-sky-600 dark:text-sky-400"
                                        title={
                                          src.access_scope === "private"
                                            ? "Only you can retrieve these documents"
                                            : "Visibility mirrors the provider's sharing settings"
                                        }
                                      >
                                        <Lock className="h-2.5 w-2.5" />
                                        {src.access_scope === "private" ? "private" : "source ACL"}
                                      </Badge>
                                    )}
                                    {src.status === "ok" && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] px-1 py-0 border-emerald-500/40 text-emerald-500"
                                      >
                                        ok
                                      </Badge>
                                    )}
                                    {src.status === "syncing" && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] px-1 py-0 border-amber-500/40 text-amber-500"
                                      >
                                        syncing
                                      </Badge>
                                    )}
                                    {src.status === "error" && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] px-1 py-0 border-destructive/40 text-destructive"
                                      >
                                        error
                                      </Badge>
                                    )}
                                    {src.status === "embedding_failed" && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] px-1 py-0 border-amber-500/40 text-amber-500"
                                        title={
                                          src.error ||
                                          "Embedding failed — re-sync to retry. Chat will fall back to keyword search until embeddings exist."
                                        }
                                      >
                                        embed failed
                                      </Badge>
                                    )}
                                  </div>
                                  <p className="text-xs text-muted-foreground truncate">
                                    {subtitle}
                                  </p>
                                  <p className="text-[10px] text-muted-foreground mt-0.5">
                                    {docCount} doc{docCount === 1 ? "" : "s"}
                                    {src.last_synced_at
                                      ? ` · synced ${formatDistanceToNow(new Date(src.last_synced_at), { addSuffix: true })}`
                                      : ""}
                                    {isConnector && src.last_sync_stats
                                      ? ` · +${src.last_sync_stats.added ?? 0} ~${src.last_sync_stats.updated ?? 0} =${src.last_sync_stats.unchanged ?? 0} −${src.last_sync_stats.removed ?? 0}` +
                                        ((src.last_sync_stats.skipped?.length ?? 0) > 0
                                          ? ` · ${src.last_sync_stats.skipped!.length} skipped`
                                          : "")
                                      : ""}
                                  </p>
                                  {isConnector && src.last_sync_stats?.incomplete ? (
                                    <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">
                                      Nothing was removed this sync
                                      {src.last_sync_stats.kept
                                        ? ` (${src.last_sync_stats.kept} not seen, kept)`
                                        : ""}
                                      : {src.last_sync_stats.incomplete}.
                                    </p>
                                  ) : null}
                                  {isConnector &&
                                    (src.last_sync_stats?.skipped?.length ?? 0) > 0 && (
                                      <p
                                        className="text-[10px] text-muted-foreground mt-0.5 line-clamp-1"
                                        title={src
                                          .last_sync_stats!.skipped!.map(
                                            (s) => `${s.name}: ${s.reason}`,
                                          )
                                          .join("\n")}
                                      >
                                        Skipped:{" "}
                                        {src
                                          .last_sync_stats!.skipped!.slice(0, 3)
                                          .map((s) => s.name)
                                          .join(", ")}
                                        {src.last_sync_stats!.skipped!.length > 3 ? "…" : ""}
                                      </p>
                                    )}
                                  {src.error && (
                                    <p className="text-[10px] text-destructive mt-0.5 line-clamp-2">
                                      {sourceErrorText(src.error, "The last sync did not finish.")}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {(src.kind === "url" ||
                                  src.kind === "github" ||
                                  CONNECTOR_KINDS.has(src.kind)) &&
                                  !src.is_sample && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 w-7 p-0"
                                      title="Sync now"
                                      aria-label={`Sync now: ${src.label || subtitle}`}
                                      disabled={resyncingId === src.id}
                                      onClick={() => resyncSource(src)}
                                    >
                                      {resyncingId === src.id ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <RefreshCw className="h-3 w-3" />
                                      )}
                                    </Button>
                                  )}
                                {CONNECTOR_KINDS.has(src.kind) && !src.is_sample && (
                                  <Button
                                    aria-label={`Edit connection ${src.label}`}
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 w-7 p-0"
                                    title="Edit connection"
                                    onClick={() => {
                                      setEditingConnector(src);
                                      setConnectOpen(true);
                                    }}
                                  >
                                    <Edit3 className="h-3 w-3" />
                                  </Button>
                                )}
                                {!src.is_sample && (
                                  <Button
                                    aria-label={`Remove source ${src.label}`}
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 w-7 p-0 text-destructive"
                                    title="Remove source"
                                    onClick={() => deleteSource(src)}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                )}
                              </div>
                            </CardContent>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="graph">
                  <KnowledgeGraphTab
                    knowledgeBaseId={selectedBase.id}
                    isSample={!!selectedBase.is_sample}
                  />
                </TabsContent>
              </Tabs>
            </>
          ) : null}
        </div>
      </div>
      {selectedBase && user && (
        <AddSourceDialog
          open={addSourceOpen}
          onOpenChange={setAddSourceOpen}
          knowledgeBaseId={selectedBase.id}
          userId={user.id}
          onAdded={() => {
            loadDocs(selectedBase.id);
            loadSources(selectedBase.id);
            followIndexing();
          }}
          onConnectInstead={() => {
            setAddSourceOpen(false);
            setConnectOpen(true);
          }}
        />
      )}
      {selectedBase && user && (
        <ConnectSourceDialog
          open={connectOpen}
          onOpenChange={(o) => {
            setConnectOpen(o);
            if (!o) setEditingConnector(null);
          }}
          knowledgeBaseId={selectedBase.id}
          editing={
            editingConnector
              ? {
                  id: editingConnector.id,
                  kind: editingConnector.kind,
                  label: editingConnector.label,
                  config: editingConnector.config,
                  sync_schedule: editingConnector.sync_schedule,
                  access_scope: editingConnector.access_scope,
                }
              : null
          }
          onSaved={() => {
            loadDocs(selectedBase.id);
            loadSources(selectedBase.id);
          }}
        />
      )}
      <Dialog open={!!viewDoc} onOpenChange={(o) => !o && setViewDoc(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 pr-8">
              <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="truncate">{viewDoc?.name}</span>
            </DialogTitle>
          </DialogHeader>
          <div className="flex items-center justify-between gap-2 -mt-2 mb-2">
            <p className="text-xs text-muted-foreground">
              {viewDoc?.content?.length.toLocaleString() ?? 0} characters
            </p>
            {viewDoc && (
              <Button size="sm" variant="outline" onClick={() => downloadDoc(viewDoc)}>
                <Download className="h-3 w-3 mr-1" /> Download
              </Button>
            )}
          </div>
          <div className="flex-1 overflow-auto rounded-md border border-border bg-muted/30 p-3">
            <pre className="text-xs whitespace-pre-wrap break-words font-mono text-foreground">
              {viewDoc?.content || "(empty)"}
            </pre>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
