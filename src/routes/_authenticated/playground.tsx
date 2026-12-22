import { formatUsd } from "@/lib/usd";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useState, useRef, type Ref } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import * as chatHistory from "@/lib/chatHistory";
import { CHAT_SEARCH_MAX, groupChatsByDate, markChatUsed, searchChats } from "@/lib/chatList";
import { CHAT_SIDEBAR_MIN } from "@/lib/chatSidebarPane";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useStickToBottom } from "@/hooks/use-stick-to-bottom";
import { useChatSidebarPane } from "@/hooks/use-chat-sidebar-pane";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge, ChipButton } from "@/components/ui/badge";
import { formatNumber, type MlToolData } from "@/lib/mlToolResult";
import { openApprovalsInbox } from "@/lib/approvalsInbox";
import {
  Send,
  Download,
  Eye,
  PanelLeftOpen,
  PanelRightOpen,
  PanelRightClose,
  Plus,
  Trash2,
  Paperclip,
  Bot,
  User,
  Activity,
  BookOpen,
  X,
  FileText,
  Image as ImageIcon,
  Sparkles,
  Code2,
  ArrowUpRight,
  ArrowDown,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  Wrench,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Square,
  Globe,
  Table2,
  Plug,
  ExternalLink,
} from "lucide-react";
import { parseFileToText } from "@/lib/fileParsers";
import { FailedTurn } from "@/components/playground/FailedTurn";
import { AskCard } from "@/components/playground/AskCard";
import { askOf, askText, askedLastTurn, type AskUser } from "@/lib/askUser";
import { memoryRecallFrom } from "@/lib/memoryRecall";
import {
  dataUrlBytes,
  docCutNote,
  docForModel,
  formatSize,
  imageRefusal,
} from "@/lib/chatAttachments";
import { prepareChatImage } from "@/lib/chatImage";
import { MarkdownMessage } from "@/components/playground/MarkdownMessage";
import { ChatRail } from "@/components/playground/ChatRail";
import { ExcelIcon, PptIcon, WordIcon } from "@/components/playground/FileTypeIcons";
import { DocGenBar } from "@/components/playground/DocGenBar";
import { DocPreviewDialog } from "@/components/playground/DocPreviewDialog";
import { AdhocToolsMenu } from "@/components/playground/AdhocToolsMenu";
import { agentPermanentAdhocTools, DIAGRAM_SYSTEM_NOTE, DIAGRAM_TOOL_ID } from "@/lib/adhocTools";
import { BiWidgetCard } from "@/components/bi/BiWidgetCard";
import { BI_FELL_THROUGH_NOTE, generateChatWidget } from "@/lib/chatBi";
import { guardVisualBiAnswer, guardVisualBiQuestion } from "@/lib/visualBiGuard";
import { parseGuardrails } from "@/utils/guardrails";
import { modelSwap } from "@/lib/modelSwap";
import { citesSource, sourceExcerpt } from "@/lib/sourceExcerpt";
import { sqlToolScope, type SqlToolScope } from "@/lib/sqlToolScope";
import { resolveChatBiWarehouse, type ChatBiWarehouse } from "@/lib/chatBiWarehouse";
import { listWarehouseConnections } from "@/utils/warehouse.functions";
import { parseWidgets } from "@/lib/biDashboards";
import { useServerFn } from "@tanstack/react-start";
import { traceById } from "@/lib/traceReads";
import { traceToolCallList, type TurnRollup } from "@/lib/traceTurn";
import { DOC_FORMAT_LABEL } from "@/lib/docGen/types";
import type {
  DocScope,
  DocFormat,
  DocGenMode,
  DocxPlan,
  PptxPlan,
  XlsxPlan,
  MaterializedXlsxPlan,
} from "@/lib/docGen/types";
import {
  attachDiagramSvgs,
  buildDocx,
  buildPptx,
  buildXlsx,
  materializeXlsxPlan,
  downloadBlob,
  type BuiltDoc,
} from "@/lib/docGen/build";
import {
  fillNotes,
  materializePptxWithBI,
  readableFailure,
  type DocDataScope,
} from "@/lib/docGen/biData";
import { writeInsights } from "@/lib/docGen/insights";
import { pptxThumbUri, docxThumbUri, xlsxThumbUri } from "@/lib/docGen/docThumb";
import { planDocument } from "@/lib/docGen/plan";
import { withComputedValues } from "@/lib/docGen/xlsxValues";
import {
  DEFAULT_DOC_THEME,
  loadDocThemeChoice,
  resolveDocTheme,
  saveDocThemeChoice,
  type DocThemeChoice,
} from "@/lib/docGen/theme";
import { encodeModelChoice, isBiCompatProvider } from "@/utils/providers/modelChoice";
import { gatherDocContext } from "@/utils/docGen.functions";
import { toast } from "sonner";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import {
  ModelFallbackDialog,
  type FallbackChoice,
} from "@/components/playground/ModelFallbackDialog";
import {
  chatFailureText,
  classifyChatFailure,
  modelStepFailureText,
  type ChatFailureReason,
} from "@/lib/chatFailure";
import { userErrorMessage } from "@/lib/userError";
import { TemplateTour, type TourSignals } from "@/components/playground/TemplateTour";
import { SkillSampleTour } from "@/components/playground/SkillSampleTour";
import { InspectorResponse, JsonBlock, JsonValue } from "@/components/playground/InspectorJson";
import { prettyJson } from "@/lib/inspectorStream";
import { ensureSampleAgentsForUser } from "@/lib/sampleAgentsWithSkills";

/** What follows "what failed" when the reason is not one we can name. */
const TRY_AGAIN = "Try again in a moment.";

// Shown as clickable chips on the empty chat state to get people started.
const STARTER_PROMPTS = [
  "What can you help me with?",
  "What data and tools can you access?",
  "Suggest 3 questions I could ask you",
];

/**
 * What an agent's SQL pick lets it read: uploaded tables and warehouse
 * connections, each null when it picked nothing (every one). Saved as
 * tools.toolConfigs.sql_query.
 */
function agentSqlScope(tools: unknown): SqlToolScope {
  const cfg = (
    tools as {
      toolConfigs?: { sql_query?: { table_names?: unknown; connection_names?: unknown } };
    } | null
  )?.toolConfigs?.sql_query;
  return sqlToolScope(
    Array.isArray(cfg?.table_names) ? cfg.table_names : null,
    Array.isArray(cfg?.connection_names) ? cfg.connection_names : null,
  );
}

/**
 * The connection Visual BI answers from when the agent's pick holds no
 * uploaded table (2026-12-17): one of the connections the pick allows, with
 * its tables loaded. Null when there is none the user can read.
 */
async function chatBiWarehouseFor(
  question: string,
  connectionNames: string[] | null,
  userId: string | null,
): Promise<ChatBiWarehouse | null> {
  const token = async () => (await supabase.auth.getSession()).data.session?.access_token ?? "";
  try {
    const listed = await listWarehouseConnections({ data: { access_token: await token() } });
    if (!listed.ok) return null;
    return await resolveChatBiWarehouse({
      question,
      connections: listed.connections,
      connectionNames,
      token,
      userId,
    });
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/_authenticated/playground")({
  validateSearch: (search: Record<string, unknown>) => ({
    agentId: (search.agentId as string) || undefined,
  }),
  component: PlaygroundPage,
  head: () => ({ meta: [{ title: "Agent Chat — AgentSwarms" }] }),
});

type Agent = {
  id: string;
  name: string;
  llm_provider: string;
  llm_model: string;
  system_prompt: string | null;
  tools?: Json;
};
type Conversation = {
  id: string;
  title: string;
  agent_id: string;
  created_at: string;
  /** When it was last used: a message saved, or a rename. The list groups by it. */
  updated_at?: string;
  /** Why its title cannot be read, when its key is gone (R446). */
  unreadable?: string | null;
  /** Its agent's latest reply asked a question the person has not answered. */
  waiting_on_user?: boolean;
};
type Citation = {
  index: number;
  documentId: string;
  documentName: string;
  knowledgeBaseId: string;
  knowledgeBaseName: string;
  snippet: string;
};
// What the answer actually drew on, tagged by kind so a web answer shows links
// and a data answer shows tables. Sent as a trailing `sources` event once the
// text is known; `citations` remains for messages saved before this existed.
type SourceKind = "kb" | "web" | "table" | "mcp" | "tool";
type Source = {
  index: number;
  kind: SourceKind;
  title: string;
  url?: string;
  detail?: string;
  snippet?: string;
  tool?: string;
};
/** A message's metadata column, as this page reads it; each part is checked where it is read. */
type MessageMeta = {
  attachments?: unknown;
  sources?: unknown;
  citations?: unknown;
  widgets?: Json;
  doc?: unknown;
  [key: string]: unknown;
};
type Message = {
  id: string;
  role: string;
  content: string;
  created_at: string;
  metadata?: MessageMeta | null;
  /** Why this message could not be saved to the conversation, when it could not. */
  unsaved?: string;
  /** Why this stored message cannot be read, when its key is gone (R446). */
  unreadable?: string | null;
};

// Hoisted to module scope so helper components (AttachmentChips, ToolEventsPanel)
// can share the exact same shape as the playground component's state.
type PendingImage = {
  kind: "image";
  name: string;
  dataUrl: string;
  /** How it was made smaller to send, shown on its chip; absent when sent as picked. */
  note?: string;
};
type PendingDoc = { kind: "doc"; name: string; text: string };
type PendingAttachment = PendingImage | PendingDoc;
type ToolUiEvent =
  | { type: "tool_call"; name: string; args: string; id: string }
  | {
      type: "tool_result";
      name: string;
      id: string;
      ok: boolean;
      preview: string;
      // The ML tools' result as a table / model list / error, built server-side
      // from the full JSON (the preview is a 400-char slice). Absent otherwise.
      data?: MlToolData;
    };

// Image models can fail mid-conversation when the context grows past their
// token budget — Gemini image models are especially prone to this. When that
// happens, surface a richer toast that points the user at the dedicated
// /image-playground (no history, fresh prompt every run).
function showChatError(message: string, raw: string = message): boolean {
  // Judged on what the provider said; the toast shows it in words.
  const lower = raw.toLowerCase();
  const looksLikeImageError =
    lower.includes("image model returned no image") ||
    lower.includes("max_tokens") ||
    lower.includes("output limit") ||
    (lower.includes("image") && lower.includes("token"));
  if (looksLikeImageError) {
    toast.error(message, {
      duration: 10000,
      description:
        "Image generation in chat hits token limits as conversations grow. Try the Image Playground for a fresh, history-free run.",
      action: {
        label: "Open Image Playground",
        onClick: () => {
          window.location.href = "/image-playground";
        },
      },
    });
    return true;
  }
  return false;
}

function PlaygroundPage() {
  const { user } = useAuth();
  const { agentId } = Route.useSearch();
  const [agents, setAgents] = useState<Agent[]>([]);
  // Why the agent list is empty when its read failed; bumping the attempt
  // reads it again.
  const [agentsError, setAgentsError] = useState<string | null>(null);
  const [agentsAttempt, setAgentsAttempt] = useState(0);
  const [selectedAgent, setSelectedAgent] = useState<string>("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvo, setActiveConvo] = useState<string>("");
  const [messages, setMessages] = useState<Message[]>([]);
  // Whether the lists on screen belong to the selection on screen. FOUND FROM
  // THE SURVEY (R88), the shape R76 fixed on Knowledge Bases: neither list was
  // cleared when its key changed, so the previous agent's conversations and
  // the previous conversation's messages stayed under the new name until the
  // next read landed — and STAYED there when it failed, because the failure
  // path returns after its toast. A read that comes back for a selection no
  // longer on screen is dropped.
  const [convosLoaded, setConvosLoaded] = useState(false);
  // Why no conversation could be started for this agent (R206). Without one the
  // message box is disabled, so the page says so and offers to try again.
  const [convoError, setConvoError] = useState<string | null>(null);
  const [messagesLoaded, setMessagesLoaded] = useState(false);
  const convoReq = useRef(0);
  const messageReq = useRef(0);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  // Visual BI answers: session state seeded from the agent's saved setting.
  // A ref mirrors it so the async post-answer generator reads the live value.
  const [biVisuals, setBiVisuals] = useState(false);
  // Session-scoped tool picks from the composer's Tools menu, keyed by
  // conversation id. Never persisted and never written to the agent — that is
  // the entire point; the permanent switches live in the agent builder.
  const [adhocByConvo, setAdhocByConvo] = useState<Record<string, string[]>>({});
  const biVisualsRef = useRef(false);
  // Sample vs. full data scope for doc generation + the Visual BI widget.
  const [dataScope, setDataScope] = useState<DocScope>("sample");
  // Browser (fast, in-browser) vs Deep (slow, server renderer + AI review).
  const [docMode, setDocMode] = useState<DocGenMode>("fast");
  // The documents' look: AgentSwarms teal until this browser chose another.
  // Read after mount, so the server's render and the first paint agree.
  const [docTheme, setDocTheme] = useState<DocThemeChoice>(DEFAULT_DOC_THEME);
  useEffect(() => {
    setDocTheme(loadDocThemeChoice());
  }, []);
  // Probed once per mount: Deep silently degrades to the browser build when the
  // renderer isn't configured, which looks like "Deep did nothing". Knowing up
  // front lets the control say so instead.
  const [deepStatus, setDeepStatus] = useState<{ available: boolean; reason: string | null }>({
    available: true,
    reason: null,
  });
  // Document generation: the "armed" format turns the chat box into "describe
  // the document" mode; docPhase drives the inline "Preparing…" status.
  const [armedDoc, setArmedDoc] = useState<DocFormat | null>(null);
  const [docPhase, setDocPhase] = useState<"idle" | "gathering" | "planning" | "building">("idle");
  const gatherDocContextFn = useServerFn(gatherDocContext);
  const dataScopeRef = useRef<DocScope>("sample");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // The desktop chat list: dragged wider or narrower, or folded to a rail.
  const chatPane = useChatSidebarPane();
  // Developer inspector (request/tools/trace) — collapsed by default so the
  // chat is the star; the choice is remembered per browser.
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("agentswarms.chat_inspector") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem("agentswarms.chat_inspector", inspectorOpen ? "1" : "0");
    } catch {
      /* private mode */
    }
  }, [inspectorOpen]);
  // The chat follows new text only while the reader is at the bottom
  // (use-stick-to-bottom.ts): scrolling up to read is not undone.
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const { atBottom, jumpToLatest } = useStickToBottom(scrollAreaRef);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Messages are appended to state with a client-generated id the instant
  // they're created (so streaming/optimistic UI has something to key on),
  // but persisted rows get their own Postgres-generated id. This map lets
  // edit/delete/regenerate resolve a message's real DB row id; messages
  // loaded fresh from loadMessages() already carry their real id, so a miss
  // here just falls back to the message's own id (see resolveDbId).
  const dbIdMap = useRef(new Map<string, string>());

  /**
   * Insert one message row and remember its real id.
   *
   * FOUND FROM THE UI. Every insert on this page dropped its error, so a
   * message whose save failed stayed on screen exactly like one that was
   * saved — and was gone after a reload, with nothing ever said. The
   * document path already warned ("built, but not saved"); this is the
   * same warning for every message. The on-screen message is marked, the
   * bubble says it will not survive a reload, and a toast says why.
   */
  async function persistMessage(
    localId: string,
    row: {
      conversation_id: string;
      user_id: string;
      role: string;
      content: string;
      metadata?: Json;
    },
  ): Promise<string | null> {
    // Through the server, which seals it under the user's key (R446).
    const { data, error } = await chatHistory.saveMessage(row);
    if (error || !data?.id) {
      if (error) console.warn("A message was not saved", error);
      const why = error ? userErrorMessage(error, TRY_AGAIN) : "No id came back from the save.";
      setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, unsaved: why } : m)));
      toast.warning("This message was not saved to the conversation", {
        description: `${why} It will not be here after a reload.`,
      });
      return null;
    }
    dbIdMap.current.set(localId, data.id);
    noteChatUsed(
      row.conversation_id,
      row.role === "system" ? undefined : askOf(row.metadata) !== null,
    );
    return data.id;
  }

  // The server marked the conversation used when it saved the message, and
  // whether it now waits on its person; the list follows at once, rather
  // than only after a reload.
  function noteChatUsed(id: string, waiting?: boolean) {
    setConversations((cs) =>
      markChatUsed(cs, id, new Date().toISOString()).map((c) =>
        c.id === id && waiting !== undefined ? { ...c, waiting_on_user: waiting } : c,
      ),
    );
  }

  // Aborts the in-flight /api/chat stream when the user hits "Stop".
  const abortControllerRef = useRef<AbortController | null>(null);
  /** The last "re-ranking is off" shown, so it is said once and not per message. */
  const saidRerankOff = useRef<string | null>(null);
  const saidModelSwap = useRef<string | null>(null);

  // Pending attachments (per turn). Images become vision parts; documents
  // are parsed client-side and inlined into the user message as context.
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [parsingFiles, setParsingFiles] = useState(false);

  // Live tool execution events streamed from /api/chat (event: tool frames).
  // Reset at the start of each turn; the inspector renders them in real time.
  const [toolEvents, setToolEvents] = useState<ToolUiEvent[]>([]);

  // Memory recall surfaced from the last `memory_used` SSE event. Used to
  // render the "Memory: N items recalled" chip on the latest assistant message.
  const [memoryUsed, setMemoryUsed] = useState<{
    messageId: string;
    items: Array<{ id: string; kind: string; content: string; matchScore?: number }>;
    summaryUsed: boolean;
  } | null>(null);

  // When the selected model fails (rate limit / credits), we open this dialog
  // to let the user pick another model and replay the same conversation.
  const [fallbackInfo, setFallbackInfo] = useState<{
    reason: "rate_limit" | "credits" | "error";
    errorMessage?: string;
    history: Message[];
    isFirstUserMessage: boolean;
    failedProvider?: string;
    failedModel?: string;
  } | null>(null);

  // Once the user picks a fallback model in this session, keep using it for
  // subsequent messages so they don't hit the same wall every turn.
  const [overrideModel, setOverrideModel] = useState<{
    provider: string;
    model: string;
    label: string;
  } | null>(null);

  // Approval-related signals for the guided tour.
  const [approvalSignals, setApprovalSignals] = useState<{
    pending: boolean;
    decided: boolean;
  }>({ pending: false, decided: false });

  // Last raw HTTP exchange with /api/chat — exposed in the right inspector
  // so users can see the exact request body and the raw streamed response,
  // which is invaluable when debugging external providers (Gemini, Grok, etc.).
  // A turn that got no reply, and why. FOUND BY THE TEST TEAM (2026-12-22): an
  // agent's refusal was a toast that left after four seconds, and the message
  // stood in the chat as if nobody had answered it.
  const [failedTurn, setFailedTurn] = useState<{ convo: string; text: string } | null>(null);
  // Asks a message's own editor to open; a new object each time asks again.
  const [editAsked, setEditAsked] = useState<{ id: string } | null>(null);
  const [lastExchange, setLastExchange] = useState<{
    requestBody: unknown;
    status: number | null;
    responseHeaders: Record<string, string>;
    responseText: string;
    error?: string;
    startedAt: number;
    durationMs: number | null;
    traceId?: string | null;
    answeredBy?: "visual_bi";
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Idempotently seed the Skill-sample agents the first time this user
      // opens the Playground in this session. Safe no-op if they already exist.
      try {
        const seedFlag = "skill-sample-agents-seeded";
        const already = typeof window !== "undefined" && sessionStorage.getItem(seedFlag) === "1";
        if (!already) {
          // Claim the flag BEFORE awaiting. Written afterwards it guarded
          // nothing: the whole seeding duration was an open window, and a
          // second invocation in that window seeded again. ensureSampleAgents-
          // ForUser is single-flight now too, so this is belt and braces —
          // but a guard set after the work it guards is simply not a guard.
          try {
            sessionStorage.setItem(seedFlag, "1");
          } catch {
            /* private mode — the single-flight guard still applies */
          }
          await ensureSampleAgentsForUser();
        }
      } catch (err) {
        console.warn("[playground] sample-agent seed failed:", err);
      }
      if (cancelled) return;
      const { data, error } = await supabase
        .from("agents")
        .select("id, name, llm_provider, llm_model, system_prompt, tools");
      if (cancelled) return;
      // FOUND IN R191: a failed read left an empty picker under a pulsing
      // "Pick an agent to begin", pointing at a list with nothing in it.
      if (error) console.warn("The agents could not be read", error);
      setAgentsError(error ? userErrorMessage(error, TRY_AGAIN) : null);
      if (error || !data) return;
      setAgents(data as Agent[]);
      if (agentId && data.find((a) => a.id === agentId)) {
        setSelectedAgent(agentId);
      } else if (data.length > 0) {
        setSelectedAgent(data[0].id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId, agentsAttempt]);

  useEffect(() => {
    if (!selectedAgent) return;
    // The previous agent's conversations are not this agent's (R88).
    convoReq.current += 1;
    setConversations([]);
    setConvosLoaded(false);
    loadConversations();
    // a load per agent; the
    // request counter, not the dependency list, keeps an older load from landing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAgent]);

  useEffect(() => {
    if (!activeConvo) return;
    // The previous conversation's messages are not this conversation's (R88).
    messageReq.current += 1;
    setMessages([]);
    setMessagesLoaded(false);
    loadMessages();
    // a load per conversation;
    // the request counter keeps an older load from landing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConvo]);

  // Opening a conversation starts at its newest message.
  useEffect(() => {
    jumpToLatest();
  }, [activeConvo, jumpToLatest]);

  // Poll approvals for the selected agent so the guided tour can tick its
  // approval-related checkpoints in near-real-time.
  //
  // Stored only when an answer changed: each poll stored a new object, so the
  // whole page, every message in it, redrew every 4 seconds while nothing
  // changed (with MarkdownMessage rebuilding each one, a diagram flashed).
  const storeApprovalSignals = (next: { pending: boolean; decided: boolean }) =>
    setApprovalSignals((prev) =>
      prev.pending === next.pending && prev.decided === next.decided ? prev : next,
    );
  useEffect(() => {
    if (!selectedAgent) {
      storeApprovalSignals({ pending: false, decided: false });
      return;
    }
    let cancelled = false;
    const fetchApprovals = async () => {
      const { data } = await supabase
        .from("approvals")
        .select("status")
        .eq("agent_id", selectedAgent);
      if (cancelled || !data) return;
      storeApprovalSignals({
        pending: data.some((a) => a.status === "pending"),
        decided: data.some((a) => a.status === "approved" || a.status === "rejected"),
      });
    };
    fetchApprovals();
    const interval = setInterval(fetchApprovals, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [selectedAgent]);

  async function loadConversations() {
    const req = convoReq.current;
    // Through the server, which opens the sealed titles (R446).
    const { data, error } = await chatHistory.conversationsOf(selectedAgent);
    if (req !== convoReq.current) return; // another agent was picked meanwhile
    // A failed read used to be an empty list — and an empty list creates a
    // fresh "New Chat", so a network blip could bury the real conversations
    // under a new one. A read that fails is said, and creates nothing.
    if (error) {
      console.warn("This agent's conversations could not be loaded", error);
      toast.error("Could not load this agent's conversations", {
        description: userErrorMessage(error, TRY_AGAIN),
      });
      setConvosLoaded(true);
      return;
    }
    setConvosLoaded(true);
    if (data) {
      setConversations(data);
      if (data.length > 0) {
        if (!activeConvo) setActiveConvo(data[0].id);
      } else if (user && selectedAgent) {
        // Auto-create a first conversation so the input is usable.
        // FOUND IN R206: a failed insert was dropped, and the page stood with
        // its message box disabled under "Ask a question, share a task".
        const { data: newConvo, error: insertError } =
          await chatHistory.startConversation(selectedAgent);
        if (insertError || !newConvo) {
          if (insertError) console.warn("A conversation was not started", insertError);
          const why = insertError
            ? userErrorMessage(insertError, TRY_AGAIN)
            : "No conversation came back.";
          setConvoError(why);
          toast.error("Could not start a conversation", { description: why });
          return;
        }
        setConvoError(null);
        setConversations([newConvo as Conversation]);
        setActiveConvo(newConvo.id);
        setMessages([]);
      }
    }
  }

  async function loadMessages() {
    const req = messageReq.current;
    // Through the server, which opens the sealed messages (R446).
    const { data, error } = await chatHistory.messagesOf(activeConvo);
    if (req !== messageReq.current) return; // another conversation was picked
    // A failed read used to leave whatever was on screen, or nothing, with
    // no word — an empty conversation that is not empty.
    if (error) {
      console.warn("This conversation's messages could not be loaded", error);
      toast.error("Could not load this conversation's messages", {
        description: userErrorMessage(error, TRY_AGAIN),
      });
      setMessagesLoaded(true);
      return;
    }
    setMessagesLoaded(true);
    if (data) setMessages(data as Message[]);
  }

  async function createConversation() {
    if (!user || !selectedAgent) return;
    // Leave the chat on screen before the new one exists (R352). The insert
    // takes a moment, and a message sent in it went to the chat that was on
    // screen: saved there, answered there, with that chat's history, while
    // the new chat showed only the reply. With no conversation active the
    // composer is disabled until the new one is ready.
    const previous = activeConvo;
    setActiveConvo("");
    setMessages([]);
    const { data, error } = await chatHistory.startConversation(selectedAgent);
    // FOUND IN R206: New Chat read `error` and never looked at it, so a failed
    // insert did nothing at all.
    if (error || !data) {
      if (error) console.warn("A new chat was not started", error);
      const why = error ? userErrorMessage(error, TRY_AGAIN) : "No conversation came back.";
      setConvoError(why);
      toast.error("Could not start a new chat", { description: why });
      // Back to the chat that was on screen, which reloads its messages.
      setActiveConvo(previous);
      return;
    }
    setConvoError(null);
    setActiveConvo(data.id);
    setMessages([]);
    loadConversations();
  }

  async function renameConversation(id: string, title: string) {
    const t = title.trim().slice(0, 80);
    if (!t) return;
    const { error } = await chatHistory.setTitle(id, t);
    if (error) {
      console.warn("The chat was not renamed", error);
      toast.error(`The chat was not renamed. ${userErrorMessage(error, TRY_AGAIN)}`);
      return;
    }
    // The database moves updated_at on every update of the row, a rename too,
    // so the renamed chat is the last used one after a reload; the list agrees.
    setConversations((cs) =>
      markChatUsed(
        cs.map((c) => (c.id === id ? { ...c, title: t } : c)),
        id,
        new Date().toISOString(),
      ),
    );
  }

  async function deleteConversation(id: string) {
    // The trash icon sits one row away from the chat you are working in, and
    // it used to delete on the first click. `messages.conversation_id` is
    // ON DELETE CASCADE, so that click takes the whole transcript with it —
    // every prompt, every answer, every step of whatever you were in the
    // middle of — and there is no undo, no trash and no export on the way out.
    // A misclick during a session is unrecoverable, which is the one case that
    // earns a question.
    const title = conversations.find((c) => c.id === id)?.title ?? "this chat";
    if (
      !(await confirmAsk({
        title: `Delete "${title}"?`,
        body: "Every message in this chat goes with it. This cannot be undone.",
        actionLabel: "Delete chat",
      }))
    )
      return;
    // FOUND FROM THE UI (R72). The four deletes on this page dropped their
    // error: a message deleted over a rejected request left the screen and
    // was back on the next reload, and so was a chat. A delete that fails is
    // undone on screen and said.
    const { error } = await supabase.from("conversations").delete().eq("id", id);
    if (error) {
      console.warn("The chat was not deleted", error);
      toast.error("Could not delete the chat", {
        description: `${userErrorMessage(error, TRY_AGAIN)} It is still here.`,
      });
      return;
    }
    if (activeConvo === id) {
      setActiveConvo("");
      setMessages([]);
    }
    loadConversations();
  }

  function resolveDbId(id: string): string {
    return dbIdMap.current.get(id) ?? id;
  }

  // Core streaming runner. Re-used by initial sends and "retry with another model".
  // Returns { ok: true } on success or { ok: false, status, errorMessage } on failure.
  async function runChatRequest(opts: {
    historySnapshot: Message[];
    isFirstUserMessage: boolean;
    providerOverride?: string;
    modelOverride?: string;
  }): Promise<
    | { ok: true }
    | {
        ok: false;
        status: number;
        /** What the person is told. */
        errorMessage: string;
        /** What the route or provider said, for judging the failure. */
        rawMessage?: string;
        reason: ChatFailureReason;
      }
  > {
    if (!user || !activeConvo) {
      return { ok: false, status: 0, errorMessage: "No active conversation", reason: "error" };
    }
    const agent = agents.find((a) => a.id === selectedAgent);
    const provider =
      opts.providerOverride || overrideModel?.provider || agent?.llm_provider || "openrouter";
    const model = opts.modelOverride || overrideModel?.model || agent?.llm_model || "";

    setThinking(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const assistantId = crypto.randomUUID();
    let assistantContent = "";
    let firstTokenReceived = false;
    let citations: Citation[] = [];
    let sources: Source[] = [];
    // What the agent's output guardrails said about this answer (a missing
    // citation, a redaction), shown under it and kept with it.
    let guardrailWarnings: string[] = [];
    // The clarifying question this reply ended on, if it asked one.
    let ask: AskUser | null = null;

    const startedAt = Date.now();
    // Ad-hoc tools for THIS conversation. The diagram "tool" is client-side
    // (a system-prompt nudge + inline mermaid rendering); everything else
    // rides in extraTools, which /api/chat unions on top of the agent's saved
    // toggles without touching them.
    const adhocForConvo = adhocByConvo[activeConvo] ?? [];
    const adhocServerTools = adhocForConvo.filter((t) => t !== DIAGRAM_TOOL_ID);
    const diagramArmed = adhocForConvo.includes(DIAGRAM_TOOL_ID);
    const baseSystemPrompt = agent?.system_prompt || undefined;
    const requestBody = {
      agentId: selectedAgent || undefined,
      extraTools: adhocServerTools.length > 0 ? adhocServerTools : undefined,
      // Pass the active conversation id so the chat route can load STM
      // (rolling summary + sliding window) and persist post-turn extraction.
      conversationId: activeConvo || undefined,
      provider,
      model,
      // A question card can be answered here, so the agent may ask one; never
      // twice in a row (src/lib/askUser.ts).
      askUser: !askedLastTurn(opts.historySnapshot),
      systemPrompt: diagramArmed
        ? [baseSystemPrompt, DIAGRAM_SYSTEM_NOTE].filter(Boolean).join("\n\n")
        : baseSystemPrompt,
      messages: opts.historySnapshot.map((m) => {
        // If the message has attachments stashed in metadata, render them as
        // multi-part content (vision parts for images, inlined text blocks
        // prefacing the user text for documents).
        const att: PendingAttachment[] = Array.isArray(m.metadata?.attachments)
          ? (m.metadata!.attachments as PendingAttachment[])
          : [];
        const role = m.role === "assistant" ? "assistant" : "user";
        if (att.length === 0) {
          return { role, content: m.content };
        }
        const parts: Array<
          { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
        > = [];
        const docs = att.filter((a): a is PendingDoc => a.kind === "doc");
        for (const d of docs) {
          // Cut to what is sent, and saying so, so the answer can say so too.
          parts.push({ type: "text", text: docForModel(d.name, d.text) });
        }
        if (m.content?.trim()) parts.push({ type: "text", text: m.content });
        for (const a of att) {
          if (a.kind === "image") {
            // Named, so the model can say which picture it means, and a
            // model not sent it can say which one it did not see.
            parts.push({ type: "text", text: `[Attached image: ${a.name}]` });
            parts.push({ type: "image_url", image_url: { url: a.dataUrl } });
          }
        }
        return { role, content: parts };
      }),
    };
    const displayRequestBody = requestBody;
    setLastExchange({
      requestBody: displayRequestBody,
      status: null,
      responseHeaders: {},
      responseText: "",
      startedAt,
      durationMs: null,
    });

    let rawResponseText = "";
    let respStatus: number | null = null;
    const respHeaders: Record<string, string> = {};
    let traceId: string | null = null;

    try {
      // Visual BI mode: answer data questions with the BI analyst FIRST — a
      // data-grounded narrative + chart computed from the user's own data —
      // instead of letting a data-unaware agent reply. That agent reply was the
      // source of two problems the user hit: it cited irrelevant KB how-to docs,
      // and it forced a visible "wrong answer, then suddenly corrected" swap.
      // We fall through to the normal agent path when the question isn't
      // answerable from data (BI returns nothing), so ordinary chat, KB Q&A and
      // attachments still work with real citations and token streaming.
      if (biVisualsRef.current) {
        const lastUserMsg = [...opts.historySnapshot].reverse().find((m) => m.role === "user");
        const hasAttachments =
          Array.isArray(lastUserMsg?.metadata?.attachments) &&
          (lastUserMsg!.metadata!.attachments as unknown[]).length > 0;
        const q = lastUserMsg?.content ?? "";
        // The agent's own guardrails, as /api/chat would apply them (R615).
        // Visual BI answers FOR the agent, before /api/chat is asked, so
        // without this a topic the agent refuses was answered, and a value
        // the agent removes before the model reached the analyst's model and
        // its trace as typed.
        const guardrails = parseGuardrails(
          (agent?.tools as { guardrails?: unknown } | undefined)?.guardrails,
        );
        const guarded = guardVisualBiQuestion(
          q,
          // Everything BEFORE this question, so a follow-up can be resolved
          // into a standalone one. Without it "show me this as a bar chart"
          // reached a stateless analyst with no subject, produced nothing,
          // and fell through to the agent — which replied by explaining how
          // to draw the chart manually on /data-sql.
          opts.historySnapshot
            .filter((m) => m !== lastUserMsg && typeof m.content === "string" && m.content.trim())
            .map((m) => ({
              role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
              content: m.content,
            })),
          guardrails,
        );
        // A question the agent refuses goes to the agent, which refuses it in
        // its own words and records the turn, as with Visual BI off.
        if (q && !hasAttachments && guarded.run) {
          // The tables the agent's SQL pick lets it read (R613's one rule):
          // nothing picked is every dataset, a connection-only pick is none.
          const biScope = agentSqlScope(agent?.tools);
          const biModel = docGenModelChoice();
          const bi = await generateChatWidget(guarded.question, {
            scope: dataScopeRef.current,
            // Same model as the conversation. Without this the analyst ran on
            // /api/bi's fallback, so Visual BI could fail on a model the user
            // never chose while the chat around it worked fine.
            model: biModel,
            history: guarded.history,
            tables: biScope.tables,
            // An agent whose data is a connection gets its charts from it.
            warehouse: (question) =>
              chatBiWarehouseFor(question, biScope.connections, user?.id ?? null),
          });
          if (bi.narrative?.trim() || bi.widgets.length > 0) {
            // The answer as the agent's output guardrails let it out: the
            // sentence masked or withheld as an agent answer would be, and the
            // chart's labels with it.
            const answer = guardVisualBiAnswer(
              bi.narrative?.trim() || "Here's what your data shows.",
              bi.widgets,
              guardrails,
            );
            const content = answer.text;
            // The analyst answers from the user's data, so it carries no KB
            // citations — but it does cite the TABLE it read and the SELECT it
            // ran, the same way the agent's sql_query tool does. Without that
            // a chart and a confident sentence arrived with no provenance at
            // all, while the identical question answered by the tool showed
            // both.
            const meta: Record<string, unknown> = {};
            if (answer.widgets.length > 0) meta.widgets = answer.widgets;
            if (bi.sources.length > 0 && !answer.blocked) meta.sources = bi.sources;
            if (answer.warnings.length > 0) meta.guardrailWarnings = answer.warnings;
            setMessages((prev) => [
              ...prev,
              {
                id: assistantId,
                role: "assistant",
                content,
                created_at: new Date().toISOString(),
                metadata: meta,
              },
            ]);
            setLastExchange({
              // What Visual BI was asked. The agent's /api/chat body was shown
              // here, under "POST /api/chat", for a request never sent (R615).
              requestBody: {
                answeredBy: "Visual BI",
                question: guarded.question,
                model: biModel ?? null,
                rows: dataScopeRef.current,
                datasets: biScope.tables ?? "every dataset you can read",
                connections: biScope.connections ?? "every connection you can read",
              },
              status: 200,
              responseHeaders: {},
              responseText: "Answered by the Visual BI analyst (plan → SQL → execute).",
              startedAt,
              durationMs: Date.now() - startedAt,
              traceId: null,
              answeredBy: "visual_bi",
            });
            await persistMessage(assistantId, {
              conversation_id: activeConvo,
              user_id: user.id,
              role: "assistant",
              content,
              metadata: meta as unknown as Json,
            });
            if (opts.isFirstUserMessage && lastUserMsg) {
              await chatHistory.setTitle(activeConvo, lastUserMsg.content.slice(0, 50));
              loadConversations();
            }
            return { ok: true };
          }
          // BI ran and produced nothing, so the agent answers instead. Tell it
          // that, or it recommends building the chart by hand on another page
          // while the Visual BI toggle sits lit in front of the user.
          requestBody.systemPrompt = requestBody.systemPrompt
            ? `${requestBody.systemPrompt}\n\n${BI_FELL_THROUGH_NOTE}`
            : BI_FELL_THROUGH_NOTE;
        }
      }

      const { data: sessionData } = await supabase.auth.getSession();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (sessionData.session?.access_token) {
        headers.Authorization = `Bearer ${sessionData.session.access_token}`;
      }
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
      respStatus = resp.status;
      resp.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });
      traceId = resp.headers.get("x-trace-id");
      // The chat's model was not sent the attached images, and why: it does
      // not read them, or this app cannot tell, or the provider is one this
      // app does not send images to. The model is told too, in their place.
      const imagesNotSent = resp.headers.get("x-images-not-sent");
      if (resp.ok && imagesNotSent) {
        toast.warning("The images were not sent to the model", {
          description: `${safeDecode(imagesNotSent)}. Pick a model that reads images to ask about them.`,
          duration: 12000,
        });
      }

      // The agent's re-ranker did not run. The answer stands on the order search
      // gave; whoever chose the model should know it is doing nothing. Once a
      // visit, not once a message.
      const rerankOff = resp.headers.get("x-rerank-off");
      if (resp.ok && rerankOff && saidRerankOff.current !== rerankOff) {
        saidRerankOff.current = rerankOff;
        const why = safeDecode(rerankOff).replace(/^re-ranking is off: /, "");
        toast.warning("Re-ranking is off for this agent", {
          description: `${why} Its knowledge base answers are in search order. Change the re-rank model in the agent's settings.`,
          duration: 12000,
        });
      }

      // Another model answered than the one this agent names: withdrawn by its
      // provider, not allowed, or with no key. The answer may be fine; whoever
      // chose the model should know. Once a visit for each, as above.
      const swap = modelSwap(resp.headers.get("x-model-fallback"));
      if (resp.ok && swap && saidModelSwap.current !== swap.from) {
        saidModelSwap.current = swap.from;
        toast.warning(`${swap.to} answered, not ${swap.from}`, {
          description: `${swap.reason}. Choose another model in the agent's settings.`,
          duration: 12000,
        });
      }

      if (!resp.ok || !resp.body) {
        const errText = await resp.text();
        rawResponseText = errText;
        let errMsg = `Request failed (${resp.status})`;
        let errBody: unknown = null;
        try {
          const j = JSON.parse(errText);
          errBody = j;
          // Prefer the human-readable message (e.g. IAM model_not_allowed).
          if (j?.message) errMsg = j.message;
          else if (j?.error) errMsg = j.error;
        } catch {
          /* ignore */
        }
        setLastExchange({
          requestBody: displayRequestBody,
          status: respStatus,
          responseHeaders: respHeaders,
          responseText: rawResponseText,
          error: errMsg,
          startedAt,
          durationMs: Date.now() - startedAt,
          traceId,
        });
        // A budget cap or a model rule is the platform's refusal, not the
        // provider's: no fallback model helps, and the provider did not say it.
        const reason = classifyChatFailure(resp.status, errBody, errMsg);
        // The route's own refusals are its sentences; anything else is the
        // provider's or the server's text, said in words (the inspector keeps
        // the whole response).
        console.warn(`The chat turn failed (${resp.status})`, errText);
        const rawMessage = errMsg;
        if (reason !== "platform") errMsg = chatFailureText(resp.status, errMsg, provider);
        return { ok: false, status: resp.status, errorMessage: errMsg, rawMessage, reason };
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let textBuffer = "";
      let currentEvent: string | null = null;
      // A turn that failed after its headers went early (R481) says so as an
      // event, with the status it would have had.
      let streamError: { message: string; status: number } | null = null;

      const appendDelta = (delta: string) => {
        assistantContent += delta;
        if (!firstTokenReceived) {
          firstTokenReceived = true;
          setMessages((prev) => [
            ...prev,
            {
              id: assistantId,
              role: "assistant",
              content: assistantContent,
              created_at: new Date().toISOString(),
              metadata:
                citations.length > 0 || ask
                  ? { ...(citations.length > 0 ? { citations } : {}), ...(ask ? { ask } : {}) }
                  : undefined,
            },
          ]);
        } else {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: assistantContent } : m)),
          );
        }
      };

      const applySources = (srcs: Source[]) => {
        sources = srcs;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, metadata: { ...(m.metadata || {}), sources: srcs } } : m,
          ),
        );
      };

      const applyGuardrailWarnings = (warnings: string[]) => {
        guardrailWarnings = warnings;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, metadata: { ...(m.metadata || {}), guardrailWarnings: warnings } }
              : m,
          ),
        );
      };

      const applyCitations = (cits: Citation[]) => {
        citations = cits;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, metadata: { ...(m.metadata || {}), citations: cits } }
              : m,
          ),
        );
      };

      // Read to the end of the stream, not to [DONE] — see the note there.
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunkText = decoder.decode(value, { stream: true });
        rawResponseText += chunkText;
        textBuffer += chunkText;

        let newlineIndex: number;
        while ((newlineIndex = textBuffer.indexOf("\n")) !== -1) {
          let line = textBuffer.slice(0, newlineIndex);
          textBuffer = textBuffer.slice(newlineIndex + 1);
          if (line.endsWith("\r")) line = line.slice(0, -1);
          if (line.startsWith(":")) continue;
          if (line.trim() === "") {
            currentEvent = null;
            continue;
          }
          if (line.startsWith("event: ")) {
            currentEvent = line.slice(7).trim();
            continue;
          }
          if (!line.startsWith("data: ")) continue;
          const jsonStr = line.slice(6).trim();
          if (jsonStr === "[DONE]") {
            // Do NOT stop reading here. Events that depend on the finished
            // answer — `sources`, and the guardrail rewrite/warning — are
            // appended AFTER the gateway's [DONE], so breaking out at this
            // point silently discarded them. The stream ends when the reader
            // reports done; every wrapper closes its controller.
            continue;
          }
          try {
            const parsed = JSON.parse(jsonStr);
            if (currentEvent === "error") {
              streamError = {
                message: typeof parsed?.error === "string" ? parsed.error : "The chat failed",
                status: typeof parsed?.status === "number" ? parsed.status : 502,
              };
              continue;
            }
            if (currentEvent === "citations") {
              if (Array.isArray(parsed?.citations)) applyCitations(parsed.citations as Citation[]);
              continue;
            }
            if (currentEvent === "sources") {
              if (Array.isArray(parsed?.sources)) applySources(parsed.sources as Source[]);
              continue;
            }
            if (currentEvent === "guardrail_warning") {
              if (Array.isArray(parsed?.warnings)) {
                applyGuardrailWarnings(
                  (parsed.warnings as unknown[]).filter((w): w is string => typeof w === "string"),
                );
              }
              continue;
            }
            if (currentEvent === "ask") {
              // The question this reply ends on; its words follow as text.
              // Words the model wrote first already have their message.
              const asked = askOf({ ask: parsed });
              ask = asked;
              if (asked) {
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantId
                      ? { ...m, metadata: { ...(m.metadata || {}), ask: asked } }
                      : m,
                  ),
                );
              }
              continue;
            }
            if (currentEvent === "tool") {
              // Real-time tool execution event from the server-side loop.
              setToolEvents((prev) => [...prev, parsed as ToolUiEvent]);
              continue;
            }
            if (currentEvent === "memory_used") {
              // Memory recall preamble from the chat route — chip rendered on
              // the assistant message we're about to stream. Read in the
              // route's own field names (memoryRecall.ts).
              setMemoryUsed({ messageId: assistantId, ...memoryRecallFrom(parsed) });
              continue;
            }
            const content = parsed.choices?.[0]?.delta?.content as string | undefined;
            if (content) appendDelta(content);
          } catch {
            textBuffer = line + "\n" + textBuffer;
            break;
          }
        }
      }

      setLastExchange({
        requestBody: displayRequestBody,
        status: respStatus,
        responseHeaders: respHeaders,
        responseText: rawResponseText,
        startedAt,
        durationMs: Date.now() - startedAt,
        traceId,
      });

      if (streamError) {
        console.warn(`The chat turn failed (${streamError.status})`, streamError.message);
        return {
          ok: false,
          status: streamError.status,
          errorMessage: chatFailureText(streamError.status, streamError.message, provider),
          rawMessage: streamError.message,
          reason: "error",
        };
      }
      if (!assistantContent) {
        return {
          ok: false,
          status: 502,
          errorMessage: chatFailureText(502, "Empty response from model", provider),
          reason: "error",
        };
      }
      // An output guardrail that changed or flagged the reply speaks for its
      // words; the card, built from the question as asked, would not. Such a
      // reply is shown as its guarded text alone.
      if (ask && guardrailWarnings.length > 0) {
        ask = null;
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== assistantId || !m.metadata) return m;
            const rest = { ...m.metadata };
            delete rest.ask;
            return { ...m, metadata: rest };
          }),
        );
      }

      await persistMessage(assistantId, {
        conversation_id: activeConvo,
        user_id: user.id,
        role: "assistant",
        content: assistantContent,
        metadata: {
          ...(citations.length > 0 ? { citations } : {}),
          ...(sources.length > 0 ? { sources } : {}),
          ...(guardrailWarnings.length > 0 ? { guardrailWarnings } : {}),
          ...(ask ? { ask } : {}),
        } as unknown as Json,
      });

      // (Visual BI answers are produced up-front by the BI-first branch above;
      // reaching here means either BI is off or the question wasn't answerable
      // from data, so the agent's own reply + its KB citations stand.)

      if (opts.isFirstUserMessage) {
        const lastUser = [...opts.historySnapshot].reverse().find((m) => m.role === "user");
        if (lastUser) {
          await chatHistory.setTitle(activeConvo, lastUser.content.slice(0, 50));
          loadConversations();
        }
      }
      return { ok: true };
    } catch (err) {
      // User hit "Stop" — keep whatever text streamed so far instead of
      // treating this as a failure. Mirrors ChatGPT/Claude's stop behavior.
      if (err instanceof DOMException && err.name === "AbortError") {
        setLastExchange({
          requestBody: displayRequestBody,
          status: respStatus,
          responseHeaders: respHeaders,
          responseText: rawResponseText,
          startedAt,
          durationMs: Date.now() - startedAt,
          traceId,
        });
        if (assistantContent) {
          await persistMessage(assistantId, {
            conversation_id: activeConvo,
            user_id: user.id,
            role: "assistant",
            content: assistantContent,
            metadata: {
              ...(citations.length > 0 ? { citations } : {}),
              ...(sources.length > 0 ? { sources } : {}),
              ...(guardrailWarnings.length > 0 ? { guardrailWarnings } : {}),
            } as unknown as Json,
          });
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== assistantId));
        }
        return { ok: true };
      }
      const message = err instanceof Error ? err.message : "Failed to get response";
      setLastExchange({
        requestBody: displayRequestBody,
        status: respStatus,
        responseHeaders: respHeaders,
        responseText: rawResponseText,
        error: message,
        startedAt,
        durationMs: Date.now() - startedAt,
        traceId,
      });
      // Drop the streamed assistant placeholder so we don't leave a half message.
      setMessages((prev) => prev.filter((m) => m.id !== assistantId));
      console.error("The chat turn failed", err);
      return {
        ok: false,
        status: 0,
        errorMessage: chatFailureText(0, message, provider),
        rawMessage: message,
        reason: "error",
      };
    } finally {
      setThinking(false);
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }
  }

  function stopGeneration() {
    abortControllerRef.current?.abort();
  }

  async function handleFilesPicked(files: File[]) {
    setParsingFiles(true);
    const next: PendingAttachment[] = [];
    // Every image this chat will send with its next turn: the ones in the
    // history so far (each turn sends them all again), the ones waiting in
    // the composer, and the ones picked just now. The same count /api/chat
    // refuses on, so a refusal comes here, naming the file, not at Send.
    const held = { images: 0, chars: 0 };
    for (const m of messages) {
      const att = Array.isArray(m.metadata?.attachments)
        ? (m.metadata!.attachments as PendingAttachment[])
        : [];
      for (const a of att) {
        if (a.kind === "image") {
          held.images++;
          held.chars += a.dataUrl.length;
        }
      }
    }
    for (const a of attachments) {
      if (a.kind === "image") {
        held.images++;
        held.chars += a.dataUrl.length;
      }
    }
    for (const f of files) {
      const isImage = f.type.startsWith("image/");
      try {
        if (isImage) {
          const { dataUrl, resized } = await prepareChatImage(f);
          const refusal = imageRefusal(f.name, dataUrl.length, held);
          if (refusal) {
            toast.error(refusal, { duration: 12000 });
            continue;
          }
          held.images++;
          held.chars += dataUrl.length;
          next.push({
            kind: "image",
            name: f.name,
            dataUrl,
            note: resized
              ? `made smaller: ${resized.width} × ${resized.height}, ${formatSize(dataUrlBytes(dataUrl))} (was ${formatSize(f.size)})`
              : undefined,
          });
        } else {
          const text = await parseFileToText(f);
          if (!text.trim()) {
            toast.warning(`${f.name}: no text extracted`);
            continue;
          }
          const cut = docCutNote(text);
          if (cut) toast.info(`${f.name}: only the ${cut} are sent to the model.`);
          next.push({ kind: "doc", name: f.name, text });
        }
      } catch (err) {
        console.warn(`${f.name} could not be read`, err);
        toast.error(
          `${f.name} could not be read. ${userErrorMessage(err, "It may be damaged, or in a format this page cannot read.")}`,
        );
      }
    }
    if (next.length > 0) setAttachments((prev) => [...prev, ...next]);
    setParsingFiles(false);
  }

  // Shared tail for every call site that kicks off a runChatRequest: opens
  // the model-fallback dialog on rate-limit/credits, otherwise toasts.
  async function runAndHandleFallback(opts: {
    historySnapshot: Message[];
    isFirstUserMessage: boolean;
    providerOverride?: string;
    modelOverride?: string;
  }) {
    const agent = agents.find((a) => a.id === selectedAgent);
    // Sending, editing or regenerating: the reader wants to see the reply,
    // or why there is none.
    setFailedTurn(null);
    const convo = activeConvo;
    jumpToLatest();
    const result = await runChatRequest(opts);
    if (!result.ok) {
      if (result.reason === "rate_limit" || result.reason === "credits") {
        // Don't toast — open the model picker so the user can keep going.
        // Closed without a choice, the reason stands under the message.
        setFailedTurn({ convo, text: result.errorMessage });
        setFallbackInfo({
          reason: result.reason,
          errorMessage: result.errorMessage,
          history: opts.historySnapshot,
          isFirstUserMessage: opts.isFirstUserMessage,
          failedProvider:
            opts.providerOverride || overrideModel?.provider || agent?.llm_provider || "openrouter",
          failedModel: opts.modelOverride || overrideModel?.model || agent?.llm_model || "",
        });
      } else {
        if (!showChatError(result.errorMessage, result.rawMessage)) {
          setFailedTurn({ convo, text: result.errorMessage });
          jumpToLatest();
        }
      }
    }
  }

  /**
   * The model doc generation should plan with: the one this conversation is
   * already using.
   *
   * Without this it sent nothing, and /api/bi fell back to the integration's
   * default model — so a chat running happily on a free model could still fail
   * document generation with "AI credits exhausted", because the fallback was a
   * paid model the account had no credit for. Only BI-compatible providers can
   * execute there; for anything else we send nothing and let the endpoint pick,
   * which is the old behaviour.
   */
  function docGenModelChoice(): string | undefined {
    const agent = agents.find((a) => a.id === selectedAgent);
    const provider = overrideModel?.provider || agent?.llm_provider || "";
    const model = overrideModel?.model || agent?.llm_model || "";
    if (!provider || !model || !isBiCompatProvider(provider)) return undefined;
    return encodeModelChoice(provider, model);
  }

  // Generate a document from a typed description (the chat box, in "armed" mode)
  // — gather connected KB/data context, plan it, and build a real editable file.
  async function runDocGen(format: DocFormat, prompt: string) {
    const { data: sess } = await supabase.auth.getSession();
    const token = sess.session?.access_token;
    if (!token) {
      toast.error("Please sign in again");
      return;
    }
    const docModel = docGenModelChoice();
    // What the document may read: the agent's pick, as for its charts. The
    // planner was told only those tables, while what it wrote ran over every
    // dataset, and a connection-only agent's own connection was never read.
    const docPick = agentSqlScope(agents.find((a) => a.id === selectedAgent)?.tools);
    const docData: DocDataScope = {
      tables: docPick.tables,
      // The person's prompt too: it names the table the document is about,
      // where a deck's chart questions often do not, and a connection's
      // tables are narrowed, and their values read, by the tables named.
      warehouse: (question) =>
        chatBiWarehouseFor(`${prompt}\n${question}`, docPick.connections, user?.id ?? null),
    };
    try {
      setDocPhase("gathering");
      const ctx = await gatherDocContextFn({
        data: { access_token: token, prompt, agent_id: selectedAgent || undefined },
      });
      if (!ctx.ok) throw new Error(ctx.error);
      // The prompt asked for live figures and the search came back empty. The
      // document itself is told not to fabricate sources, but the person who
      // asked has to hear it too — a BoQ of unverified prices is exactly the
      // kind of file that gets forwarded to a customer.
      if (ctx.context.webAttempted && !ctx.context.web?.length) {
        toast.warning("Web research found nothing — figures won't be sourced", {
          description:
            (ctx.context.webNote ?? "The search returned no usable results.") +
            " Treat any prices or external facts in this document as unverified.",
          duration: 12000,
        });
      }
      setDocPhase("planning");
      const plan = await planDocument(format, {
        prompt,
        context: ctx.context,
        scope: dataScope,
        model: docModel,
        // Deep is not just a different renderer — it commissions a bigger,
        // more varied deck. Without this the plan was identical to Fast's.
        mode: docMode,
        conversation: messages.map((m) => ({
          role: m.role === "user" ? "user" : ("assistant" as const),
          content: m.content,
        })),
      });
      setDocPhase("building");
      // The look the person chose, resolved once, for whichever builder runs.
      // The model no longer picks a deck's colours.
      (plan as { theme?: unknown }).theme = resolveDocTheme(docTheme);
      const fileBase =
        prompt
          .slice(0, 40)
          .replace(/[^\w.-]+/g, "-")
          .replace(/^-+|-+$/g, "") || "document";
      let built: BuiltDoc;
      if (format === "pptx")
        built = await buildPptxDoc(plan as PptxPlan, fileBase, token, docMode, docModel, docData);
      else if (format === "docx")
        built = await buildDocxDoc(plan as DocxPlan, fileBase, token, docMode);
      else {
        const materialized = {
          ...(await materializeXlsxPlan(plan as XlsxPlan, dataScope, {
            model: docModel,
            data: docData,
          })),
          theme: resolveDocTheme(docTheme),
        };
        // A silent repair hides a defect nobody will ever fix, and the person
        // about to send this workbook on deserves to know a cell moved or a
        // formula was left out. Said in a toast, and kept on the card.
        const repairs = materialized.repairs ?? [];
        if (repairs.length) {
          toast.info(
            repairs.length === 1
              ? "Fixed the workbook in one place"
              : `Fixed the workbook in ${repairs.length} places`,
            { description: `${repairs.join("; ")}.`, duration: 9000 },
          );
        }
        built = await buildXlsxDoc(materialized, fileBase, token, docMode);
        if (repairs.length) built = { ...built, notes: [...(built.notes ?? []), ...repairs] };
        // A sheet that could not be filled says why on the card, in full.
        if (materialized.notes?.length) {
          built = { ...built, notes: [...materialized.notes, ...(built.notes ?? [])] };
        }
      }
      // Show the result as a preview card in chat (thumbnail + download button)
      // instead of auto-downloading. The blob URL lives for this session; the
      // file is also kept in the private `chat-docs` bucket so the Download
      // button still works after a reload, until the agent's retention window
      // purges it. The server stores it encrypted under this user's key (R441).
      const url = URL.createObjectURL(built.blob);
      const docId = crypto.randomUUID();
      let path: string | undefined;
      if (user) {
        try {
          const res = await fetch(`/api/chat-docs?doc=${docId}&format=${format}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": DOC_MIME[format] },
            body: built.blob,
          });
          const out = (await res.json().catch(() => ({}))) as { path?: string; error?: string };
          if (res.ok && out.path) path = out.path;
          else {
            // Said, not swallowed: without it the Download button would stop
            // working after a reload with no word why.
            if (out.error) console.warn("The document was not stored", out.error);
            toast.warning("Document built, but not kept for later", {
              description: `${out.error ? userErrorMessage(out.error, TRY_AGAIN) : TRY_AGAIN} Download it now — it won't be here after a reload.`,
              duration: 12000,
            });
          }
        } catch {
          /* server unreachable → session-only download */
        }
      }
      const docMeta = {
        format,
        filename: built.filename,
        thumb: built.thumb,
        path,
        ...(built.notes?.length ? { notes: built.notes } : {}),
      };
      setMessages((prev) => [
        ...prev,
        {
          id: docId,
          role: "assistant",
          content: `Here's your ${DOC_FORMAT_LABEL[format]} — **${built.filename}**`,
          created_at: new Date().toISOString(),
          metadata: { doc: { ...docMeta, url } },
        },
      ]);
      // Awaited, not fire-and-forget: this insert is the ONLY thing that keeps
      // the document in the conversation after a reload, and a silent failure
      // looks exactly like the feature not saving anything.
      if (activeConvo && user) {
        const { data: savedDoc, error: saveErr } = await chatHistory.saveMessage({
          conversation_id: activeConvo,
          role: "assistant",
          content: `Here's your ${DOC_FORMAT_LABEL[format]} — **${built.filename}**`,
          metadata: { doc: docMeta } as unknown as Json,
        });
        if (savedDoc?.id) {
          dbIdMap.current.set(docId, savedDoc.id);
          noteChatUsed(activeConvo);
        }
        if (saveErr) {
          console.warn("The document message was not saved", saveErr);
          toast.warning("Document built, but not saved to this conversation", {
            description: `${userErrorMessage(saveErr, TRY_AGAIN)} Download it now — it won't be here after a reload.`,
            duration: 12000,
          });
        }
      } else {
        toast.warning("Document built, but there's no conversation to save it to", {
          description: "Download it now — it won't be here after a reload.",
          duration: 10000,
        });
      }
    } catch (e) {
      // The planner's, the builder's or the server's own text was the toast
      // and the message. It goes to the console; both say it in words.
      console.error("The document was not built", e);
      const reason = modelStepFailureText(e, TRY_AGAIN);
      toast.error(`The ${DOC_FORMAT_LABEL[format]} file was not built. ${reason}`, {
        duration: 10000,
      });
      // Also leave it in the conversation. A toast disappears, and a failed
      // generation that only toasted read as "it showed planning, then nothing
      // happened" — the prompt was still sitting there with no reply next to it.
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: `I couldn't build that ${DOC_FORMAT_LABEL[format]}.\n\n**${reason}**`,
          created_at: new Date().toISOString(),
        },
      ]);
    } finally {
      setDocPhase("idle");
    }
  }

  async function sendMessage() {
    // Document mode: a format is armed, so the typed text is the doc description.
    if (armedDoc) {
      const p = input.trim();
      if (!p) {
        toast.error("Describe what the document should contain");
        return;
      }
      const fmt = armedDoc;
      setInput("");
      if (textareaRef.current) textareaRef.current.style.height = "auto";
      setArmedDoc(null);
      // Record the request as a real turn. It used to go straight into
      // runDocGen, so the prompt was never shown OR saved — the conversation
      // jumped from nothing to a document with no sign of what was asked for.
      const isFirstDocMessage = messages.length === 0;
      const docPrompt: Message = {
        id: crypto.randomUUID(),
        role: "user",
        content: p,
        created_at: new Date().toISOString(),
        metadata: { docRequest: fmt },
      };
      jumpToLatest();
      setMessages((prev) => [...prev, docPrompt]);
      if (activeConvo && user) {
        await persistMessage(docPrompt.id, {
          conversation_id: activeConvo,
          user_id: user.id,
          role: "user",
          content: p,
          metadata: { docRequest: fmt } as unknown as Json,
        });
        // Doc-gen never went through the normal reply path, so a conversation
        // that only ever generated documents stayed titled "New Chat".
        if (isFirstDocMessage) {
          await chatHistory.setTitle(activeConvo, p.slice(0, 50));
          loadConversations();
        }
      }
      await runDocGen(fmt, p);
      return;
    }
    if ((!input.trim() && attachments.length === 0) || !activeConvo || !user) return;
    const userMsg = input.trim();
    const turnAttachments = attachments;
    setInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    setAttachments([]);
    await sendTurn(userMsg, turnAttachments);
  }

  // An answer picked on a question card is the person's next message. What
  // they were typing in the composer stays there.
  async function sendAnswer(text: string) {
    if (thinking || !text.trim() || !activeConvo || !user) return;
    await sendTurn(text.trim(), []);
  }

  async function sendTurn(userMsg: string, turnAttachments: PendingAttachment[]) {
    if (!activeConvo || !user) return;
    setToolEvents([]);
    setMemoryUsed(null);

    const isFirstMessage = messages.length === 0;

    const tempUserMsg: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: userMsg,
      created_at: new Date().toISOString(),
      metadata: turnAttachments.length > 0 ? { attachments: turnAttachments } : undefined,
    };
    const historySnapshot = [...messages, tempUserMsg];
    setMessages(historySnapshot);

    // Persist a textual summary of attachments alongside the user content
    // so the conversation history remains intelligible after reload.
    const attachmentSummary =
      turnAttachments.length > 0
        ? "\n\n" +
          turnAttachments
            .map((a) => {
              if (a.kind === "image") return `📎 image: ${a.name}`;
              const cut = docCutNote(a.text);
              return `📎 document: ${a.name}${cut ? ` (${cut} sent)` : ""}`;
            })
            .join("\n")
        : "";
    await persistMessage(tempUserMsg.id, {
      conversation_id: activeConvo,
      user_id: user.id,
      role: "user",
      content: userMsg + attachmentSummary,
    });

    await runAndHandleFallback({ historySnapshot, isFirstUserMessage: isFirstMessage });
  }

  async function retryWithModel(choice: FallbackChoice) {
    if (!fallbackInfo) return;
    const info = fallbackInfo;
    setFallbackInfo(null);
    // Remember choice for the rest of the session.
    setOverrideModel({ provider: choice.provider, model: choice.model, label: choice.label });
    toast.info(`Retrying with ${choice.label}…`);
    await runAndHandleFallback({
      historySnapshot: info.history,
      isFirstUserMessage: info.isFirstUserMessage,
      providerOverride: choice.provider,
      modelOverride: choice.model,
    });
  }

  // Regenerate: re-run the last assistant reply with the same model. Drops
  // the old assistant row (state + DB) and streams a fresh one from the same
  // history — the same mechanism as sendMessage, just without a new user turn.
  async function regenerateResponse(assistantMsgId: string) {
    if (thinking || !user) return;
    const idx = messages.findIndex((m) => m.id === assistantMsgId);
    if (idx === -1) return;
    const historySnapshot = messages.slice(0, idx);
    const dbId = resolveDbId(assistantMsgId);
    const before = messages;
    setMessages(historySnapshot);
    setToolEvents([]);
    setMemoryUsed(null);
    const { error } = await supabase.from("messages").delete().eq("id", dbId);
    if (error) {
      // The old reply is still stored; a fresh one on top would leave both
      // after a reload. Put the old one back and stop.
      setMessages(before);
      console.warn("The reply was not regenerated", error);
      toast.error("Could not regenerate the reply", {
        description: `${userErrorMessage(error, TRY_AGAIN)} The previous reply could not be removed, so it stands.`,
      });
      return;
    }
    await runAndHandleFallback({
      historySnapshot,
      isFirstUserMessage: historySnapshot.length === 1,
    });
  }

  // Edit-and-resend: rewinds the conversation to the edited message (discarding
  // it and everything after, in both state and the DB) and sends the edited
  // text as a fresh turn — matches ChatGPT/Claude's edit behavior.
  async function editAndResend(userMsgId: string, newContent: string) {
    if (thinking || !user) return;
    const trimmed = newContent.trim();
    if (!trimmed) return;
    const idx = messages.findIndex((m) => m.id === userMsgId);
    if (idx === -1) return;

    const toRemoveDbIds = messages.slice(idx).map((m) => resolveDbId(m.id));
    const beforeHistory = messages.slice(0, idx);
    const isFirstMessage = beforeHistory.length === 0;

    // The files it was sent with go again: only its words were edited.
    const files = messages[idx].metadata?.attachments;
    const editedMsg: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmed,
      created_at: new Date().toISOString(),
      metadata: files ? { attachments: files } : undefined,
    };
    const historySnapshot = [...beforeHistory, editedMsg];
    const before = messages;
    setMessages(historySnapshot);
    setToolEvents([]);
    setMemoryUsed(null);

    if (toRemoveDbIds.length > 0) {
      const { error } = await supabase.from("messages").delete().in("id", toRemoveDbIds);
      if (error) {
        // The messages after the edit are still stored; resending on top of
        // them would leave both threads after a reload. Restore and stop.
        setMessages(before);
        console.warn("The edited message was not resent", error);
        toast.error("Could not resend the edited message", {
          description: `${userErrorMessage(error, TRY_AGAIN)} The conversation is unchanged.`,
        });
        return;
      }
    }
    await persistMessage(editedMsg.id, {
      conversation_id: activeConvo,
      user_id: user.id,
      role: "user",
      content: trimmed,
    });

    await runAndHandleFallback({ historySnapshot, isFirstUserMessage: isFirstMessage });
  }

  async function deleteMessage(id: string) {
    const dbId = resolveDbId(id);
    const before = messages;
    setMessages((prev) => prev.filter((m) => m.id !== id));
    const { error } = await supabase.from("messages").delete().eq("id", dbId);
    if (error) {
      setMessages(before);
      console.warn("The message was not deleted", error);
      toast.error("Could not delete the message", {
        description: `${userErrorMessage(error, TRY_AGAIN)} It is still in the conversation.`,
      });
      return;
    }
    // The chat list's "Waiting on you" follows the latest message: deleting
    // a question, or the reply after one, changes it. Only the mark is
    // stale if this fails, so it is not reported.
    const left = before.filter((m) => m.id !== id);
    const last = left[left.length - 1];
    const waiting = last?.role === "assistant" && askOf(last.metadata) !== null;
    const convo = activeConvo;
    if (convo && !!conversations.find((c) => c.id === convo)?.waiting_on_user !== waiting) {
      setConversations((cs) =>
        cs.map((c) => (c.id === convo ? { ...c, waiting_on_user: waiting } : c)),
      );
      void chatHistory.setWaiting(convo, waiting);
    }
  }

  const currentAgent = agents.find((a) => a.id === selectedAgent);

  // Seed the Visual-BI toggle from the selected agent's saved setting.
  useEffect(() => {
    const on = !!(currentAgent?.tools as { biVisuals?: boolean } | undefined)?.biVisuals;
    setBiVisuals(on);
  }, [currentAgent]);
  // Keep the ref in sync so the async post-answer generator sees the live value.
  useEffect(() => {
    biVisualsRef.current = biVisuals;
  }, [biVisuals]);
  useEffect(() => {
    dataScopeRef.current = dataScope;
  }, [dataScope]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetch("/api/docgen/status");
        const j = (await r.json()) as { available?: boolean; reason?: string | null };
        if (cancelled) return;
        const available = !!j.available;
        setDeepStatus({ available, reason: j.reason ?? null });
        // Don't leave the user on a mode that cannot run.
        if (!available) setDocMode("fast");
      } catch {
        if (!cancelled) {
          setDeepStatus({ available: false, reason: "the status probe failed" });
          setDocMode("fast");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Resolve template id for the guided tour. Prefer the agent's stored
  // tools.templateId; fall back to the value the templates page wrote into
  // sessionStorage at provision time.
  const templateId: string | null = (() => {
    const tools = currentAgent?.tools;
    const fromAgent =
      tools && typeof tools === "object" && !Array.isArray(tools) ? tools.templateId : undefined;
    if (typeof fromAgent === "string") return fromAgent;
    if (!selectedAgent) return null;
    try {
      const raw = sessionStorage.getItem(`template-tour:${selectedAgent}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { templateId?: string };
        if (parsed.templateId) return parsed.templateId;
      }
    } catch {
      /* ignore */
    }
    return null;
  })();

  const userMessageCount = messages.filter((m) => m.role === "user").length;
  const assistantMessages = messages.filter((m) => m.role === "assistant");
  const lastAssistant = assistantMessages[assistantMessages.length - 1];
  const lastMessage = messages.at(-1);
  const lastAssistantHasCitations =
    !!lastAssistant?.metadata?.citations &&
    Array.isArray(lastAssistant.metadata.citations) &&
    lastAssistant.metadata.citations.length > 0;

  const tourSignals: TourSignals = {
    agentId: selectedAgent || null,
    userMessageCount,
    assistantMessageCount: assistantMessages.length,
    lastAssistantHasCitations,
    hasPendingApproval: approvalSignals.pending,
    hasDecidedApproval: approvalSignals.decided,
  };

  return (
    <div className="flex h-canvas w-full overflow-hidden">
      {/* Mobile sidebar trigger */}
      <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <ChatSidebar
            conversations={conversations}
            activeConvo={activeConvo}
            onSelect={(id) => {
              setActiveConvo(id);
              setSidebarOpen(false);
            }}
            onNew={createConversation}
            onDelete={deleteConversation}
            onRename={renameConversation}
          />
        </SheetContent>
      </Sheet>

      {/* Desktop sidebar: drag its right edge to resize it, or to fold it to
          a rail of chat icons; a click on the edge, or the keyboard there,
          folds and opens it too. */}
      <div
        ref={chatPane.paneRef}
        style={{ width: chatPane.width }}
        className={cn(
          "relative hidden shrink-0 flex-col border-r border-border bg-card/50 md:flex",
          !chatPane.dragging &&
            "transition-[width] duration-200 ease-out motion-reduce:transition-none",
        )}
      >
        <div className="flex h-full min-h-0 flex-col overflow-hidden">
          {chatPane.pane.collapsed ? (
            <ChatRail
              conversations={conversations}
              activeConvo={activeConvo}
              onSelect={setActiveConvo}
              onNew={createConversation}
              onSearch={chatPane.expandToSearch}
            />
          ) : (
            // At least the narrowest width, so while it opens the list is
            // uncovered as the edge moves, rather than squeezed.
            <div className="flex h-full flex-col" style={{ minWidth: CHAT_SIDEBAR_MIN }}>
              <ChatSidebar
                conversations={conversations}
                activeConvo={activeConvo}
                onSelect={setActiveConvo}
                onNew={createConversation}
                onDelete={deleteConversation}
                onRename={renameConversation}
                searchRef={chatPane.searchRef}
              />
            </div>
          )}
        </div>
        <div
          {...chatPane.handleProps}
          className="absolute inset-y-0 -right-1.5 z-20 w-3 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary/40 focus-visible:after:bg-primary data-[dragging]:after:bg-primary"
        />
      </div>

      {/* Main chat area */}
      <div className="flex w-full min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <div className="flex items-center gap-2 border-b border-border/70 bg-background/80 px-3 py-2.5 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 md:hidden"
            aria-label="Show the conversation list"
            title="Show conversations"
            onClick={() => setSidebarOpen(true)}
          >
            <PanelLeftOpen className="h-4 w-4" />
          </Button>
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <Bot className="h-4 w-4" />
            </div>
            <Select
              value={selectedAgent}
              onValueChange={(v) => {
                setSelectedAgent(v);
                setActiveConvo("");
                setMessages([]);
              }}
            >
              <SelectTrigger
                aria-label="Agent"
                title={currentAgent?.name}
                className="h-9 w-auto min-w-[170px] max-w-[260px] gap-1.5 rounded-lg border-border/70 bg-card/60 px-3 font-semibold shadow-sm hover:bg-card"
              >
                <SelectValue placeholder="Select an agent…" />
              </SelectTrigger>
              {/* A long name would otherwise widen the list to its full length. */}
              <SelectContent className="max-w-[min(26rem,calc(100vw-2rem))]">
                {agents.map((a) => (
                  <SelectItem
                    key={a.id}
                    value={a.id}
                    title={a.name}
                    // Lets Radix's ItemText span shrink, so the name can be cut.
                    className="[&>span]:min-w-0"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Bot className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span className="truncate">{a.name}</span>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {agentsError ? (
              // Only a mark here: with the inspector open this bar is ~330px
              // wide, and the picker takes 170 of it. The message and Try
              // again are in the middle of the page.
              <span
                className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-destructive/40 bg-destructive/10 text-destructive"
                title={`Your agents could not be read: ${agentsError}`}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span className="sr-only">Agents not read</span>
              </span>
            ) : (
              !selectedAgent && (
                <div
                  className="flex animate-pulse items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-amber-600 dark:text-amber-400"
                  title="Pick the agent you want to chat with from the dropdown"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden whitespace-nowrap text-[11px] font-medium sm:inline">
                    Pick an agent to begin
                  </span>
                </div>
              )
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {overrideModel && (
              <ChipButton
                variant="outline"
                className="gap-1 hover:bg-muted"
                onClick={() => setOverrideModel(null)}
                title="Click to revert to the agent's default model"
                aria-label={`Using ${overrideModel.label}: press to go back to the agent's model`}
              >
                <Sparkles className="h-3 w-3 text-primary" />
                <span className="max-w-[140px] truncate text-[10px] font-medium">
                  Using {overrideModel.label}
                </span>
              </ChipButton>
            )}
            <Button
              variant={inspectorOpen ? "secondary" : "ghost"}
              aria-expanded={inspectorOpen}
              size="sm"
              className="hidden h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground lg:inline-flex"
              onClick={() => setInspectorOpen((v) => !v)}
              title={
                inspectorOpen
                  ? "Hide the developer inspector"
                  : "Show request, tool calls & execution trace"
              }
            >
              {inspectorOpen ? (
                <PanelRightClose className="h-4 w-4" />
              ) : (
                <PanelRightOpen className="h-4 w-4" />
              )}
              <span className="hidden xl:inline">Inspector</span>
              {!inspectorOpen && toolEvents.length > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/20 px-1 text-[9px] font-medium text-primary">
                  {toolEvents.filter((e) => e.type === "tool_call").length}
                </span>
              )}
            </Button>
          </div>
        </div>

        {/* Messages area */}
        <div className="relative flex-1 min-w-0 overflow-hidden bg-background">
          <ScrollArea
            ref={scrollAreaRef}
            className="relative h-full w-full [&>[data-radix-scroll-area-viewport]>div]:!block [&>[data-radix-scroll-area-viewport]]:!w-full"
          >
            <div className="mx-auto w-full min-w-0 max-w-3xl space-y-6 px-4 py-8">
              {messages.length === 0 && !messagesLoaded && !thinking && activeConvo && (
                <div
                  role="status"
                  className="flex flex-col items-center justify-center py-24 text-center text-sm text-muted-foreground"
                >
                  Loading this conversation…
                </div>
              )}

              {messages.length === 0 && (messagesLoaded || !activeConvo) && !thinking && (
                <div className="flex flex-col items-center justify-center py-24 text-center">
                  <div className="mb-5 grid h-14 w-14 place-items-center rounded-xl bg-primary/10 text-primary">
                    <Bot className="h-8 w-8" />
                  </div>
                  <h2
                    className="line-clamp-2 max-w-full text-2xl font-semibold tracking-tight wrap-anywhere"
                    title={currentAgent?.name}
                  >
                    {currentAgent
                      ? `Chat with ${currentAgent.name}`
                      : agentsError
                        ? "Your agents could not be read"
                        : "Select an agent to start"}
                  </h2>
                  <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
                    {currentAgent && !activeConvo && convoError
                      ? `A conversation could not be started, so there is nowhere to write yet: ${convoError.replace(/[.!?]?\s*$/, ".")}`
                      : currentAgent
                        ? "Ask a question, share a task, or try a starter below."
                        : agentsError
                          ? `So there is nothing to pick yet: ${agentsError.replace(/[.!?]?\s*$/, ".")}`
                          : "Choose an agent from the top bar, then send your first message."}
                  </p>
                  {!currentAgent && agentsError && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4"
                      onClick={() => setAgentsAttempt((n) => n + 1)}
                    >
                      Try again
                    </Button>
                  )}
                  {currentAgent && !activeConvo && convoError && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4"
                      onClick={() => void createConversation()}
                    >
                      Try again
                    </Button>
                  )}
                  {currentAgent && activeConvo && (
                    <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
                      {STARTER_PROMPTS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            setInput(p);
                            textareaRef.current?.focus();
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/60 px-3.5 py-2 text-xs text-muted-foreground shadow-sm transition-colors hover:border-primary/40 hover:bg-card hover:text-foreground"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-primary" />
                          {p}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {messages.map((msg, i) => {
                const next = messages[i + 1];
                return (
                  <MessageBubble
                    key={msg.id}
                    message={msg}
                    memoryUsed={memoryUsed && memoryUsed.messageId === msg.id ? memoryUsed : null}
                    disabled={thinking}
                    isLastAssistant={!!lastAssistant && msg.id === lastAssistant.id}
                    onEdit={editAndResend}
                    editAsked={editAsked?.id === msg.id ? editAsked : null}
                    onRegenerate={regenerateResponse}
                    onDelete={deleteMessage}
                    askOpen={!next && !thinking}
                    askAnswer={next?.role === "user" ? next.content : null}
                    onAnswer={sendAnswer}
                  />
                );
              })}

              {thinking && <ThinkingIndicator agent={currentAgent} />}
              {!thinking && failedTurn?.convo === activeConvo && lastMessage && (
                <FailedTurn
                  text={failedTurn.text}
                  onEdit={
                    lastMessage.role === "user"
                      ? () => setEditAsked({ id: lastMessage.id })
                      : undefined
                  }
                  onSendAgain={
                    lastMessage.role === "user"
                      ? () =>
                          void runAndHandleFallback({
                            historySnapshot: messages,
                            isFirstUserMessage: messages.length === 1,
                          })
                      : undefined
                  }
                />
              )}
            </div>
          </ScrollArea>

          {/* Back to the newest message, shown once the reader has scrolled
              up. New text keeps arriving below while they read. */}
          {!atBottom && messages.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => jumpToLatest("smooth")}
              aria-label="Jump to the latest message"
              title="Jump to latest"
              className="absolute bottom-4 left-1/2 z-10 h-9 w-9 -translate-x-1/2 rounded-full bg-background/95 shadow-md backdrop-blur"
            >
              <ArrowDown className="h-4 w-4" />
            </Button>
          )}

          {/* Guided tour overlay (template-provisioned agents only) */}
          <TemplateTour
            templateId={templateId}
            signals={tourSignals}
            onUseSuggestedPrompt={(p) => setInput(p)}
          />

          {/* Skill-sample tour overlay (sample agents seeded from /skills) */}
          <SkillSampleTour
            agentId={selectedAgent || null}
            skillTourId={
              (currentAgent?.tools as { skillTourId?: string } | undefined)?.skillTourId ?? null
            }
            onUseSuggestedPrompt={(p) => setInput(p)}
          />
        </div>

        {/* Input area */}
        <div className="w-full border-t border-border/70 bg-background/80 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/60">
          <div className="mx-auto w-full min-w-0 max-w-3xl space-y-2">
            {attachments.length > 0 && (
              <AttachmentChips
                attachments={attachments}
                onRemove={(idx) => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
              />
            )}
            {(armedDoc || docPhase !== "idle") && (
              <div className="mb-1.5 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs">
                {docPhase !== "idle" ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                    <span className="font-medium text-foreground">
                      Preparing {armedDoc ? DOC_FORMAT_LABEL[armedDoc] : "document"}…
                    </span>
                    <span className="text-muted-foreground">
                      {docPhase === "gathering"
                        ? "analyzing connected data"
                        : docPhase === "planning"
                          ? "planning the document"
                          : "building the file"}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-medium text-primary">
                      {armedDoc ? DOC_FORMAT_LABEL[armedDoc] : ""} mode
                    </span>
                    <span className="text-muted-foreground">
                      — describe the document below, then press send
                    </span>
                    <button
                      type="button"
                      className="ml-auto text-muted-foreground hover:text-foreground"
                      onClick={() => setArmedDoc(null)}
                      title="Cancel"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            )}
            <div className="flex w-full min-w-0 items-end gap-2 rounded-2xl border border-border/70 bg-card p-2 shadow-lg shadow-black/5 transition focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-primary/15">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/jpg,image/webp,image/gif,.pdf,.docx,.txt,.md,.json,.csv"
                className="hidden"
                onChange={async (e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length === 0) return;
                  await handleFilesPicked(files);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0 text-muted-foreground"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsingFiles || thinking}
                title="Attach images or documents"
              >
                {parsingFiles ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Paperclip className="h-4 w-4" />
                )}
              </Button>
              <Textarea
                aria-label={
                  armedDoc ? `Describe the ${DOC_FORMAT_LABEL[armedDoc]} to generate` : "Message"
                }
                ref={textareaRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  const el = e.target;
                  el.style.height = "auto";
                  el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder={
                  armedDoc
                    ? `Describe the ${DOC_FORMAT_LABEL[armedDoc]} to generate…`
                    : "Type a message... (Shift+Enter for a new line)"
                }
                rows={1}
                className="min-h-0 max-h-[200px] min-w-0 flex-1 resize-none overflow-y-auto border-none bg-transparent py-1.5 shadow-none focus-visible:ring-0"
                disabled={(!activeConvo && !armedDoc) || thinking || docPhase !== "idle"}
              />
              {thinking ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 w-8 rounded-lg p-0"
                  onClick={stopGeneration}
                  title="Stop generating"
                >
                  <Square className="h-3.5 w-3.5" />
                </Button>
              ) : (
                <Button
                  size="sm"
                  className="h-8 w-8 shrink-0 rounded-lg p-0"
                  aria-label={armedDoc ? "Generate the document" : "Send the message"}
                  title={armedDoc ? "Generate" : "Send"}
                  onClick={sendMessage}
                  disabled={
                    docPhase !== "idle" ||
                    (armedDoc
                      ? !input.trim()
                      : (!input.trim() && attachments.length === 0) || !activeConvo)
                  }
                >
                  <Send className="h-4 w-4" />
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <AdhocToolsMenu
                active={adhocByConvo[activeConvo] ?? []}
                permanent={agentPermanentAdhocTools(currentAgent?.tools)}
                disabled={!activeConvo}
                onToggle={(id, next) =>
                  setAdhocByConvo((prev) => {
                    const cur = prev[activeConvo] ?? [];
                    return {
                      ...prev,
                      [activeConvo]: next
                        ? [...new Set([...cur, id])]
                        : cur.filter((t) => t !== id),
                    };
                  })
                }
              />
              <DocGenBar
                armed={armedDoc}
                onPick={(f) => {
                  const next = armedDoc === f ? null : f;
                  setArmedDoc(next);
                  // One output per turn. Visual BI answers a data question by
                  // returning BEFORE the agent runs, so with a format also armed
                  // the turn produced a chart and silently dropped the document
                  // that was asked for in the same breath — no file, and no
                  // mention that none was made.
                  if (next) setBiVisuals(false);
                  if (armedDoc !== f) textareaRef.current?.focus();
                }}
                busy={docPhase !== "idle"}
                scope={dataScope}
                onScopeChange={setDataScope}
                mode={docMode}
                onModeChange={setDocMode}
                theme={docTheme}
                onThemeChange={(next) => {
                  setDocTheme(next);
                  saveDocThemeChoice(next);
                }}
                deepAvailable={deepStatus.available}
                deepReason={deepStatus.reason}
                biControl={
                  selectedAgent
                    ? {
                        enabled: biVisuals,
                        onToggle: (next) => {
                          setBiVisuals(next);
                          // The other half of the same rule — see onPick above.
                          if (next) setArmedDoc(null);
                        },
                      }
                    : undefined
                }
              />
            </div>
          </div>
        </div>
      </div>

      {/* Right inspector panel — collapsible (default hidden; toggled from the top bar) */}
      {inspectorOpen && (
        <aside className="hidden w-[400px] shrink-0 flex-col border-l border-border/70 bg-card/40 lg:flex">
          <div className="flex items-center justify-between border-b border-border/70 px-3 py-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Code2 className="h-3.5 w-3.5 text-primary" /> Developer inspector
            </p>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={() => setInspectorOpen(false)}
              title="Hide inspector"
            >
              <PanelRightClose className="h-4 w-4" />
            </Button>
          </div>
          <div className="min-h-0 flex-1">
            <InspectorPanel
              agent={currentAgent}
              thinking={thinking}
              messageCount={messages.length}
              lastExchange={lastExchange}
              toolEvents={toolEvents}
            />
          </div>
        </aside>
      )}

      <ModelFallbackDialog
        open={!!fallbackInfo}
        reason={fallbackInfo?.reason || "error"}
        errorMessage={fallbackInfo?.errorMessage}
        failedProvider={fallbackInfo?.failedProvider}
        failedModel={fallbackInfo?.failedModel}
        onClose={() => setFallbackInfo(null)}
        onPickModel={retryWithModel}
      />
    </div>
  );
}

type LastExchange = {
  requestBody: unknown;
  status: number | null;
  responseHeaders: Record<string, string>;
  responseText: string;
  error?: string;
  startedAt: number;
  durationMs: number | null;
  traceId?: string | null;
  /** Set when Visual BI answered instead of the agent (no agent trace). */
  answeredBy?: "visual_bi";
};

function InspectorPanel({
  agent,
  thinking,
  messageCount,
  lastExchange,
  toolEvents,
}: {
  agent?: Agent | null;
  thinking: boolean;
  messageCount: number;
  lastExchange: LastExchange | null;
  toolEvents: ToolUiEvent[];
}) {
  return (
    <Tabs defaultValue="exchange" className="flex flex-col h-full">
      <TabsList className="m-2 grid grid-cols-3">
        <TabsTrigger value="exchange" className="text-xs">
          <Code2 className="h-3 w-3 mr-1.5" /> Request
        </TabsTrigger>
        <TabsTrigger value="tools" className="text-xs">
          <Wrench className="h-3 w-3 mr-1.5" /> Tools
          {toolEvents.length > 0 && (
            <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/20 px-1 text-[9px] text-primary">
              {toolEvents.filter((e) => e.type === "tool_call").length}
            </span>
          )}
        </TabsTrigger>
        <TabsTrigger value="trace" className="text-xs">
          <Activity className="h-3 w-3 mr-1.5" /> Trace
        </TabsTrigger>
      </TabsList>

      <TabsContent value="exchange" className="flex-1 overflow-hidden m-0 px-3 pb-3">
        <RequestResponseInspector exchange={lastExchange} thinking={thinking} />
      </TabsContent>

      <TabsContent value="tools" className="flex-1 overflow-hidden m-0 px-3 pb-3">
        <ToolEventsPanel events={toolEvents} thinking={thinking} />
      </TabsContent>

      <TabsContent value="trace" className="flex-1 overflow-hidden m-0 px-3 pb-3">
        <RealExecutionTrace
          traceId={lastExchange?.traceId ?? null}
          thinking={thinking}
          answeredBy={lastExchange?.answeredBy}
        />
      </TabsContent>
    </Tabs>
  );
}

/**
 * An ML tool's result as a person reads it: a prediction table with the key
 * columns first, the model and version above it, what was not found and
 * where the features came from beside it; the model list; or the error.
 * Built server-side from the full JSON (src/lib/mlToolResult.ts) — the
 * 400-char preview cut a prediction off mid-probability.
 */
function MlToolResultView({ data }: { data: MlToolData }) {
  const label = (
    <p className="text-[9px] uppercase tracking-wider text-muted-foreground mb-1">Result</p>
  );
  if (data.kind === "error") {
    return (
      <div>
        {label}
        <p className="text-[11px] text-destructive break-words">{data.error}</p>
      </div>
    );
  }
  if (data.kind === "proposal") {
    return (
      <div>
        <p className="text-[9px] uppercase tracking-wider text-muted-foreground mb-1">
          {data.already_waiting ? "Already waiting for your yes" : "Proposed, waiting for your yes"}
        </p>
        <p className="text-[11px] font-medium break-words">{data.title}</p>
        <ul className="mt-1 space-y-0.5">
          {data.lines.map((l) => (
            <li key={l} className="text-[10px] leading-snug text-muted-foreground break-words">
              {l}
            </li>
          ))}
        </ul>
        <Button
          size="sm"
          variant="outline"
          className="mt-2 h-7 text-xs"
          onClick={() => openApprovalsInbox()}
        >
          Review in approvals
        </Button>
      </div>
    );
  }
  if (data.kind === "models") {
    return (
      <div>
        <p className="text-[9px] uppercase tracking-wider text-muted-foreground mb-1">
          {data.models.length} model{data.models.length === 1 ? "" : "s"}
        </p>
        <ul className="space-y-1">
          {data.models.map((m) => (
            <li key={m.name} className="text-[10px] leading-snug break-words">
              <span className="font-mono">{m.name}</span>
              <span className="text-muted-foreground">
                {" · "}
                {m.task}
                {m.target ? ` → ${m.target}` : ""}
                {m.version !== null ? ` · v${m.version}` : ""}
                {m.metric ? ` · ${m.metric}` : ""}
                {m.feature_view ? ` · by key: ${m.feature_view.key_columns.join(" + ")}` : ""}
              </span>
              {m.health && (
                <span
                  className={
                    /alert|degraded|suspiciously/.test(m.health)
                      ? "text-amber-400"
                      : "text-muted-foreground"
                  }
                >
                  {" · "}
                  {/alert|degraded|suspiciously/.test(m.health) ? "⚠ " : ""}
                  {m.health}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const cell = (v: unknown): string =>
    v === null || v === undefined
      ? "—"
      : typeof v === "number"
        ? formatNumber(v)
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
  const missing = data.keys_not_found.length;
  return (
    <div className="space-y-1.5">
      {label}
      <p className="text-[10px] leading-snug break-words">
        <span className="font-mono">{data.model}</span>
        <span className="text-muted-foreground">
          {data.version !== null ? ` · v${data.version}` : ""}
          {` · ${data.task}`}
          {data.algorithm ? ` · ${data.algorithm}` : ""}
        </span>
      </p>
      <div className="flex flex-wrap gap-1">
        <Badge variant="outline" className="text-[9px]">
          {data.forecast.length > 0
            ? `${data.forecast.length} period${data.forecast.length === 1 ? "" : "s"}`
            : `${data.row_count} row${data.row_count === 1 ? "" : "s"}`}
        </Badge>
        {data.features_served_from && (
          <Badge variant="outline" className="text-[9px]">
            features from {data.features_served_from}
            {data.feature_view ? ` · ${data.feature_view}` : ""}
          </Badge>
        )}
        {missing > 0 && (
          <Badge variant="outline" className="text-[9px] border-amber-400/40 text-amber-400">
            {missing} key{missing === 1 ? "" : "s"} not found
          </Badge>
        )}
      </div>
      {data.forecast.length > 0 ? (
        <div className="max-h-48 overflow-auto rounded border border-border/60 bg-background/40">
          <table className="w-full text-[10px] font-mono">
            <thead>
              <tr>
                {["period", "yhat", "lo", "hi"].map((c) => (
                  <th
                    key={c}
                    className="px-1.5 py-1 text-left font-medium text-muted-foreground whitespace-nowrap"
                  >
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.forecast.map((p, i) => (
                <tr key={p.period + i} className="border-t border-border/40">
                  <td className="px-1.5 py-0.5 whitespace-nowrap">{p.period}</td>
                  <td className="px-1.5 py-0.5 whitespace-nowrap">{formatNumber(p.yhat)}</td>
                  <td className="px-1.5 py-0.5 whitespace-nowrap">{cell(p.lo)}</td>
                  <td className="px-1.5 py-0.5 whitespace-nowrap">{cell(p.hi)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : data.rows.length > 0 ? (
        <div className="max-h-48 overflow-auto rounded border border-border/60 bg-background/40">
          <table className="w-full text-[10px] font-mono">
            <thead>
              <tr>
                {data.columns.map((c) => (
                  <th
                    key={c}
                    className="px-1.5 py-1 text-left font-medium text-muted-foreground whitespace-nowrap"
                  >
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, i) => (
                <tr key={i} className="border-t border-border/40">
                  {data.columns.map((c) => (
                    <td key={c} className="px-1.5 py-0.5 whitespace-nowrap">
                      {cell(row[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-[10px] text-muted-foreground">No rows scored.</p>
      )}
      {missing > 0 && (
        <p className="text-[10px] text-muted-foreground break-words">
          Not found: {data.keys_not_found.join(", ")}
        </p>
      )}
      {(data.warnings.length > 0 || data.notes.length > 0) && (
        <ul className="space-y-0.5 max-h-24 overflow-auto">
          {data.warnings.map((w, i) => (
            <li key={`w${i}`} className="text-[10px] text-amber-400 break-words">
              {w}
            </li>
          ))}
          {data.notes.map((n, i) => (
            <li key={`n${i}`} className="text-[10px] text-muted-foreground break-words">
              {n}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ToolEventsPanel({ events, thinking }: { events: ToolUiEvent[]; thinking: boolean }) {
  // Pair tool_call with its matching tool_result by id so the user sees
  // input + output side by side as the loop progresses.
  const calls = events.filter(
    (e): e is Extract<ToolUiEvent, { type: "tool_call" }> => e.type === "tool_call",
  );
  const resultsById = new Map(
    events
      .filter((e): e is Extract<ToolUiEvent, { type: "tool_result" }> => e.type === "tool_result")
      .map((r) => [r.id, r]),
  );

  if (events.length === 0) {
    return (
      <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col items-center justify-center text-center p-6">
        <Wrench className="h-8 w-8 text-muted-foreground/40 mb-3" />
        <p className="text-sm font-medium text-muted-foreground">No tool calls yet</p>
        <p className="text-xs text-muted-foreground/70 mt-1">
          {thinking
            ? "Waiting for the model to invoke a tool…"
            : "If the agent uses KB search, web search, n8n, or MCP, calls show up here in real time."}
        </p>
      </div>
    );
  }

  return (
    <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <p className="text-xs font-semibold flex items-center gap-1.5">
          <Wrench className="h-3 w-3 text-primary" /> Tool calls
        </p>
        <Badge variant="outline" className="text-[10px]">
          {calls.length} call{calls.length === 1 ? "" : "s"}
        </Badge>
      </div>
      <ScrollArea className="flex-1">
        <div className="p-3 space-y-3">
          {calls.map((c, i) => {
            const r = resultsById.get(c.id);
            const pending = !r;
            const ok = r?.ok ?? false;
            let prettyArgs = c.args;
            let argsAreJson = false;
            try {
              prettyArgs = JSON.stringify(JSON.parse(c.args || "{}"), null, 2);
              argsAreJson = true;
            } catch {
              /* keep raw */
            }
            const previewJson = r?.preview ? prettyJson(r.preview) : null;
            return (
              <div
                key={c.id + i}
                className="rounded-md border border-border/60 bg-muted/20 overflow-hidden"
              >
                <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border/60 bg-muted/30">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Wrench className="h-3 w-3 text-primary shrink-0" />
                    <code className="text-[11px] font-mono truncate">{c.name}</code>
                  </div>
                  {pending ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] gap-1 border-amber-400/40 text-amber-400"
                    >
                      <Loader2 className="h-2.5 w-2.5 animate-spin" /> running
                    </Badge>
                  ) : ok ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] gap-1 border-emerald-400/40 text-emerald-400"
                    >
                      <CheckCircle2 className="h-2.5 w-2.5" /> ok
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="text-[10px] gap-1 border-destructive/40 text-destructive"
                    >
                      <AlertTriangle className="h-2.5 w-2.5" /> error
                    </Badge>
                  )}
                </div>
                <div className="p-2 space-y-2">
                  <div>
                    <p className="text-[9px] uppercase tracking-wider text-muted-foreground mb-1">
                      Arguments
                    </p>
                    <JsonBlock
                      text={prettyArgs || "(none)"}
                      json={argsAreJson}
                      className="max-h-32 p-1.5 text-[10px]"
                    />
                  </div>
                  {r?.data ? (
                    <MlToolResultView data={r.data} />
                  ) : (
                    r && (
                      <div>
                        <p className="text-[9px] uppercase tracking-wider text-muted-foreground mb-1">
                          Result preview
                        </p>
                        {/* A preview is cut at 400 characters: formatted
                            when it is still whole JSON, else as it is. */}
                        <JsonBlock
                          text={previewJson ?? (r.preview || "(empty)")}
                          json={previewJson !== null}
                          className="max-h-32 p-1.5 text-[10px]"
                        />
                      </div>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}

/** A header value the server URI-encoded, as text; as it came if it is not. */
function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

function AttachmentChips({
  attachments,
  onRemove,
}: {
  attachments: PendingAttachment[];
  onRemove: (idx: number) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {attachments.map((a, i) => {
        // What reaches the model, when it is not the whole file: a document
        // cut to its first characters, or an image made smaller.
        const note = a.kind === "doc" ? docCutNote(a.text) : (a.note ?? null);
        return (
          <div
            key={i}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2 py-1 text-xs max-w-[280px]"
            title={note ? `${a.name}: ${note}` : a.name}
          >
            {a.kind === "image" ? (
              <ImageIcon className="h-3 w-3 text-primary shrink-0" />
            ) : (
              <FileText className="h-3 w-3 text-primary shrink-0" />
            )}
            <span className="min-w-0">
              <span className="block truncate">{a.name}</span>
              {note && (
                <span
                  className={cn(
                    "block truncate text-[10px]",
                    a.kind === "doc"
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-muted-foreground",
                  )}
                >
                  {a.kind === "doc" ? `${note} sent` : note}
                </span>
              )}
            </span>
            <button
              type="button"
              className="text-muted-foreground hover:text-destructive shrink-0"
              onClick={() => onRemove(i)}
              aria-label={`Remove ${a.name}`}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function RequestResponseInspector({
  exchange,
  thinking,
}: {
  exchange: LastExchange | null;
  thinking: boolean;
}) {
  const copy = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => toast.success("Copied"),
      () => toast.error("Copy failed"),
    );
  };

  if (!exchange) {
    return (
      <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col items-center justify-center text-center p-6">
        <Code2 className="h-8 w-8 text-muted-foreground/40 mb-3" />
        <p className="text-sm font-medium text-muted-foreground">No request yet</p>
        <p className="text-xs text-muted-foreground/70 mt-1">
          Send a message to inspect the exact HTTP request and response.
        </p>
      </div>
    );
  }

  const isError = !!exchange.error || (exchange.status !== null && exchange.status >= 400);
  const statusClass = isError
    ? "text-destructive border-destructive/40 bg-destructive/10"
    : exchange.status === null
      ? "text-amber-400 border-amber-400/40 bg-amber-400/10"
      : "text-emerald-400 border-emerald-400/40 bg-emerald-400/10";

  return (
    <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-border px-3 py-2 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Badge variant="outline" className={`text-[10px] font-mono ${statusClass}`}>
            {exchange.error ? (
              <>
                <AlertTriangle className="h-3 w-3 mr-1" /> ERROR
              </>
            ) : exchange.status === null ? (
              <>… streaming</>
            ) : (
              <>
                <CheckCircle2 className="h-3 w-3 mr-1" /> {exchange.status}
              </>
            )}
          </Badge>
          {exchange.durationMs !== null && (
            <span className="text-[10px] text-muted-foreground font-mono">
              {exchange.durationMs} ms
            </span>
          )}
        </div>
        <span className="text-[10px] text-muted-foreground font-mono truncate">
          {exchange.answeredBy === "visual_bi" ? "Visual BI · no /api/chat call" : "POST /api/chat"}
        </span>
      </div>

      <ScrollArea className="flex-1">
        <div className="p-3 space-y-3">
          {exchange.error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5">
              <p className="text-[11px] font-semibold text-destructive flex items-center gap-1.5 mb-1">
                <AlertTriangle className="h-3 w-3" /> Error
              </p>
              {/* A few lines, then it scrolls: an error can quote a long
                  setting (a guardrail's topics), and it pushed the request
                  and response far down the panel. */}
              <p className="max-h-48 overflow-y-auto text-xs text-destructive font-mono break-all">
                {exchange.error}
              </p>
            </div>
          )}

          <section>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                <ArrowUpRight className="h-3 w-3 text-primary" /> Request body
              </p>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[10px]"
                onClick={() => copy(JSON.stringify(exchange.requestBody, null, 2))}
              >
                <Copy className="h-3 w-3 mr-1" /> Copy
              </Button>
            </div>
            {/* Dark and coloured, like code (InspectorJson.tsx). */}
            <JsonValue value={exchange.requestBody} className="max-h-64" />
          </section>

          {/* Events, Answer or Raw: the stream is not one JSON document. */}
          <InspectorResponse text={exchange.responseText} thinking={thinking} onCopy={copy} />

          {Object.keys(exchange.responseHeaders).length > 0 && (
            <section>
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">
                Response headers
              </p>
              <JsonValue value={exchange.responseHeaders} className="max-h-48 text-[10px]" />
            </section>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

type TraceRow = {
  id: string;
  agent_name: string;
  llm_provider: string;
  llm_model: string;
  status: string;
  latency_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  error_message: string | null;
  request_payload: Json;
  response_payload: Json;
  tool_calls: Json;
  created_at: string;
  body_dropped?: boolean;
  body_unreadable?: string | null;
  /** The whole turn when it made tool rounds (R602). */
  turn?: TurnRollup | null;
};

function RealExecutionTrace({
  traceId,
  thinking,
  answeredBy,
}: {
  traceId: string | null;
  thinking: boolean;
  answeredBy?: "visual_bi";
}) {
  const [trace, setTrace] = useState<TraceRow | null>(null);
  const [loading, setLoading] = useState(false);
  // The last read's error. "Trace not recorded" is a claim about the server,
  // so it is only made when the reads worked and found no row.
  const [readError, setReadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Poll for the trace by trace_id (set as the row's `id`), through the server:
  // its bodies are sealed under the user's key (R448). The chat route generates
  // the UUID and writes the row when the LLM call settles, so we may need a
  // couple of attempts before the row appears.
  useEffect(() => {
    if (!traceId) {
      setTrace(null);
      return;
    }
    let cancelled = false;
    let attempts = 0;
    setLoading(true);
    setTrace(null);
    setReadError(null);

    const tick = async () => {
      attempts += 1;
      const { data, error } = await traceById(traceId);
      if (cancelled) return;
      if (data) {
        setTrace(data as TraceRow);
        setReadError(null);
        setLoading(false);
        return;
      }
      // FOUND IN R191: eight refused reads ended in "Trace not recorded · The
      // request may have failed before the trace row was written." for a
      // request that had answered and whose trace was in the table.
      if (error) console.warn("The trace could not be read", error);
      setReadError(error ? userErrorMessage(error, TRY_AGAIN) : null);
      if (attempts < 8) {
        setTimeout(tick, 750);
      } else {
        setLoading(false);
      }
    };
    tick();
    return () => {
      cancelled = true;
    };
  }, [traceId, attempt]);

  // Visual BI answered instead of the agent (R615). The tab said "No trace
  // yet ... Send a message", under an answer to a message just sent: the
  // analyst's model calls are recorded, one row per step, just not as a turn
  // of this agent.
  if (!traceId && !thinking && answeredBy === "visual_bi") {
    return (
      <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col items-center justify-center text-center p-6">
        <Activity className="h-8 w-8 text-muted-foreground/40 mb-3" />
        <p className="text-sm font-medium text-muted-foreground">Answered by Visual BI</p>
        <p className="text-xs text-muted-foreground/70 mt-1 max-w-xs">
          The BI analyst answered this from your datasets, so the agent made no turn to trace. Its
          model calls are on Monitoring&apos;s Traces tab, one row per step, each named BI Agent.
        </p>
      </div>
    );
  }

  if (!traceId && !thinking) {
    return (
      <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col items-center justify-center text-center p-6">
        <Activity className="h-8 w-8 text-muted-foreground/40 mb-3" />
        <p className="text-sm font-medium text-muted-foreground">No trace yet</p>
        <p className="text-xs text-muted-foreground/70 mt-1">
          Send a message to see the real execution trace recorded in the database.
        </p>
      </div>
    );
  }

  if ((thinking && !trace) || (loading && !trace)) {
    return (
      <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col items-center justify-center text-center p-6">
        <Activity className="h-8 w-8 text-primary/60 mb-3 animate-pulse" />
        <p className="text-sm font-medium text-muted-foreground">Recording trace…</p>
        <p className="text-xs text-muted-foreground/70 mt-1 font-mono break-all">{traceId}</p>
      </div>
    );
  }

  if (!trace && readError) {
    return (
      <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col items-center justify-center text-center p-6">
        <AlertTriangle className="h-8 w-8 text-destructive/70 mb-3" />
        <p className="text-sm font-medium text-muted-foreground">Trace not read</p>
        <p className="text-xs text-muted-foreground/70 mt-1">
          The trace could not be read, so this says nothing about whether it was recorded:{" "}
          {readError}
        </p>
        <Button
          variant="outline"
          size="sm"
          className="mt-3 h-7 text-xs"
          onClick={() => setAttempt((n) => n + 1)}
        >
          Try again
        </Button>
      </div>
    );
  }

  if (!trace) {
    return (
      <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col items-center justify-center text-center p-6">
        <AlertTriangle className="h-8 w-8 text-amber-400/70 mb-3" />
        <p className="text-sm font-medium text-muted-foreground">Trace not recorded</p>
        <p className="text-xs text-muted-foreground/70 mt-1">
          The request may have failed before the trace row was written.
        </p>
      </div>
    );
  }

  const isError = trace.status !== "success";
  // The calls alone: the column holds each call followed by its result, and
  // counting both said six calls for three (R602).
  const toolCalls = traceToolCallList(trace.tool_calls);
  // A turn that used tools is counted on its rounds; the answer's own row is
  // $0 when it replays the last one. Show the whole turn (R602).
  const turn = trace.turn ?? null;

  return (
    <div className="h-full rounded-lg border border-border bg-background/60 flex flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <p className="text-xs font-semibold flex items-center gap-1.5">
          <Activity className="h-3 w-3 text-primary" /> Execution trace
        </p>
        <Badge
          variant="outline"
          className={
            isError
              ? "text-[10px] text-destructive border-destructive/40"
              : "text-[10px] text-emerald-400 border-emerald-400/40"
          }
        >
          {isError ? (
            <AlertTriangle className="h-2.5 w-2.5 mr-1" />
          ) : (
            <CheckCircle2 className="h-2.5 w-2.5 mr-1" />
          )}
          {trace.status}
        </Badge>
      </div>
      <ScrollArea className="flex-1">
        <div className="p-3 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Latency" value={`${trace.latency_ms} ms`} />
            <Stat
              label="Cost"
              value={`${formatUsd(turn ? turn.cost_usd : trace.cost_usd)}${turn?.unpriced ? "+?" : ""}`}
            />
            <Stat label="Tokens in" value={String(turn ? turn.tokens_in : trace.tokens_in)} />
            <Stat label="Tokens out" value={String(turn ? turn.tokens_out : trace.tokens_out)} />
          </div>
          {turn && (
            <p data-trace-whole-turn className="text-[11px] text-muted-foreground">
              The whole turn: the answer and the {turn.rounds} call
              {turn.rounds === 1 ? "" : "s"} to the model it made while using tools.
              {turn.unpriced ? " Partial: a model in it has no known price." : ""}
            </p>
          )}

          <div className="rounded-md border border-border/60 bg-muted/20 p-2 space-y-1">
            <p className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wide">
              Model
            </p>
            <p className="font-mono text-[11px] break-all">
              {trace.llm_provider} · {trace.llm_model}
            </p>
          </div>

          {trace.error_message && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2">
              <p className="text-[10px] font-semibold uppercase text-destructive tracking-wide mb-1">
                Error
              </p>
              <p className="font-mono text-[11px] text-destructive/90 break-all">
                {trace.error_message}
              </p>
            </div>
          )}

          {trace.body_unreadable && (
            <p
              data-trace-unreadable
              className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-[11px]"
            >
              This trace's text cannot be read: {trace.body_unreadable}
            </p>
          )}

          {trace.body_dropped && (
            <p
              data-trace-dropped
              className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-[11px]"
            >
              Recorded without its text, because your key could not be had at the time.
            </p>
          )}

          {toolCalls.length > 0 && (
            <div className="rounded-md border border-border/60 bg-muted/20 p-2 space-y-1">
              <p className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wide">
                Tool calls ({toolCalls.length})
              </p>
              <ul className="space-y-1 font-mono text-[11px]">
                {toolCalls.map((tc, i) => (
                  <li key={i} className="text-foreground/80 truncate">
                    {tc.name}
                    {tc.args ? (
                      <span className="text-muted-foreground"> · {tc.args.slice(0, 60)}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-md border border-border/60 bg-muted/20 p-2">
            <p className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wide mb-1">
              Trace ID
            </p>
            <p className="font-mono text-[10px] text-muted-foreground break-all">{trace.id}</p>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border/60 bg-muted/20 p-2">
      <p className="text-[10px] uppercase text-muted-foreground tracking-wide">{label}</p>
      <p className="font-mono text-[11px] text-foreground/90">{value}</p>
    </div>
  );
}

function ChatSidebar({
  conversations,
  activeConvo,
  onSelect,
  onNew,
  onDelete,
  onRename,
  searchRef,
}: {
  conversations: Conversation[];
  activeConvo: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  searchRef?: Ref<HTMLInputElement>;
}) {
  // Inline rename: a pencil turns the title into an input in place. Enter or
  // blur saves, Escape abandons. Nothing modal for a two-word edit.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const commit = () => {
    if (editingId && draft.trim()) onRename(editingId, draft);
    setEditingId(null);
  };
  // Search over the titles, and the list in groups by when each chat was last
  // used, the way most chat apps show theirs. Titles only: a message is
  // sealed on the server, so its words are not here to search.
  const [query, setQuery] = useState("");
  const groups = useMemo(
    () => groupChatsByDate(searchChats(conversations, query)),
    [conversations, query],
  );
  const searching = query.trim() !== "";
  const found = groups.reduce((n, g) => n + g.chats.length, 0);
  // Two lists are on the page at once (the desktop one and the mobile sheet),
  // so the headings' ids must differ between them.
  const idBase = useId();
  return (
    <div className="flex flex-col h-full">
      <div className="space-y-2 border-b border-border p-3">
        <Button variant="outline" size="sm" className="w-full" onClick={onNew}>
          <Plus className="h-3 w-3 mr-1" /> New chat
        </Button>
        <div role="search" className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Escape empties the search first, and goes no further.
              if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
            }}
            maxLength={CHAT_SEARCH_MAX}
            placeholder="Search chats"
            aria-label="Search chats by title"
            enterKeyHint="search"
            className="h-8 pl-8 pr-8"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => setQuery("")}
              className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <p className="sr-only" aria-live="polite">
          {searching ? `${found} ${found === 1 ? "chat" : "chats"} found` : ""}
        </p>
      </div>
      <ScrollArea className="flex-1">
        <div className="p-2">
          {searching && found === 0 && (
            <div className="px-3 py-6 text-center text-sm text-muted-foreground">
              <p className="[overflow-wrap:anywhere]">No chats match “{query.trim()}”</p>
              <Button
                variant="link"
                size="sm"
                className="mt-1 h-auto p-0"
                onClick={() => setQuery("")}
              >
                Clear search
              </Button>
            </div>
          )}
          {groups.map((g, gi) => (
            <section key={g.label} aria-labelledby={`${idBase}-g${gi}`} className="pb-2">
              <h3
                id={`${idBase}-g${gi}`}
                className="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground"
              >
                {g.label}
              </h3>
              <div className="space-y-1">
                {g.chats.map((c) => (
                  <div
                    key={c.id}
                    className={`group relative grid min-h-10 grid-cols-[minmax(0,1fr)] items-center rounded-md text-sm transition-colors ${
                      activeConvo === c.id
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {editingId === c.id ? (
                      // The whole row to type in: Rename and Delete are put
                      // away meanwhile (Enter saves, Escape abandons).
                      <input
                        autoFocus
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onBlur={commit}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commit();
                          if (e.key === "Escape") setEditingId(null);
                        }}
                        maxLength={80}
                        aria-label={`Rename ${c.title}`}
                        className="mx-1 min-w-0 rounded border border-border bg-background px-2 py-1 text-sm text-foreground outline-none focus:border-primary"
                      />
                    ) : (
                      // A button, so a chat opens from the keyboard too (the
                      // row was a div: Tab reached only Rename and Delete).
                      // It is the full row. The title gives up the corner
                      // for Rename and Delete only while they show: on a
                      // touch screen always, elsewhere while the row is
                      // pointed at or holds the focus. They had kept that
                      // corner even when hidden, so a title was cut a third
                      // of the way short.
                      <button
                        type="button"
                        onClick={() => onSelect(c.id)}
                        aria-current={activeConvo === c.id ? "true" : undefined}
                        className="flex min-w-0 self-stretch items-center rounded-md py-1 pl-3 pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:pr-18 group-focus-within:pr-18 [@media(hover:none)]:pr-18"
                      >
                        <span className="min-w-0 truncate" title={c.title}>
                          {c.title}
                        </span>
                        {c.waiting_on_user ? (
                          // Its agent asked a question and waits for the answer.
                          <span className="ml-2 shrink-0 rounded-full bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                            Waiting on you
                          </span>
                        ) : null}
                      </button>
                    )}
                    {editingId !== c.id && (
                      // Over the row's right end, taking no room until shown.
                      // Shown together: one hidden beside the other was a
                      // blank square a tap could still land on (Rename, on a
                      // touch screen).
                      <div className="absolute inset-y-0 right-1 flex items-center transition-opacity motion-reduce:transition-none [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Rename ${c.title}`}
                          title="Rename chat"
                          className="h-8 w-8 shrink-0 rounded-md p-0 text-muted-foreground hover:bg-muted hover:text-foreground"
                          onClick={() => {
                            setEditingId(c.id);
                            setDraft(c.title);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${c.title}`}
                          title="Delete chat"
                          className="h-8 w-8 shrink-0 rounded-md p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => onDelete(c.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

function MessageBubble({
  message,
  memoryUsed,
  disabled,
  isLastAssistant,
  onEdit,
  editAsked,
  onRegenerate,
  onDelete,
  askOpen,
  askAnswer,
  onAnswer,
}: {
  message: Message;
  memoryUsed?: {
    items: Array<{ id: string; kind: string; content: string; matchScore?: number }>;
    summaryUsed: boolean;
  } | null;
  disabled?: boolean;
  isLastAssistant?: boolean;
  onEdit?: (id: string, newContent: string) => void;
  /** Set when the page asks this message to open its editor. */
  editAsked?: object | null;
  onRegenerate?: (id: string) => void;
  onDelete?: (id: string) => void;
  /** A question this reply asked can be answered now. */
  askOpen?: boolean;
  /** What the person sent after this reply, if anything. */
  askAnswer?: string | null;
  onAnswer?: (text: string) => void;
}) {
  const isUser = message.role === "user";
  const ask = isUser ? null : askOf(message.metadata);
  // Words the model wrote before its question, kept above the card.
  const askLead =
    ask && message.content.endsWith(askText(ask))
      ? message.content.slice(0, -askText(ask).length).trim()
      : "";
  const citations: Citation[] = Array.isArray(message.metadata?.citations)
    ? (message.metadata.citations as Citation[])
    : [];
  // Messages saved before sources existed only carry KB citations; show those
  // rather than dropping attribution on old conversations.
  const sources: Source[] = Array.isArray(message.metadata?.sources)
    ? (message.metadata.sources as Source[])
    : citations.map((c) => ({
        index: c.index,
        kind: "kb" as const,
        title: c.documentName,
        detail: c.knowledgeBaseName,
        snippet: c.snippet,
      }));
  const guardrailWarnings: string[] = Array.isArray(message.metadata?.guardrailWarnings)
    ? (message.metadata.guardrailWarnings as unknown[]).filter(
        (w): w is string => typeof w === "string",
      )
    : [];
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy — clipboard unavailable");
    }
  }

  function startEdit() {
    setDraft(message.content);
    setEditing(true);
  }

  useEffect(() => {
    if (!editAsked) return;
    setDraft(message.content);
    setEditing(true);
    // Only when asked: a message that changes meanwhile keeps the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editAsked]);

  // Sends unchanged words too: that is what somebody presses once the agent's
  // topics are widened, and Cancel is there to leave without sending.
  function saveEdit() {
    setEditing(false);
    if (draft.trim()) onEdit?.(message.id, draft);
  }

  if (editing) {
    return (
      <div className="flex gap-3">
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
          <User className="h-4 w-4" />
        </div>
        <div className="flex-1 min-w-0 space-y-2">
          <Textarea
            aria-label="Edit message"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            autoFocus
            rows={3}
            className="text-sm"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                saveEdit();
              } else if (e.key === "Escape") {
                setEditing(false);
              }
            }}
          />
          <div className="flex gap-2">
            <Button size="sm" className="h-7 text-xs" onClick={saveEdit}>
              Save &amp; resend
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex gap-3">
      <div
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
          isUser ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary"
        }`}
      >
        {isUser ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="mb-1 flex items-center gap-2">
          <p className="text-xs font-medium text-muted-foreground">
            {isUser ? "You" : "Assistant"}
          </p>
          {message.unsaved ? (
            <span
              className="text-[11px] text-amber-600 dark:text-amber-400"
              title={message.unsaved}
              role="status"
            >
              not saved — it will not be here after a reload
            </span>
          ) : null}
          {/* Hover-revealed action row — hidden while a response is streaming
              so actions can't target a message mid-turn. */}
          {!disabled && (
            <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:opacity-100">
              <button
                type="button"
                onClick={handleCopy}
                title="Copy"
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              </button>
              {isUser && onEdit && (
                <button
                  type="button"
                  onClick={startEdit}
                  title="Edit &amp; resend"
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Pencil className="h-3 w-3" />
                </button>
              )}
              {!isUser && isLastAssistant && onRegenerate && (
                <button
                  type="button"
                  onClick={() => onRegenerate(message.id)}
                  title="Regenerate response"
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(message.id)}
                  title="Delete"
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
        </div>
        {message.unreadable ? (
          // Stored under a key that is gone (erased, destroyed, refused): the
          // conversation loads around it and says why (R446).
          <p className="text-sm italic text-muted-foreground" data-message-unreadable>
            This message cannot be read: {message.unreadable}
          </p>
        ) : isUser ? (
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
            {message.content}
          </p>
        ) : ask ? (
          <div className="min-w-0 space-y-2 overflow-hidden">
            {askLead ? <MarkdownMessage content={askLead} /> : null}
            <AskCard
              ask={ask}
              open={!!askOpen && !!onAnswer}
              answer={askAnswer ?? null}
              onAnswer={(text) => onAnswer?.(text)}
            />
          </div>
        ) : (
          <div className="min-w-0 overflow-hidden">
            <MarkdownMessage content={message.content} />
          </div>
        )}
        {!isUser && memoryUsed && (memoryUsed.items.length > 0 || memoryUsed.summaryUsed) && (
          <MemoryChip items={memoryUsed.items} summaryUsed={memoryUsed.summaryUsed} />
        )}
        {!isUser && sources.length > 0 && <Sources sources={sources} answer={message.content} />}
        {!isUser && guardrailWarnings.length > 0 && (
          <ul className="mt-2 space-y-0.5" data-guardrail-warnings>
            {guardrailWarnings.map((w) => (
              <li
                key={w}
                className="text-[11px] leading-relaxed text-amber-700 dark:text-amber-400"
              >
                Guardrail: {w}
              </li>
            ))}
          </ul>
        )}
        {!isUser &&
          (() => {
            const widgets = parseWidgets(message.metadata?.widgets ?? []).filter(
              (w) => w.kind === "chart" && (w.rows?.length ?? 0) > 0,
            );
            return widgets.length > 0 ? (
              <div className="mt-3 space-y-3">
                {widgets.map((w) => (
                  <div key={w.id} className="h-72 max-w-2xl">
                    <BiWidgetCard widget={w} />
                  </div>
                ))}
              </div>
            ) : null;
          })()}
        {!isUser && message.metadata?.doc ? (
          <DocResultCard doc={message.metadata.doc as unknown as DocResultMeta} />
        ) : null}
      </div>
    </div>
  );
}

function b64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

// Build a PPTX: fill data + pre-render diagrams once, try the optional
// server-side python-pptx renderer (native editable, slides reviewed), and fall
// back to the in-browser pptxgenjs builder when it isn't configured/reachable.
// One-time notice when Deep mode silently falls back to the browser build.
function notifyDeepFallback() {
  // Has to be loud: the fallback file is byte-for-byte what Fast produces, so
  // an info toast reads as "fine" to someone wondering why Deep changed nothing.
  toast.warning("Deep mode unavailable — built in the browser instead", {
    description:
      "This document is identical to Browser · fast. Start the renderer with `docker compose up -d --build`.",
    duration: 12000,
  });
}

async function buildPptxDoc(
  plan: PptxPlan,
  fileBase: string,
  token: string,
  mode: DocGenMode,
  model?: string,
  data?: DocDataScope,
): Promise<BuiltDoc> {
  // The BI analyst that fills charts with real figures is a second LLM path —
  // it needs the same model, or planning succeeds and every chart still fails.
  // And the agent's pick: what the deck may read (2026-12-17).
  const fill = await materializePptxWithBI(plan, { model, scope: data });
  // A deck where half the queries failed looked identical to one where they all
  // worked — the slides just quietly lost their charts. What failed, and why,
  // goes on the document's card as well as in a toast: a toast is gone in
  // seconds, and the deck stays.
  const notes = fillNotes(fill);
  // Each data slide's words, rewritten from the figures it now shows, and an
  // executive summary of the real findings (insights.ts). The planner wrote
  // them before any data was read.
  const words = await writeInsights(plan, { model });
  if (words.error) {
    notes.push(
      `The slide text was written before the figures were read: ${readableFailure(words.error)}.`,
    );
  } else if (words.dropped > 0) {
    notes.push(
      `${words.dropped} ${words.dropped === 1 ? "statement was" : "statements were"} left out: ${
        words.dropped === 1 ? "its numbers" : "their numbers"
      } could not be traced to the figures.`,
    );
  }
  if (fill.error) {
    // A deck built over a failed read: the charts fall back to bullets, and
    // this is the only place that says why. Before, it said nothing — the
    // warning below needs visuals > 0, and a failed read reported 0.
    toast.error(`Charts could not be filled — ${fill.error}`, {
      description:
        "The deck was built with its chart slides falling back to text. Check the data connection and generate it again.",
      duration: 12000,
    });
  } else if (notes.length) {
    toast.warning(notes[0]!, {
      description: "Those slides say so where the figure would be. The card below keeps this note.",
      duration: 12000,
    });
  }
  attachDiagramSvgs(plan);
  if (mode === "deep") {
    try {
      const resp = await fetch("/api/docgen/pptx", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        // The slide review runs on the chat's model, as the BI fill above does.
        body: JSON.stringify({ plan, verify: true, model }),
      });
      if (resp.ok) {
        const j = (await resp.json()) as { pptx_base64?: string; thumb?: string; notes?: string[] };
        if (j.pptx_base64) {
          // The review is what Deep adds; say what it did, or why it did not run.
          for (const note of j.notes ?? []) {
            if (note.startsWith("Reviewed by")) toast.message(note, { duration: 8000 });
            else toast.warning(note, { duration: 12000 });
          }
          return {
            blob: b64ToBlob(
              j.pptx_base64,
              "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            ),
            filename: fileBase.toLowerCase().endsWith(".pptx") ? fileBase : `${fileBase}.pptx`,
            thumb: j.thumb || pptxThumbUri(plan),
            notes: [...notes, ...(j.notes ?? [])],
          };
        }
      }
      // 501 not_configured or any non-OK → in-browser build below.
    } catch {
      /* network error → in-browser build below */
    }
    notifyDeepFallback();
  }
  const built = await buildPptx(plan, fileBase, { skipMaterialize: true });
  return { ...built, notes };
}

// Deep mode: the server-side python-docx renderer (multi-page, real TOC,
// fixed-width tables); falls back to the in-browser `docx` builder.
async function buildDocxDoc(
  plan: DocxPlan,
  fileBase: string,
  token: string,
  mode: DocGenMode,
): Promise<BuiltDoc> {
  if (mode === "deep") {
    try {
      const resp = await fetch("/api/docgen/docx", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ plan }),
      });
      if (resp.ok) {
        const j = (await resp.json()) as { docx_base64?: string; thumb?: string };
        if (j.docx_base64) {
          return {
            blob: b64ToBlob(
              j.docx_base64,
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ),
            filename: fileBase.toLowerCase().endsWith(".docx") ? fileBase : `${fileBase}.docx`,
            thumb: j.thumb || docxThumbUri(plan),
          };
        }
      }
    } catch {
      /* network error → in-browser build below */
    }
    notifyDeepFallback();
  }
  return buildDocx(plan, fileBase);
}

// Deep mode: the server-side openpyxl renderer (each formula stored with the
// value the app computed for it, xlsxValues.ts); falls back to the in-browser
// write-excel-file builder. The plan is already materialized (data-bound
// sheets → literal rows + formula cells), so both paths get identical inputs.
async function buildXlsxDoc(
  plan: MaterializedXlsxPlan,
  fileBase: string,
  token: string,
  mode: DocGenMode,
): Promise<BuiltDoc> {
  if (mode === "deep") {
    try {
      // Each formula's value, from the app's own engine, so the file shows
      // numbers even where it is previewed rather than opened (xlsxValues.ts).
      const { plan: valued } = withComputedValues(plan);
      const resp = await fetch("/api/docgen/xlsx", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ plan: valued }),
      });
      if (resp.ok) {
        const j = (await resp.json()) as { xlsx_base64?: string; thumb?: string };
        if (j.xlsx_base64) {
          return {
            blob: b64ToBlob(
              j.xlsx_base64,
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            ),
            filename: fileBase.toLowerCase().endsWith(".xlsx") ? fileBase : `${fileBase}.xlsx`,
            thumb: j.thumb || xlsxThumbUri(valued),
          };
        }
      }
    } catch {
      /* network error → in-browser build below */
    }
    notifyDeepFallback();
  }
  return buildXlsx(plan, fileBase);
}

type DocResultMeta = {
  format: DocFormat;
  filename: string;
  thumb: string;
  /** Session-only object URL (present right after generation). */
  url?: string;
  /** Path in the private `chat-docs` bucket — used to mint a signed URL after reload. */
  path?: string;
  /** What the reader should know: visuals that could not be filled, the review's outcome. */
  notes?: string[];
};

const DOC_MIME: Record<DocFormat, string> = {
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function DocResultCard({ doc }: { doc: DocResultMeta }) {
  const Icon = doc.format === "pptx" ? PptIcon : doc.format === "xlsx" ? ExcelIcon : WordIcon;
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const trigger = (href: string) => {
    const a = document.createElement("a");
    a.href = href;
    a.download = doc.filename;
    a.click();
  };
  // The file itself: this session's copy, or after a reload the stored one,
  // which the server opens (it is encrypted under its owner's key). Download
  // and the preview read the same bytes, so what is previewed is what is sent.
  const fetchDocBlob = async (): Promise<Blob> => {
    if (doc.url) return await (await fetch(doc.url)).blob();
    if (!doc.path) throw new Error("This document is no longer available. Regenerate it.");
    const { data: sess } = await supabase.auth.getSession();
    const token = sess.session?.access_token;
    if (!token) throw new Error("Please sign in again");
    const res = await fetch(
      `/api/chat-docs?path=${encodeURIComponent(doc.path)}&filename=${encodeURIComponent(doc.filename)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) {
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (out.error) console.warn("The stored document could not be read", out.error);
      throw new Error(
        out.error
          ? userErrorMessage(out.error, "This document could not be read. Try again in a moment.")
          : "This document has expired or is no longer available.",
      );
    }
    return await res.blob();
  };
  const onDownload = async () => {
    if (doc.url) {
      trigger(doc.url);
      return;
    }
    if (!doc.path) return;
    setBusy(true);
    try {
      const href = URL.createObjectURL(await fetchDocBlob());
      trigger(href);
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) {
      console.warn("The document was not downloaded", e);
      toast.error(
        userErrorMessage(e, "This document could not be downloaded. Try again in a moment."),
        { duration: 10000 },
      );
    } finally {
      setBusy(false);
    }
  };
  const canDownload = !!doc.url || !!doc.path;
  return (
    <div className="mt-3 w-full max-w-sm overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
      {doc.thumb && (
        <button
          type="button"
          onClick={() => canDownload && setPreviewing(true)}
          disabled={!canDownload}
          aria-label={`Preview ${doc.filename}`}
          className="group/preview relative block w-full border-b border-border/60 bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
        >
          <img src={doc.thumb} alt="" className="block w-full" />
          {canDownload && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition group-hover/preview:bg-black/25 group-hover/preview:opacity-100 group-focus-visible/preview:bg-black/25 group-focus-visible/preview:opacity-100">
              <span className="flex items-center gap-1.5 rounded-full bg-background/95 px-3 py-1.5 text-xs font-medium text-foreground shadow">
                <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Preview
              </span>
            </span>
          )}
        </button>
      )}
      <div className="flex items-center gap-2 p-2.5">
        <Icon className="h-6 w-6 shrink-0" />
        <button
          type="button"
          onClick={() => canDownload && setPreviewing(true)}
          disabled={!canDownload}
          className="min-w-0 flex-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
          title={canDownload ? "Preview" : undefined}
        >
          <p className="truncate text-xs font-medium text-foreground hover:underline">
            {doc.filename}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {DOC_FORMAT_LABEL[doc.format]} · ready
          </p>
        </button>
        {canDownload ? (
          <Button size="sm" className="h-7 gap-1.5 text-xs" onClick={onDownload} disabled={busy}>
            <Download className="h-3.5 w-3.5" /> {busy ? "Preparing…" : "Download"}
          </Button>
        ) : (
          <span className="text-[11px] text-muted-foreground">Regenerate to download</span>
        )}
      </div>
      {doc.notes?.length ? (
        <ul className="space-y-1 border-t border-border/60 px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">
          {doc.notes.map((n) => (
            <li key={n} className={n.startsWith("Reviewed by") ? undefined : "text-warning"}>
              {n}
            </li>
          ))}
        </ul>
      ) : null}
      {canDownload && (
        <DocPreviewDialog
          open={previewing}
          onOpenChange={setPreviewing}
          format={doc.format}
          filename={doc.filename}
          load={fetchDocBlob}
          onDownload={onDownload}
          downloading={busy}
        />
      )}
    </div>
  );
}

function MemoryChip({
  items,
  summaryUsed,
}: {
  items: Array<{ id: string; kind: string; content: string; matchScore?: number }>;
  summaryUsed: boolean;
}) {
  const [open, setOpen] = useState(false);
  const count = items.length;
  return (
    <div className="mt-2 inline-flex flex-col gap-1.5 max-w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={count > 0 ? open : undefined}
        className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/5 px-2.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10 transition-colors w-fit"
        title="What the agent remembered for this turn"
      >
        <Sparkles className="h-3 w-3" />
        {count > 0 ? `Memory: ${count} item${count === 1 ? "" : "s"} recalled` : "Memory used"}
        {summaryUsed && <span className="opacity-70">+ summary</span>}
      </button>
      {open && count > 0 && (
        <div className="rounded-md border border-border/60 bg-muted/30 p-2 max-w-md">
          <ol className="space-y-1.5">
            {items.slice(0, 8).map((it, i) => (
              <li key={it.id || i} className="text-[11px] flex gap-2">
                <span className="shrink-0 inline-flex items-center justify-center rounded bg-primary/10 text-primary font-mono text-[9px] px-1 h-4">
                  {it.kind}
                </span>
                <span className="text-muted-foreground line-clamp-2">{it.content}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

// Per-kind presentation. The label is what the reader needs in order to judge
// the answer: a web result is only useful if you can click it, a document is
// only meaningful next to its collection, an MCP call next to its server.
const SOURCE_KIND_META: Record<
  SourceKind,
  { icon: typeof BookOpen; label: string; className: string }
> = {
  web: { icon: Globe, label: "Web", className: "text-sky-600 dark:text-sky-400" },
  kb: { icon: BookOpen, label: "Knowledge base", className: "text-primary" },
  table: { icon: Table2, label: "Data", className: "text-emerald-600 dark:text-emerald-400" },
  mcp: { icon: Plug, label: "MCP", className: "text-violet-600 dark:text-violet-400" },
  tool: { icon: Wrench, label: "Tool", className: "text-amber-600 dark:text-amber-400" },
};

const SOURCE_KIND_ORDER: SourceKind[] = ["web", "kb", "table", "mcp", "tool"];

function Sources({ sources, answer }: { sources: Source[]; answer: string }) {
  // Grouped by kind so several kinds can appear together without reading as one
  // undifferentiated list — the answer says which parts came from where.
  const groups = SOURCE_KIND_ORDER.map((kind) => ({
    kind,
    items: sources.filter((s) => s.kind === kind),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="mt-3 rounded-lg border border-border/60 bg-muted/30 p-3">
      <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5 mb-2">
        <BookOpen className="h-3 w-3 text-primary" />
        Sources ({sources.length})
      </p>
      <div className="space-y-3">
        {groups.map((group) => {
          const meta = SOURCE_KIND_META[group.kind];
          const Icon = meta.icon;
          return (
            <div key={group.kind}>
              {groups.length > 1 && (
                <p className="text-[10px] font-medium text-muted-foreground/80 uppercase tracking-wide flex items-center gap-1 mb-1.5">
                  <Icon className={`h-3 w-3 ${meta.className}`} />
                  {meta.label}
                </p>
              )}
              <ol className="space-y-2">
                {group.items.map((s) => (
                  <li key={`${s.kind}-${s.index}`} className="text-xs flex gap-2">
                    <span className="shrink-0 inline-flex h-5 min-w-5 items-center justify-center rounded bg-primary/10 text-primary font-mono text-[10px] px-1">
                      {s.index}
                    </span>
                    <div className="min-w-0 flex-1">
                      {s.url ? (
                        <a
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-foreground/90 hover:text-primary hover:underline inline-flex items-center gap-1 max-w-full"
                        >
                          <span className="truncate">{s.title}</span>
                          <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-60" />
                        </a>
                      ) : (
                        <p className="font-medium text-foreground/90 truncate">{s.title}</p>
                      )}
                      {s.detail && (
                        <p className="text-[10px] text-muted-foreground mb-1">{s.detail}</p>
                      )}
                      {/* A document the search found and the answer did not use is
                          not its evidence, so no passage of it is quoted. */}
                      {s.snippet &&
                        (s.kind === "kb" && !citesSource(answer, s.index) ? (
                          <p className="text-muted-foreground">
                            Found by the search, not cited in this answer.
                          </p>
                        ) : (
                          <p className="text-muted-foreground line-clamp-4">
                            {sourceExcerpt(s.snippet, answer, s.index)}
                          </p>
                        ))}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ThinkingIndicator({ agent }: { agent?: Agent | null }) {
  return (
    <div className="flex gap-3">
      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
        <Bot className="h-4 w-4" />
      </div>
      <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
        <span className="flex shrink-0 gap-1">
          <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-primary" />
          <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-primary" />
          <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-primary" />
        </span>
        <span className="min-w-0 truncate text-xs">{agent?.name || "Agent"} is thinking...</span>
      </div>
    </div>
  );
}
