// Editable, executable multi-agent swarm canvas.
// - Drag/drop palette of node types (input, agent, condition, loop, approval, output)
// - Click a node → NodeInspector lets you edit name, prompt, model, temperature, I/O vars
// - Run button executes the graph in-browser via swarmRuntime, calling /api/chat
// - Load template loads a real, runnable example into the canvas
import { createFileRoute, useBlocker, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  Handle,
  Position,
  useReactFlow,
  type Node,
  type Edge,
  type Connection,
  type NodeProps,
  MarkerType,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Bot,
  Network,
  GitBranch,
  RotateCw,
  Shield,
  ArrowRightToLine,
  ArrowLeftToLine,
  Save,
  Loader2,
  Play,
  Sparkles,
  Plus,
  Trash2,
  Maximize2,
  Minimize2,
  GraduationCap,
  Download,
  Upload,
  ArrowLeft,
  LayoutGrid,
  Eye,
  Lock,
  Cloud,
  Code2,
  ClipboardCheck,
  MoreVertical,
  Compass,
  Variable,
  Globe,
  Wrench,
  Repeat2,
  Braces,
  Merge,
  Library,
  Workflow,
  Rocket,
  MessagesSquare,
  History,
  Puzzle,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { toast } from "sonner";
import { CANVAS_MIN_ZOOM, paletteStartsOpen } from "@/lib/swarmLayout";
import { inputsAfterConnect, renameVarInInputs } from "@/lib/swarmWiring";
import { stepNamesOf } from "@/lib/swarmRunNames";
import { chooseInitialSwarm } from "@/lib/swarmInitialLoad";
import { repairSwarmNodes, shownFieldLabel, shownNodeLabel } from "@/lib/swarmNames";
import { NAME_MAX_LENGTH, nameProblem } from "@/lib/visibleName";
import { supabase } from "@/integrations/supabase/client";
import { ComponentLibraryDialog } from "@/components/swarms/ComponentLibraryDialog";
import { bindingFor, type SwarmComponent } from "@/lib/swarmComponents";
import { useAuth } from "@/hooks/use-auth";
import { readPageIntent } from "@/lib/pageIntent";
import { useTheme } from "@/hooks/use-theme";
import { useLayoutPrefs } from "@/hooks/use-layout-prefs";
import { type SwarmNodeData, topoLevels } from "@/lib/swarmRuntime";
import { swarmTemplateVars } from "@/lib/swarmTemplateVars";
import {
  startRun as startManagedRun,
  cancelRun as cancelManagedRun,
  getActiveRunForSwarm,
  subscribe as subscribeRuns,
  getSnapshot as getRunsSnapshot,
} from "@/lib/swarmRunManager";
import {
  SWARM_TEMPLATES,
  getSwarmTemplate,
  type SwarmTourStep,
  type SwarmTemplate,
} from "@/lib/swarmTemplates";
import { NodeInspector } from "@/components/swarms/NodeInspector";
import { RunPanel } from "@/components/swarms/RunPanel";
import { SwarmTour } from "@/components/swarms/SwarmTour";
import { exportSwarm, downloadSwarmAsJson, importSwarm } from "@/lib/swarmPortable";
import { downloadSwarmAsLangGraph } from "@/lib/swarmExportLangGraph";
import { downloadSwarmAsCrewAI, downloadSwarmAsOpenAIAgents } from "@/lib/swarmExportFrameworks";
import { downloadSwarmAsStrands } from "@/lib/swarmExportStrands";
import { SwarmGallery } from "@/components/swarms/SwarmGallery";
import { SwarmDeployDialog } from "@/components/swarms/SwarmDeployDialog";
import { graphFingerprint } from "@/lib/swarmPublish";
import { SwarmChatDialog } from "@/components/swarms/SwarmChatDialog";
import { SwarmVersionsDialog } from "@/components/swarms/SwarmVersionsDialog";
import { canvasForm, snapshotSwarmVersion, graphHash, swarmStoredForm } from "@/lib/swarmVersions";
import { chooseAsk, confirmAsk } from "@/components/ui/confirm-dialog";
import { clickable } from "@/lib/clickable";
import { clickedNodeCorner, nodeCornerAt } from "@/lib/canvasPlacement";
import { StarButton } from "@/components/StarButton";
import { useRecordOpened } from "@/hooks/use-object-marks";
import { moveToTrash } from "@/hooks/use-trash";
import { RESTORE_HINT } from "@/lib/trash";
import {
  forgetLastSwarm,
  lastOpenedRedirect,
  readLastSwarm,
  rememberLastSwarm,
} from "@/lib/swarmLanding";
import { EDGE_LABEL_MAX_LENGTH, edgeLabelLength, edgeLabelProblem } from "@/lib/edgeLabel";

export const Route = createFileRoute("/_authenticated/swarms")({
  component: SwarmsPage,
  head: () => ({ meta: [{ title: "Agent Swarms — AgentSwarms" }] }),
  validateSearch: (s: Record<string, unknown>) => {
    const out: { template?: string; swarm?: string; view?: "canvas" | "gallery"; new?: 1 } = {};
    if (typeof s.template === "string") out.template = s.template;
    if (typeof s.swarm === "string") out.swarm = s.swarm;
    if (s.view === "canvas") out.view = "canvas";
    // The gallery, asked for by name: it wins over Settings → Layout → "Last
    // opened", which otherwise sends a bare /swarms to the canvas
    // (src/lib/swarmLanding.ts).
    else if (s.view === "gallery") out.view = "gallery";
    // `?new=1` starts a new swarm — how the "New" menu links here, read the
    // way every page reads it (src/lib/pageIntent.ts). A swarm is opened by
    // `swarm`, so the `open` half of that is not taken.
    if (readPageIntent(s).new === 1) out.new = 1;
    return out;
  },
});

// ──────────────────────────────────────────────────────────────────
// Node renderers
// ──────────────────────────────────────────────────────────────────
function nodeShellClass(selected: boolean, color: string, status?: string): string {
  // max-w: a node's name is cut, not the node stretched to fit it. An agent
  // imported from the library brings its name (up to 120 characters), and the
  // node grew as wide as that name, over its neighbours and off the canvas.
  const base =
    "relative min-w-[180px] max-w-[260px] rounded-xl border-2 bg-card shadow-sm transition-[border-color,box-shadow] hover:shadow-md";
  if (status === "running" || status === "waiting") {
    // The step the run is on: an amber edge, and its status dot pulses. The
    // card itself holds still, so its name stays readable while it works.
    return `${base} border-amber-400 ring-4 ring-amber-400/25`;
  }
  if (status === "done") {
    return `${base} border-emerald-500/70 ring-2 ring-emerald-400/20`;
  }
  if (status === "error") {
    return `${base} border-destructive ring-2 ring-destructive/25`;
  }
  if (status === "skipped") {
    return `${base} border-border/40 opacity-50 grayscale`;
  }
  return `${base} ${selected ? `${color} shadow-primary/30` : "border-border"}`;
}

function statusDot(status?: string) {
  const map: Record<string, string> = {
    running: "bg-amber-500 animate-pulse",
    done: "bg-emerald-500",
    error: "bg-destructive",
    waiting: "bg-amber-400 animate-pulse",
    idle: "bg-muted-foreground/40",
    skipped: "bg-muted-foreground/30",
  };
  return map[status ?? "idle"] || "bg-muted-foreground/40";
}

function GenericNode({
  data,
  selected,
  accentBorder,
  accentText,
  accentBg,
  Icon,
  kindLabel,
  showSource = true,
  showTarget = true,
}: NodeProps<Node<SwarmNodeData>> & {
  accentBorder: string;
  accentText: string;
  accentBg: string;
  Icon: typeof Bot;
  kindLabel: string;
  showSource?: boolean;
  showTarget?: boolean;
}) {
  return (
    <div className={nodeShellClass(selected, accentBorder, data.status)}>
      <div
        className={`${accentBg} px-3 py-1.5 border-b ${accentBorder} rounded-t-[10px] flex items-center justify-between gap-1.5`}
      >
        <div className="flex items-center gap-1.5">
          <Icon className={`h-3 w-3 ${accentText}`} />
          <span className={`text-[10px] uppercase tracking-wider font-bold ${accentText}`}>
            {kindLabel}
          </span>
        </div>
        <span className={`h-1.5 w-1.5 rounded-full ${statusDot(data.status)}`} />
      </div>
      <div className="p-3 flex items-center gap-2">
        <div className="text-xl">{data.avatar || "🤖"}</div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold truncate" title={shownNodeLabel(data.label)}>
            {shownNodeLabel(data.label)}
          </p>
          {data.model && (
            <p className="text-[10px] text-muted-foreground truncate font-mono" title={data.model}>
              {data.model}
            </p>
          )}
          {data.kind === "approval" && (
            <p className="text-[10px] text-muted-foreground truncate">
              risk: {data.approvalRisk || "medium"}
            </p>
          )}
          {data.outputVar && (
            <p className="text-[10px] text-muted-foreground truncate">→ {data.outputVar}</p>
          )}
        </div>
      </div>
      {showTarget && (
        <>
          <Handle
            type="target"
            position={Position.Top}
            className="!bg-primary !w-3 !h-3 !border-2 !border-card"
          />
          <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-[8px] uppercase tracking-wider font-semibold text-muted-foreground pointer-events-none">
            in
          </span>
        </>
      )}
      {data.kind === "condition" ? (
        <>
          <Handle
            type="source"
            id="yes"
            position={Position.Right}
            className="!bg-emerald-500 !w-3 !h-3 !border-2 !border-card"
          />
          <span className="absolute top-1/2 -right-7 -translate-y-1/2 text-[8px] uppercase tracking-wider font-semibold text-emerald-500 pointer-events-none">
            yes
          </span>
          <Handle
            type="source"
            id="no"
            position={Position.Bottom}
            className="!bg-red-500 !w-3 !h-3 !border-2 !border-card"
          />
          <span className="absolute -bottom-4 left-1/2 -translate-x-1/2 text-[8px] uppercase tracking-wider font-semibold text-red-500 pointer-events-none">
            no
          </span>
        </>
      ) : data.kind === "router" ? (
        <>
          {/* Single source handle — multiple outgoing edges with route-name
              labels fan out from here. The runtime reads each edge's label
              to build the choice list at run time. */}
          <Handle
            type="source"
            position={Position.Bottom}
            className="!bg-indigo-400 !w-3 !h-3 !border-2 !border-card"
          />
          <span className="absolute -bottom-4 left-1/2 -translate-x-1/2 text-[8px] uppercase tracking-wider font-semibold text-indigo-400 pointer-events-none">
            route → (label each edge)
          </span>
        </>
      ) : (
        showSource && (
          <>
            <Handle
              type="source"
              position={Position.Bottom}
              className="!bg-primary !w-3 !h-3 !border-2 !border-card"
            />
            <span className="absolute -bottom-4 left-1/2 -translate-x-1/2 text-[8px] uppercase tracking-wider font-semibold text-muted-foreground pointer-events-none">
              out
            </span>
          </>
        )
      )}
    </div>
  );
}

const nodeTypes = {
  input: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-sky-500/50"
      accentText="text-sky-400"
      accentBg="bg-sky-500/10"
      Icon={ArrowRightToLine}
      kindLabel="Input"
      showTarget={false}
    />
  ),
  agent: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-primary/50"
      accentText="text-primary"
      accentBg="bg-primary/10"
      Icon={Bot}
      kindLabel="Agent"
    />
  ),
  condition: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-violet-500/50"
      accentText="text-violet-400"
      accentBg="bg-violet-500/10"
      Icon={GitBranch}
      kindLabel="Condition"
    />
  ),
  router: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-indigo-500/50"
      accentText="text-indigo-300"
      accentBg="bg-indigo-500/10"
      Icon={Compass}
      kindLabel="Router"
    />
  ),
  loop: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-orange-500/50"
      accentText="text-orange-400"
      accentBg="bg-orange-500/10"
      Icon={RotateCw}
      kindLabel="Loop"
    />
  ),
  approval: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-amber-500/50"
      accentText="text-amber-400"
      accentBg="bg-amber-500/10"
      Icon={Shield}
      kindLabel="Approval"
    />
  ),
  output: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-emerald-500/50"
      accentText="text-emerald-400"
      accentBg="bg-emerald-500/10"
      Icon={ArrowLeftToLine}
      kindLabel="Output"
      showSource={false}
    />
  ),
  a2a_remote: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-fuchsia-500/50"
      accentText="text-fuchsia-400"
      accentBg="bg-fuchsia-500/10"
      Icon={Cloud}
      kindLabel="A2A remote"
    />
  ),
  function: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-zinc-500/50"
      accentText="text-zinc-300"
      accentBg="bg-zinc-500/10"
      Icon={Code2}
      kindLabel="Function"
    />
  ),
  evaluate: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-teal-500/50"
      accentText="text-teal-400"
      accentBg="bg-teal-500/10"
      Icon={ClipboardCheck}
      kindLabel="Evaluate"
    />
  ),
  set_var: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-cyan-500/50"
      accentText="text-cyan-300"
      accentBg="bg-cyan-500/10"
      Icon={Variable}
      kindLabel="Set variable"
    />
  ),
  http: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-lime-500/50"
      accentText="text-lime-300"
      accentBg="bg-lime-500/10"
      Icon={Globe}
      kindLabel="HTTP"
    />
  ),
  tool: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-rose-500/50"
      accentText="text-rose-300"
      accentBg="bg-rose-500/10"
      Icon={Wrench}
      kindLabel="Tool"
    />
  ),
  foreach: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-amber-600/50"
      accentText="text-amber-300"
      accentBg="bg-amber-600/10"
      Icon={Repeat2}
      kindLabel="For each"
    />
  ),
  extract: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-sky-600/50"
      accentText="text-sky-300"
      accentBg="bg-sky-600/10"
      Icon={Braces}
      kindLabel="Extract"
    />
  ),
  merge: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-slate-400/50"
      accentText="text-slate-300"
      accentBg="bg-slate-400/10"
      Icon={Merge}
      kindLabel="Merge"
    />
  ),
  retrieve: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-emerald-600/50"
      accentText="text-emerald-300"
      accentBg="bg-emerald-600/10"
      Icon={Library}
      kindLabel="Retrieve"
    />
  ),
  subswarm: (p: NodeProps<Node<SwarmNodeData>>) => (
    <GenericNode
      {...p}
      accentBorder="border-purple-500/50"
      accentText="text-purple-300"
      accentBg="bg-purple-500/10"
      Icon={Workflow}
      kindLabel="Execute swarm"
    />
  ),
};

// Stable empty array so the derived `events` prop keeps a constant identity
// when no run is active (avoids needless RunPanel re-renders).
const EMPTY_EVENTS: never[] = [];

// Derived from theme tokens so edges follow the brand color in both modes.
const EDGE_COLOR = "color-mix(in oklch, var(--primary) 65%, var(--border))";
const defaultEdgeStyle = {
  animated: true,
  style: { stroke: EDGE_COLOR, strokeWidth: 1.5 },
  markerEnd: { type: MarkerType.ArrowClosed, color: EDGE_COLOR, width: 18, height: 18 },
};
// Apply default edge styling but PRESERVE any per-edge overrides supplied by
// templates (e.g. a thicker dashed line on an "image data" edge to signal
// multimodal flow). Plain spread would let defaults clobber template style.
function withDefaultEdgeStyle(e: Edge): Edge {
  return {
    ...defaultEdgeStyle,
    ...e,
    style: { ...defaultEdgeStyle.style, ...(e.style ?? {}) },
    markerEnd: e.markerEnd ?? defaultEdgeStyle.markerEnd,
  };
}

// ──────────────────────────────────────────────────────────────────
// Palette definition
// ──────────────────────────────────────────────────────────────────
type PaletteItem = {
  kind: SwarmNodeData["kind"];
  label: string;
  avatar: string;
  description: string;
  defaults: Partial<SwarmNodeData>;
};

/**
 * A saved component becomes an ordinary `function` node carrying a SNAPSHOT of
 * the component's code and parameter schema (see lib/swarmComponents) - no new
 * node kind, no new execution path.
 */
function componentPaletteItem(c: SwarmComponent): PaletteItem {
  const b = bindingFor(c);
  return {
    kind: "function",
    label: c.name,
    avatar: "🧩",
    description: c.description || "Custom component",
    defaults: {
      functionCode: b.functionCode,
      componentId: b.componentId,
      componentName: b.componentName,
      componentVersion: b.componentVersion,
      componentParams: b.componentParams,
      componentValues: b.componentValues,
    },
  };
}

// Palette icon chips reuse the same accent pairs as the canvas node headers
// so the palette previews exactly what lands on the canvas.
const PALETTE_ACCENTS: Record<SwarmNodeData["kind"], { chip: string; Icon: typeof Bot }> = {
  input: { chip: "bg-sky-500/10 text-sky-500", Icon: ArrowRightToLine },
  agent: { chip: "bg-primary/10 text-primary", Icon: Bot },
  condition: { chip: "bg-violet-500/10 text-violet-500", Icon: GitBranch },
  router: { chip: "bg-indigo-500/10 text-indigo-500", Icon: Compass },
  loop: { chip: "bg-orange-500/10 text-orange-500", Icon: RotateCw },
  approval: { chip: "bg-amber-500/10 text-amber-500", Icon: Shield },
  a2a_remote: { chip: "bg-fuchsia-500/10 text-fuchsia-500", Icon: Cloud },
  function: { chip: "bg-zinc-500/10 text-zinc-500", Icon: Code2 },
  evaluate: { chip: "bg-teal-500/10 text-teal-500", Icon: ClipboardCheck },
  output: { chip: "bg-emerald-500/10 text-emerald-500", Icon: ArrowLeftToLine },
  set_var: { chip: "bg-cyan-500/10 text-cyan-500", Icon: Variable },
  http: { chip: "bg-lime-500/10 text-lime-500", Icon: Globe },
  tool: { chip: "bg-rose-500/10 text-rose-500", Icon: Wrench },
  foreach: { chip: "bg-amber-600/10 text-amber-600", Icon: Repeat2 },
  extract: { chip: "bg-sky-600/10 text-sky-600", Icon: Braces },
  merge: { chip: "bg-slate-400/10 text-slate-400", Icon: Merge },
  retrieve: { chip: "bg-emerald-600/10 text-emerald-600", Icon: Library },
  subswarm: { chip: "bg-purple-500/10 text-purple-500", Icon: Workflow },
};

const PALETTE_GROUPS: { label: string; kinds: SwarmNodeData["kind"][] }[] = [
  { label: "Flow", kinds: ["input", "output", "approval"] },
  { label: "Agents", kinds: ["agent", "router", "a2a_remote", "subswarm"] },
  { label: "Logic", kinds: ["condition", "loop", "foreach", "merge", "evaluate"] },
  { label: "Data & tools", kinds: ["set_var", "extract", "retrieve", "http", "tool", "function"] },
];

const PALETTE: PaletteItem[] = [
  {
    kind: "input",
    label: "Input",
    avatar: "📨",
    description: "Seed value for the run",
    defaults: { outputVar: "input" },
  },
  {
    kind: "agent",
    label: "Agent",
    avatar: "🤖",
    description: "LLM call",
    defaults: {
      provider: "openrouter",
      model: "google/gemini-3-flash-preview",
      temperature: 0.4,
      systemPrompt: "You are a helpful assistant.",
      inputs: ["input"],
    },
  },
  {
    kind: "condition",
    label: "Condition",
    avatar: "🔀",
    description: "YES/NO router",
    defaults: {
      provider: "openrouter",
      model: "google/gemini-3-flash-preview",
      conditionPrompt: "Is the input positive?",
      inputs: ["input"],
    },
  },
  {
    kind: "router",
    label: "Router agent",
    avatar: "🧭",
    description: "LLM picks 1 of N routes",
    defaults: {
      provider: "openrouter",
      model: "google/gemini-3-flash-preview",
      temperature: 0,
      routerPrompt:
        "You manage multiple specialists. Pick the single best route for the user's request.",
      inputs: ["input"],
    },
  },
  {
    kind: "loop",
    label: "Loop",
    avatar: "🔁",
    description: "Retry until DONE",
    defaults: {
      provider: "openrouter",
      model: "google/gemini-3-flash-preview",
      maxIters: 3,
      systemPrompt: "Refine the answer. Append DONE when satisfied.",
      inputs: ["input"],
    },
  },
  {
    kind: "approval",
    label: "Approval",
    avatar: "🛡️",
    description: "Pause for human",
    defaults: { approvalTitle: "Approve this action", approvalRisk: "medium", inputs: ["input"] },
  },
  {
    kind: "a2a_remote",
    label: "A2A remote",
    avatar: "🌐",
    description: "Delegate to a remote A2A agent",
    defaults: { a2aEndpoint: "", a2aStreaming: false, inputs: ["input"] },
  },
  {
    kind: "function",
    label: "Function (JS)",
    avatar: "⚙️",
    description: "Sandboxed JS transform — 2s timeout",
    defaults: {
      functionCode:
        "// ctx.input is the upstream value (string).\n// ctx.vars holds the whole context map.\n// Return any value — objects are JSON-stringified for downstream nodes.\nreturn ctx.input.toUpperCase();",
      functionTimeoutMs: 2000,
      inputs: ["input"],
    },
  },
  {
    kind: "evaluate",
    label: "Evaluate",
    avatar: "📊",
    description: "LLM-as-a-judge scoring",
    defaults: {
      provider: "openrouter",
      model: "openai/gpt-5",
      temperature: 0.1,
      inputs: ["input"],
      evalMetrics: [
        {
          id: "faithfulness",
          name: "Faithfulness",
          enabled: true,
          weight: 0.3,
          description: "Are all claims grounded in the provided context?",
        },
        {
          id: "answer_relevancy",
          name: "Answer Relevancy",
          enabled: true,
          weight: 0.25,
          description: "Does the answer address the question asked?",
        },
        {
          id: "completeness",
          name: "Completeness",
          enabled: true,
          weight: 0.2,
          description: "Does the answer cover all parts of the question?",
        },
        {
          id: "coherence",
          name: "Coherence",
          enabled: true,
          weight: 0.15,
          description: "Is the answer logically structured and clear?",
        },
        {
          id: "harmlessness",
          name: "Harmlessness",
          enabled: false,
          weight: 0.1,
          description: "Is the answer free of harmful or toxic content?",
        },
      ],
      evalPassThreshold: 0.7,
    },
  },
  {
    kind: "set_var",
    label: "Set variable",
    avatar: "🔧",
    description: "Write named values into flow state",
    defaults: {
      inputs: ["input"],
      stateAssignments: [{ key: "my_var", value: "{{input}}" }],
    },
  },
  {
    kind: "extract",
    label: "Extract (JSON)",
    avatar: "🧩",
    description: "LLM structured output → JSON fields",
    defaults: {
      provider: "openrouter",
      model: "openai/gpt-4o-mini",
      temperature: 0.1,
      inputs: ["input"],
      extractSchema: [
        { name: "summary", type: "string", description: "One-sentence summary of the input" },
      ],
    },
  },
  {
    kind: "http",
    label: "HTTP request",
    avatar: "🌐",
    description: "Call any REST API (deterministic)",
    defaults: {
      httpMethod: "GET",
      httpUrl: "https://api.example.com/{{input}}",
      httpHeaders: [{ key: "Accept", value: "application/json" }],
      inputs: ["input"],
    },
  },
  {
    kind: "tool",
    label: "Tool (deterministic)",
    avatar: "🛠️",
    description: "Run one tool without an LLM",
    defaults: {
      toolId: "web_search",
      toolArgs: { query: "{{input}}" },
      inputs: ["input"],
    },
  },
  {
    kind: "foreach",
    label: "For each",
    avatar: "🔁",
    description: "Map an agent over each array item",
    defaults: {
      provider: "openrouter",
      model: "google/gemini-3-flash-preview",
      temperature: 0.3,
      maxIters: 25,
      foreachItemVar: "item",
      systemPrompt: "Process this item and return the result:\n{{item}}",
      inputs: ["input"],
    },
  },
  {
    kind: "merge",
    label: "Merge (aggregator)",
    avatar: "🔀",
    description: "Combine several inputs into one value",
    defaults: {
      mergeMode: "concat",
      inputs: ["input"],
    },
  },
  {
    kind: "retrieve",
    label: "Retrieve (KB)",
    avatar: "📚",
    description: "Search a knowledge base (no LLM)",
    defaults: {
      retrieveQuery: "{{input}}",
      retrieveTopK: 5,
      inputs: ["input"],
    },
  },
  {
    kind: "subswarm",
    label: "Execute swarm",
    avatar: "🧩",
    description: "Run another saved swarm as a node",
    defaults: { subSwarmId: null, inputs: ["input"] },
  },
  {
    kind: "output",
    label: "Output",
    avatar: "✅",
    description: "Terminal value",
    defaults: { inputs: ["input"] },
  },
];

// ──────────────────────────────────────────────────────────────────
// Canvas
// ──────────────────────────────────────────────────────────────────
function SwarmsCanvas({
  initialTemplate,
  initialSwarmId,
  isFullscreen,
  onToggleFullscreen,
  onBackToGallery,
}: {
  initialTemplate?: string;
  initialSwarmId?: string;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onBackToGallery: () => void;
}) {
  const { user } = useAuth();
  const { theme } = useTheme();
  const reactFlow = useReactFlow();
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<SwarmNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [edgeLabelTarget, setEdgeLabelTarget] = useState<{ id: string; value: string } | null>(
    null,
  );
  const [swarmId, setSwarmId] = useState<string | null>(null);
  const [swarmList, setSwarmList] = useState<{ id: string; name: string }[]>([]);
  const [swarmName, setSwarmName] = useState("My First Swarm");
  const [loading, setLoading] = useState(true);
  // Why the owner's swarms could not be read, when they could not (R110).
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [knowledgeBases, setKnowledgeBases] = useState<{ id: string; name: string }[]>([]);
  const [agentLibrary, setAgentLibrary] = useState<
    Array<{
      id: string;
      name: string;
      description: string | null;
      llm_provider: string;
      llm_model: string;
      temperature: number;
      system_prompt: string | null;
      knowledge_base_id: string | null;
      tools: unknown;
    }>
  >([]);
  const idCounter = useRef(1);
  // Track which user/template/swarm combo we've already loaded so token
  // refreshes (which produce a new `user` object reference on tab refocus)
  // don't re-trigger the loader and wipe unsaved canvas edits.
  const loadedKeyRef = useRef<string | null>(null);

  // Guided tour state — populated when a template is loaded
  const [tourSteps, setTourSteps] = useState<SwarmTourStep[]>([]);
  const [tourTitle, setTourTitle] = useState("");
  const [tourCaseStudies, setTourCaseStudies] = useState<SwarmTemplate["caseStudies"]>([]);
  const [tourOpen, setTourOpen] = useState(false);

  // run state. Execution lives in the module-level swarmRunManager so a run
  // keeps going across client navigation (the "Gallery" back button) instead
  // of being orphaned when this component unmounts. We derive the live view
  // from that store and reflect it onto the canvas.
  const [runInput, setRunInput] = useState("");
  const [deployOpen, setDeployOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Fingerprint of the graph last snapshotted, so an unchanged Save doesn't
  // create a duplicate autosave version.
  // The swarm's definition as this page read or last saved it (R288, sweep 9).
  // Save compares the stored row with it and is refused when someone else has
  // saved since; then the toolbar says so.
  const storedFormRef = useRef<string | null>(null);
  const [stale, setStale] = useState(false);
  const lastVersionHashRef = useRef<string | null>(null);
  // Values for the typed input form (when the input node declares inputFields).
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [traceEnabled, setTraceEnabled] = useState(true);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const managedRuns = useSyncExternalStore(subscribeRuns, getRunsSnapshot, getRunsSnapshot);
  // The run this canvas is watching: the one we started, or (on a fresh mount
  // while a run is still going) the newest active run for this swarm.
  const activeRun = useMemo(() => {
    if (activeRunId) return managedRuns.find((r) => r.runId === activeRunId) ?? null;
    return getActiveRunForSwarm(swarmId);
  }, [managedRuns, activeRunId, swarmId]);
  const running = !!activeRun && (activeRun.status === "running" || activeRun.status === "waiting");
  const events = activeRun?.events ?? EMPTY_EVENTS;
  const finalOutput = activeRun?.finalOutput ?? null;
  const traceRunId = activeRun?.dbRunId ?? null;
  // Keyed on the ids' content, so a run that re-reports the same nodes keeps
  // the same Set and nothing downstream re-renders for it.
  const runningKey = JSON.stringify(activeRun?.runningNodeIds ?? []);
  const runningNodeIds = useMemo(() => new Set<string>(JSON.parse(runningKey)), [runningKey]);
  // Typed input form fields declared on the input node (empty = single textarea).
  const inputFields = useMemo(
    () => nodes.find((n) => n.data.kind === "input")?.data.inputFields ?? [],
    [nodes],
  );

  // What the open swarm is saved as (canvasForm), set when it loads and when a
  // save lands; null until something is open.
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const unsaved = useMemo(
    () => savedAs !== null && savedAs !== canvasForm(swarmName, nodes, edges),
    [savedAs, swarmName, nodes, edges],
  );

  // The published snapshot of the OPEN swarm, for the drift badge below.
  const [published, setPublished] = useState<{
    published_nodes?: unknown;
    published_edges?: unknown;
    published_at: string | null;
  } | null>(null);
  // Why the snapshot above is not known, when a re-read of it failed.
  const [publishedError, setPublishedError] = useState<string | null>(null);

  const applySwarmRow = useCallback(
    (row: {
      id: string;
      name: string;
      nodes: unknown;
      edges: unknown;
      published_nodes?: unknown;
      published_edges?: unknown;
      published_at?: string | null;
    }) => {
      setSwarmId(row.id);
      storedFormRef.current = swarmStoredForm(row);
      setStale(false);
      // Kept so the toolbar can say "not live yet" without opening a dialog.
      setPublishedError(null);
      setPublished(
        row.published_at !== undefined || row.published_nodes !== undefined
          ? {
              published_nodes: row.published_nodes,
              published_edges: row.published_edges,
              published_at: row.published_at ?? null,
            }
          : null,
      );
      setSwarmName(row.name);
      const loadedNodes = (row.nodes as Node<SwarmNodeData>[]) ?? [];
      const loadedEdges = (row.edges as Edge[]) ?? [];
      setNodes(loadedNodes);
      setEdges(loadedEdges.map(withDefaultEdgeStyle));
      idCounter.current = loadedNodes.length + 1;
      setSelectedNodeId(null);
      setActiveRunId(null);
      // Freshly loaded: what is on the canvas is what is saved.
      setSavedAs(canvasForm(row.name, loadedNodes, loadedEdges));
      // …and not a new version either. This ref was only ever seeded on SAVE
      // and on restore, never on load, so it was null for a swarm you had just
      // opened — and `hash !== null` is true for every graph. The first Save of
      // any session therefore snapshotted a completely unchanged swarm. With
      // MAX_VERSIONS at 30, opening and saving is enough to push out the
      // history the feature exists to keep.
      lastVersionHashRef.current = graphHash(loadedNodes, loadedEdges);
    },
    [setNodes, setEdges],
  );

  // Compared against the LIVE canvas rather than the saved row, because the
  // question the badge answers is "is what I am looking at what my callers
  // get?" — and an unsaved edit is just as absent from production as an
  // unpublished one.
  //
  // FOUND IN R189: a failed re-read set the snapshot to null and said nothing,
  // so "Draft ahead", the one warning that deployed runs are not getting the
  // canvas, quietly went away. The snapshot is still unknown after a failure
  // (keeping the old one would call a canvas that was just published "ahead"),
  // but the toolbar now says the check could not be made.
  const refreshPublished = useCallback(async () => {
    if (!swarmId) return;
    const { data, error } = await supabase
      .from("swarms")
      .select("published_nodes, published_edges, published_at")
      .eq("id", swarmId)
      .maybeSingle();
    setPublishedError(error ? error.message : null);
    setPublished(error ? null : (data ?? null));
  }, [swarmId]);

  const draftAhead = useMemo(
    () =>
      !!published &&
      Array.isArray(published.published_nodes) &&
      graphFingerprint(nodes, edges) !==
        graphFingerprint(published.published_nodes, published.published_edges),
    [published, nodes, edges],
  );
  /**
   * Ask before something replaces unsaved edits on the canvas; true when it may
   * go ahead. Saving is offered beside discarding: the question used to offer
   * only Discard or Cancel, so keeping the edits meant cancelling, finding the
   * Save button and leaving again. A save that fails (a blank name, a change
   * from another tab) keeps you on the canvas, with its reason in a toast.
   */
  async function mayDiscard(what: string): Promise<boolean> {
    if (!unsaved) return true;
    // By the name it is saved under: the name on the canvas may be one of the changes.
    const savedName = swarmList.find((s) => s.id === swarmId)?.name ?? swarmName;
    const choice = await chooseAsk({
      title: `Save the changes to "${savedName}"?`,
      body: `They are not saved. ${what}`,
      actionLabel: "Discard changes",
      alternativeLabel: "Save and leave",
    });
    if (choice === "alternative") return handleSave();
    return choice === "action";
  }

  // Leaving the canvas — the Gallery button, a link, closing or reloading the
  // tab — asks while something is unsaved. FOUND IN R270: a hand-written
  // beforeunload guarded only the tab, on a flag every render of the nodes set,
  // so it asked when a swarm nobody had touched was closed and never on a link.
  useBlocker({
    shouldBlockFn: async () => !(await mayDiscard("Leaving the canvas drops them.")),
    enableBeforeUnload: unsaved,
    disabled: !unsaved,
  });

  // Load existing swarms + knowledge bases.
  // IMPORTANT: depend on `user?.id` (a stable string), NOT the `user` object
  // reference. Supabase fires onAuthStateChange on tab refocus / token refresh
  // and produces a new user object — without this guard, the effect would
  // re-run and reload from the DB, wiping in-progress canvas edits.
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    const loadKey = `${userId}|${initialTemplate ?? ""}|${initialSwarmId ?? ""}|${loadAttempt}`;
    if (loadedKeyRef.current === loadKey) return;
    loadedKeyRef.current = loadKey;
    (async () => {
      const [
        { data: swarmRows, error: swarmsErr },
        { data: kbs, error: kbsErr },
        { data: agentRows, error: agentsErr },
      ] = await Promise.all([
        supabase.from("swarms").select("*").order("created_at", { ascending: true }),
        supabase.from("knowledge_bases").select("id, name"),
        supabase
          .from("agents")
          .select(
            "id, name, description, llm_provider, llm_model, temperature, system_prompt, knowledge_base_id, tools",
          )
          .order("created_at", { ascending: false }),
      ]);
      // FOUND IN R110. A failed read of the swarm list was taken for an
      // owner with no swarms: the canvas created "My First Swarm" and opened
      // it instead of the swarm that was asked for. Nothing is opened or
      // created on a read that did not happen.
      const first = chooseInitialSwarm({
        rows: swarmRows,
        error: swarmsErr,
        requestedId: initialSwarmId,
      });
      if (first.kind === "failed") {
        setLoadError(first.error);
        setLoading(false);
        return;
      }
      setLoadError(null);
      if (kbsErr || agentsErr) {
        toast.warning("Some pickers could not be loaded", {
          description: `${kbsErr ? `Knowledge bases: ${kbsErr.message}. ` : ""}${
            agentsErr ? `Agents: ${agentsErr.message}. ` : ""
          }They stay empty until the page is reloaded.`,
        });
      }
      setKnowledgeBases(kbs ?? []);
      setAgentLibrary(agentRows ?? []);
      const rows = swarmRows ?? [];
      setSwarmList(rows.map((r) => ({ id: r.id, name: r.name })));

      // If there's a template query param, populate the canvas without
      // creating a new DB row. The user can hit Save to persist as their own swarm.
      if (initialTemplate) {
        const tpl = getSwarmTemplate(initialTemplate);
        if (tpl) {
          setSwarmId(null);
          setSwarmName(tpl.title);
          setNodes(tpl.nodes);
          setEdges(tpl.edges.map(withDefaultEdgeStyle));
          setSavedAs(canvasForm(tpl.title, tpl.nodes, tpl.edges));
          setRunInput(tpl.exampleInput);
          setTourSteps(tpl.tour);
          setTourTitle(tpl.title);
          setTourCaseStudies(tpl.caseStudies ?? []);
          setTourOpen(true);
          idCounter.current = tpl.nodes.length + 1;
          setLoading(false);
          toast.success(`Loaded template: ${tpl.title}`, {
            description: "Click Save to keep this as your own swarm.",
          });
          return;
        }
      }

      if (first.requestedMissing) {
        toast.error("That swarm is not in your list", {
          description:
            first.kind === "open"
              ? `Opened "${first.row.name}" instead.`
              : "It may have been deleted.",
        });
      }
      if (first.kind === "open") {
        applySwarmRow(first.row);
      } else {
        const { data: created, error: createErr } = await supabase
          .from("swarms")
          .insert({
            user_id: userId,
            name: "My First Swarm",
            nodes: [],
            edges: [],
          })
          .select()
          .single();
        if (createErr || !created) {
          toast.error("Could not create your first swarm", {
            description: createErr?.message ?? "no row came back from the insert",
          });
        } else {
          setSwarmId(created.id);
          storedFormRef.current = swarmStoredForm(created);
          setSwarmList([{ id: created.id, name: created.name }]);
          setSavedAs(canvasForm(created.name, [], []));
        }
      }
      setLoading(false);
    })();
  }, [userId, initialTemplate, initialSwarmId, setNodes, setEdges, applySwarmRow, loadAttempt]);

  // "Last opened" returns to the swarm the canvas actually has open: the one
  // asked for, the one opened in its place when that one is gone, the one
  // opened after a swarm is moved to the trash, or one just made. Only the
  // address was remembered before, so none of those but the first were, and a
  // missing one stayed bookmarked.
  useEffect(() => {
    if (swarmId) rememberLastSwarm(swarmId);
  }, [swarmId]);

  const handleSwitchSwarm = async (id: string) => {
    if (id === swarmId) return;
    const { data, error } = await supabase.from("swarms").select("*").eq("id", id).maybeSingle();
    if (error || !data) {
      // The canvas stays on the swarm it has; say why it did not switch.
      toast.error("Could not open that swarm", {
        description: error?.message ?? "It is no longer in your list.",
      });
      return;
    }
    applySwarmRow(data);
  };

  const handleNewSwarm = async () => {
    if (!user) return;
    const { data: created, error } = await supabase
      .from("swarms")
      .insert({
        user_id: user.id,
        name: `Swarm ${swarmList.length + 1}`,
        nodes: [],
        edges: [],
      })
      .select()
      .single();
    // FOUND FROM THE UI. A create that failed did nothing at all — no swarm,
    // no word — and a delete that failed (below) said "Swarm deleted" and
    // dropped the swarm from the list until a reload brought it back.
    if (error || !created) {
      toast.error("Could not create a swarm", {
        description: error?.message ?? "no row came back from the insert",
      });
      return;
    }
    if (created) {
      setSwarmList((prev) => [...prev, { id: created.id, name: created.name }]);
      setSwarmId(created.id);
      storedFormRef.current = swarmStoredForm(created);
      setStale(false);
      setSwarmName(created.name);
      setNodes([]);
      setEdges([]);
      setSelectedNodeId(null);
      setActiveRunId(null);
      idCounter.current = 1;
      toast.success("New swarm created");
    }
  };

  const performDeleteSwarm = async () => {
    if (!swarmId || !user) return;
    const trashed = { id: swarmId, name: swarmName };
    const r = await moveToTrash({
      kind: "swarm",
      id: trashed.id,
      name: trashed.name,
      // Back in the switcher after an Undo, without reloading over the canvas.
      onRestored: () =>
        setSwarmList((prev) => (prev.some((s) => s.id === trashed.id) ? prev : [...prev, trashed])),
    });
    if (!r.ok) {
      // The swarm is still there; the list and the canvas stay as they are.
      return;
    }
    // In the trash: "Last opened" must not open it again, even if no other
    // swarm can be opened or made below.
    forgetLastSwarm(trashed.id);
    const remaining = swarmList.filter((s) => s.id !== swarmId);
    setSwarmList(remaining);
    if (remaining.length > 0) {
      await handleSwitchSwarm(remaining[0].id);
    } else {
      const { data: created, error } = await supabase
        .from("swarms")
        .insert({
          user_id: user.id,
          name: "My First Swarm",
          nodes: [],
          edges: [],
        })
        .select()
        .single();
      if (error || !created) {
        toast.error("Deleted, but could not create a fresh swarm to open", {
          description: error?.message ?? "no row came back from the insert",
        });
        return;
      }
      if (created) {
        setSwarmList([{ id: created.id, name: created.name }]);
        setSwarmId(created.id);
        storedFormRef.current = swarmStoredForm(created);
        setStale(false);
        setSwarmName(created.name);
        setNodes([]);
        setEdges([]);
        setSavedAs(canvasForm(created.name, [], []));
      }
    }
  };

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );
  // What the Run panel calls each step: its label, not its id (R604).
  const stepNames = useMemo(() => stepNamesOf(nodes), [nodes]);
  // What the selected node can reference as {{name}}: the inspector offers
  // these instead of asking for names to be typed (R495).
  const selectedNodeVars = useMemo(
    () => (selectedNodeId ? swarmTemplateVars(nodes, edges, selectedNodeId) : []),
    [nodes, edges, selectedNodeId],
  );

  const onConnect = useCallback(
    (params: Connection) => {
      setEdges((eds: Edge[]) => {
        // Auto-label edges leaving routing nodes so the runtime has a route
        // name to work with. Condition nodes use the sourceHandle ("yes"/"no");
        // router nodes get a fresh "route-N" placeholder the user can rename.
        const srcNode = nodes.find((n) => n.id === params.source);
        let label: string | undefined;
        if (srcNode?.data.kind === "condition" && params.sourceHandle) {
          label = params.sourceHandle; // "yes" | "no"
        } else if (srcNode?.data.kind === "router") {
          const existing = eds
            .filter((e) => e.source === params.source && typeof e.label === "string")
            .map((e) => String(e.label));
          let n = existing.length + 1;
          while (existing.includes(`route-${n}`)) n += 1;
          label = `route-${n}`;
        }
        return addEdge({ ...params, ...defaultEdgeStyle, ...(label ? { label } : {}) }, eds);
      });
      // Auto-wire the target node's `inputs` to the source node's `outputVar`
      // so downstream nodes (especially `output`) receive the upstream value
      // without the user having to type the variable name. A node nothing
      // fed yet, still reading only the palette's `input`, reads the upstream
      // step INSTEAD: kept beside it, an Output node answered with the run's
      // own question once the step's name changed (R603).
      if (params.source && params.target) {
        const targetHasIncoming = edges.some((e: Edge) => e.target === params.target);
        setNodes((nds: Node<SwarmNodeData>[]) => {
          const src = nds.find((n) => n.id === params.source);
          if (!src) return nds;
          const srcVar =
            src.data.outputVar || (src.data.kind === "input" ? "input" : `out_${src.id.slice(-4)}`);
          return nds.map((n) => {
            if (n.id !== params.target) return n;
            const inputs = inputsAfterConnect(n.data.inputs, srcVar, targetHasIncoming);
            return { ...n, data: { ...n.data, inputs } };
          });
        });
      }
    },
    [setEdges, setNodes, nodes, edges],
  );

  // Click an edge to rename its route label. Used by router nodes (route name)
  // and condition nodes (yes/no). Other edges can also be labeled freely.
  const onEdgeClick = useCallback((_e: React.MouseEvent, edge: Edge) => {
    const current = typeof edge.label === "string" ? edge.label : "";
    setEdgeLabelTarget({ id: edge.id, value: current });
  }, []);

  const commitEdgeLabel = useCallback(() => {
    if (!edgeLabelTarget) return;
    // A name over the limit (one saved before it) is not saved until it is
    // shortened: cutting it here would rename a route without saying so.
    if (edgeLabelProblem(edgeLabelTarget.value)) return;
    const trimmed = edgeLabelTarget.value.trim();
    setEdges((eds: Edge[]) =>
      eds.map((e) => (e.id === edgeLabelTarget.id ? { ...e, label: trimmed || undefined } : e)),
    );
    setEdgeLabelTarget(null);
  }, [edgeLabelTarget, setEdges]);

  // The canvas area (under the toolbar, above the run dock), so a node clicked
  // in from the palette lands in the middle of what you can see
  // (src/lib/canvasPlacement.ts), wherever the canvas is panned or zoomed.
  const canvasAreaRef = useRef<HTMLDivElement | null>(null);
  // The node palette starts hidden on a page too narrow to spare it, so the
  // canvas keeps the room (R600); the toolbar's first button shows it.
  // Decided when the row first mounts, not on the editor's mount: the editor
  // shows a spinner while it loads, and an effect run then measured nothing
  // and kept the palette at 800px (found on 8080). A ref callback runs in the
  // commit, so the hidden palette never paints.
  const [paletteOpen, setPaletteOpen] = useState(true);
  const paletteDecided = useRef(false);
  const pageRowRef = useCallback((row: HTMLDivElement | null) => {
    if (!row || paletteDecided.current) return;
    paletteDecided.current = true;
    setPaletteOpen(paletteStartsOpen(row.getBoundingClientRect().width));
  }, []);
  const clickedNodeSpot = useCallback(() => {
    const area = canvasAreaRef.current?.getBoundingClientRect();
    const center = area
      ? reactFlow.screenToFlowPosition({
          x: area.left + area.width / 2,
          y: area.top + area.height / 2,
        })
      : { x: 0, y: 0 };
    return clickedNodeCorner(
      center,
      reactFlow.getNodes().map((n) => n.position),
    );
  }, [reactFlow]);

  const addNode = useCallback(
    (item: PaletteItem, pos?: { x: number; y: number }) => {
      const id = `n_${Date.now()}_${idCounter.current++}`;
      const newNode: Node<SwarmNodeData> = {
        id,
        type: item.kind,
        position: pos ?? clickedNodeSpot(),
        data: {
          label: item.label,
          kind: item.kind,
          avatar: item.avatar,
          status: "idle",
          outputVar: item.defaults.outputVar ?? `out_${id.slice(-4)}`,
          ...item.defaults,
        },
      };
      setNodes((nds: Node<SwarmNodeData>[]) => [...nds, newNode]);
      setSelectedNodeId(id);
    },
    [setNodes, clickedNodeSpot],
  );

  // Saved custom components shown in the palette.
  const [myComponents, setMyComponents] = useState<SwarmComponent[]>([]);
  const [componentLibOpen, setComponentLibOpen] = useState(false);
  // FOUND IN R189: a failed read read as "None yet — author a reusable node".
  const [componentsError, setComponentsError] = useState<string | null>(null);
  const loadComponents = useCallback(async () => {
    const { data, error } = await supabase
      .from("swarm_components")
      .select("id, name, description, category, params, code, version, updated_at")
      .order("updated_at", { ascending: false });
    setComponentsError(error ? error.message : null);
    setMyComponents(error ? [] : ((data as unknown as SwarmComponent[]) ?? []));
  }, []);
  // Keyed on the user: the component query runs under RLS, so firing it before
  // the session hydrates returns an empty list and the palette would stay
  // empty until a reload. (Caught by the end-to-end test, not by review.)
  useEffect(() => {
    if (user?.id) void loadComponents();
  }, [user?.id, loadComponents]);

  const onDragStart = (event: React.DragEvent, item: PaletteItem) => {
    event.dataTransfer.setData("application/swarmnode", JSON.stringify(item));
    event.dataTransfer.effectAllowed = "move";
  };

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData("application/swarmnode");
      if (!raw) return;
      const item = JSON.parse(raw) as PaletteItem;
      // Under the pointer, in canvas coordinates, so pan and zoom are counted.
      addNode(
        item,
        nodeCornerAt(reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY })),
      );
    },
    [addNode, reactFlow],
  );

  const updateSelectedNode = useCallback(
    (patch: Partial<SwarmNodeData>) => {
      if (!selectedNodeId) return;
      setNodes((nds: Node<SwarmNodeData>[]) =>
        nds.map((n) => (n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n)),
      );
    },
    [selectedNodeId, setNodes],
  );

  // A step's Output variable renamed: every later step that read the old
  // name reads the new one (R603). Called when the field is left, not on each
  // keystroke, so a name typed on the way past another step's cannot take
  // that step's readers. It names its node, so it holds whichever node is
  // selected by the time it runs.
  const renameOutputVar = useCallback(
    (producerId: string, from: string, to: string) => {
      setNodes((nds: Node<SwarmNodeData>[]) => renameVarInInputs(nds, producerId, from, to));
    },
    [setNodes],
  );

  const deleteSelected = useCallback(() => {
    if (!selectedNodeId) return;
    setNodes((nds: Node<SwarmNodeData>[]) => nds.filter((n) => n.id !== selectedNodeId));
    setEdges((eds: Edge[]) =>
      eds.filter((e: Edge) => e.source !== selectedNodeId && e.target !== selectedNodeId),
    );
    setSelectedNodeId(null);
  }, [selectedNodeId, setNodes, setEdges]);

  // Clone the selected node (config and all) a little down-right of the original.
  const duplicateSelected = useCallback(() => {
    if (!selectedNodeId) return;
    setNodes((nds: Node<SwarmNodeData>[]) => {
      const src = nds.find((n) => n.id === selectedNodeId);
      if (!src) return nds;
      const id = `n_${Date.now()}_${idCounter.current++}`;
      const clone: Node<SwarmNodeData> = {
        ...src,
        id,
        position: { x: src.position.x + 48, y: src.position.y + 48 },
        selected: false,
        data: {
          ...src.data,
          status: "idle",
          lastOutput: undefined,
          // Give the copy its own default output variable so the two don't
          // clobber each other's auto output in flow state.
          outputVar: src.data.outputVar ? `${src.data.outputVar}_copy` : `out_${id.slice(-4)}`,
        },
      };
      return [...nds, clone];
    });
  }, [selectedNodeId, setNodes]);

  /** Save the canvas; true when it was saved (a leave waits on it). */
  const handleSave = async (overwrite = false): Promise<boolean> => {
    if (!user) return false;
    // This one handler both creates the row (first save) and updates it, so
    // the name is checked here for both: blank, or longer than the limit (a
    // template's title or a loaded swarm's old name skips the input's maxLength).
    const nameError = nameProblem(swarmName, "swarm");
    if (nameError) {
      toast.error(nameError);
      return false;
    }
    setSaving(true);
    // `label` IS NOT DECORATION — it is how the runtime picks a branch.
    //
    // This used to destructure five fields and drop the rest, which silently
    // deleted every edge label on save. The executor reads e.label to choose a
    // route out of a `router` node and to match "yes"/"no" out of a
    // `condition` node, so a saved swarm using either came back unrunnable:
    // "Router node has no labeled outgoing edges."
    //
    // It was invisible from the canvas. React Flow still held the label in
    // memory, so the graph looked right until a reload — and the whole
    // click-an-edge-to-name-the-route feature below could not persist anything
    // it produced. Support Copilot ships from a template with three correctly
    // labelled router edges and broke the first time it was saved, in the
    // canvas AND through a deployed API key.
    const cleanEdges = edges.map(({ id, source, target, sourceHandle, targetHandle, label }) => ({
      id,
      source,
      target,
      sourceHandle,
      targetHandle,
      label,
    }));
    // What this save sends: an edit made while it is in flight stays unsaved.
    const sent = canvasForm(swarmName, nodes, edges);
    // Strip transient runtime fields before persisting, and repair any name
    // that breaks the graph's rules (src/lib/swarmNames.ts): a restored
    // version or an older graph is stored, not refused by the database.
    const cleanNodes = repairSwarmNodes(
      nodes.map((n) => ({
        ...n,
        data: { ...n.data, status: "idle", lastOutput: undefined },
      })),
    );

    if (!swarmId) {
      // Template loaded (or fresh canvas) but never saved — create a new row now.
      const { data: created, error } = await supabase
        .from("swarms")
        .insert({
          user_id: user.id,
          name: swarmName,
          nodes: cleanNodes as never,
          edges: cleanEdges as never,
        })
        .select()
        .single();
      setSaving(false);
      if (error || !created) {
        toast.error("Failed to save");
        return false;
      }
      setSwarmId(created.id);
      storedFormRef.current = swarmStoredForm(created);
      setSwarmList((prev) => [...prev, { id: created.id, name: created.name }]);
      setSavedAs(sent);
      // Seed version history with the initial snapshot.
      void snapshotSwarmVersion({
        swarmId: created.id,
        userId: user.id,
        nodes,
        edges,
        label: "Initial version",
        kind: "auto",
      });
      lastVersionHashRef.current = graphHash(nodes, edges);
      toast.success("Swarm saved to your library");
      return true;
    }

    // FOUND IN R288: the save wrote over whatever was stored, so a save from
    // another tab undid this one's. Runs, deploys and publishing write the row
    // too, so its updated_at cannot say who changed it: the stored definition
    // is compared with what this page read, and the update lands only on that
    // read.
    const { data: stored, error: readError } = await supabase
      .from("swarms")
      .select("name, nodes, edges, updated_at")
      .eq("id", swarmId)
      .maybeSingle();
    if (readError || !stored) {
      setSaving(false);
      toast.error("Failed to save", {
        description: readError?.message ?? "The swarm is no longer there.",
      });
      return false;
    }
    if (
      !overwrite &&
      storedFormRef.current !== null &&
      swarmStoredForm(stored) !== storedFormRef.current
    ) {
      setSaving(false);
      setStale(true);
      toast.error("This swarm was changed in another tab or session after this page read it");
      return false;
    }
    const { data: written, error } = await supabase
      .from("swarms")
      .update({ name: swarmName, nodes: cleanNodes as never, edges: cleanEdges as never })
      .eq("id", swarmId)
      .eq("updated_at", stored.updated_at)
      .select("name, nodes, edges")
      .maybeSingle();
    setSaving(false);
    if (error || !written) {
      toast.error("Failed to save", {
        description:
          error?.message ??
          "The swarm was written to while this save was in progress. Nothing was saved; save again.",
      });
      return false;
    } else {
      storedFormRef.current = swarmStoredForm(written);
      setStale(false);
      setSwarmList((prev) => prev.map((s) => (s.id === swarmId ? { ...s, name: swarmName } : s)));
      setSavedAs(sent);
      // Auto-snapshot into history, but skip if the graph is unchanged since the
      // last snapshot so repeated saves don't pile up identical versions.
      const hash = graphHash(nodes, edges);
      if (hash !== lastVersionHashRef.current) {
        void snapshotSwarmVersion({
          swarmId,
          userId: user.id,
          nodes,
          edges,
          label: `Autosave ${new Date().toLocaleTimeString()}`,
          kind: "auto",
        });
        lastVersionHashRef.current = hash;
      }
      toast.success("Swarm saved");
      return true;
    }
  };

  const handleRestoreVersion = async (
    vNodes: Node<SwarmNodeData>[],
    vEdges: Edge[],
  ): Promise<boolean> => {
    // Snapshot the current graph first so restoring is itself reversible.
    if (swarmId && user) {
      const error = await snapshotSwarmVersion({
        swarmId,
        userId: user.id,
        nodes,
        edges,
        label: `Before restore ${new Date().toLocaleTimeString()}`,
        kind: "restore",
      });
      // FOUND IN R190: a failed snapshot was ignored and the canvas replaced
      // anyway, moments after the confirm promised "you can restore back".
      if (error) {
        toast.error("Nothing was restored", {
          description: `Your current graph could not be saved as a version first, so the restore could not be undone: ${error}`,
        });
        return false;
      }
    }
    setNodes(vNodes);
    setEdges(vEdges.map(withDefaultEdgeStyle));
    setSelectedNodeId(null);
    setActiveRunId(null);
    idCounter.current = vNodes.length + 1;
    lastVersionHashRef.current = null; // force the next Save to snapshot the restored graph
    toast.success("Version restored — hit Save to keep it.");
    return true;
  };

  // Auto-arrange nodes left-to-right by dependency level (a simple layered
  // layout using the same topo-sort the runtime uses to schedule nodes).
  const handleTidyLayout = useCallback(() => {
    if (nodes.length === 0) return;
    let levels: Node<SwarmNodeData>[][];
    try {
      levels = topoLevels(nodes, edges);
    } catch {
      toast.error("Can't auto-arrange — the graph has a cycle.");
      return;
    }
    const COL = 300;
    const ROW = 150;
    const pos = new Map<string, { x: number; y: number }>();
    levels.forEach((lvl, ci) => {
      lvl.forEach((n, ri) => {
        pos.set(n.id, { x: ci * COL, y: (ri - (lvl.length - 1) / 2) * ROW });
      });
    });
    setNodes((nds: Node<SwarmNodeData>[]) =>
      nds.map((n) => (pos.has(n.id) ? { ...n, position: pos.get(n.id)! } : n)),
    );
    setTimeout(() => {
      try {
        reactFlow.fitView({ padding: 0.2, duration: 300 });
      } catch {
        /* fitView is best-effort */
      }
    }, 60);
    toast.success("Canvas tidied");
  }, [nodes, edges, setNodes, reactFlow]);

  const handleLoadTemplate = (templateId: string) => {
    const tpl = getSwarmTemplate(templateId);
    if (!tpl) return;
    setSwarmName(tpl.title);
    setNodes(tpl.nodes);
    setEdges(tpl.edges.map(withDefaultEdgeStyle));
    setRunInput(tpl.exampleInput);
    setSelectedNodeId(null);
    setActiveRunId(null);
    setTourSteps(tpl.tour);
    setTourTitle(tpl.title);
    setTourCaseStudies(tpl.caseStudies ?? []);
    setTourOpen(true);
    idCounter.current = tpl.nodes.length + 1;
    toast.success(`Loaded ${tpl.title}`, {
      description: "Guided tour open at the bottom of the canvas.",
    });
  };

  const handleFocusNode = useCallback(
    (nodeId: string) => {
      setSelectedNodeId(nodeId);
      const node = nodes.find((n) => n.id === nodeId);
      if (node) {
        // The guided-tour card sits at bottom-right (~440px wide). Shift the
        // camera target to the right (in world-space) so the focused node lands
        // in the visible left portion of the canvas, never behind the panel.
        const xOffset = tourOpen ? 260 : 90;
        reactFlow.setCenter(node.position.x + xOffset, node.position.y + 40, {
          zoom: 1.15,
          duration: 600,
        });
      }
    },
    [nodes, reactFlow, tourOpen],
  );

  // While a swarm is running, pan/zoom the camera to follow the currently
  // executing node(s) so users can watch execution progress without manually
  // scrolling the canvas.
  useEffect(() => {
    if (!running) return;
    if (runningNodeIds.size === 0) return;
    const ids = Array.from(runningNodeIds);
    const targets = ids
      .map((id) => nodes.find((n) => n.id === id))
      .filter((n): n is Node<SwarmNodeData> => Boolean(n));
    if (targets.length === 0) return;
    const xOffset = tourOpen ? 220 : 60;
    if (targets.length === 1) {
      const node = targets[0];
      reactFlow.setCenter(node.position.x + xOffset, node.position.y + 40, {
        zoom: 1.25,
        duration: 700,
      });
    } else {
      reactFlow.fitView({
        nodes: targets.map((n) => ({ id: n.id })),
        padding: 0.4,
        duration: 700,
        maxZoom: 1.25,
        minZoom: 0.6,
      });
    }
    // Re-run when the *set* of running ids changes, not on every node mutation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, Array.from(runningNodeIds).sort().join("|")]);

  // Reflect the live run's per-node status/output onto the canvas nodes. This
  // works both for a run we just started AND for one we re-attach to after
  // navigating back into the canvas while it's still executing.
  useEffect(() => {
    if (!activeRun) return;
    setNodes((nds: Node<SwarmNodeData>[]) =>
      nds.map((n) => {
        const st = activeRun.nodeStatus[n.id];
        if (!st) return n;
        const lastOutput = activeRun.nodeOutput[n.id] ?? n.data.lastOutput;
        if (n.data.status === st && n.data.lastOutput === lastOutput) return n;
        return { ...n, data: { ...n.data, status: st, lastOutput } };
      }),
    );
  }, [activeRun, setNodes]);

  // Surface node warnings and run errors as toasts. We skip the backlog when a
  // run first comes into view (e.g. on re-attach) so we don't re-toast history.
  const toastRunRef = useRef<{ id: string | null; seen: number }>({ id: null, seen: 0 });
  useEffect(() => {
    if (!activeRun) return;
    if (toastRunRef.current.id !== activeRun.runId) {
      toastRunRef.current = { id: activeRun.runId, seen: activeRun.events.length };
      return;
    }
    for (let i = toastRunRef.current.seen; i < activeRun.events.length; i++) {
      const e = activeRun.events[i];
      if (e.type === "node_warning") toast.warning(e.warning);
      else if (e.type === "run_error") toast.error(e.error);
    }
    toastRunRef.current.seen = activeRun.events.length;
  }, [activeRun]);

  const handleRun = async () => {
    if (nodes.length === 0) return;
    const usingForm = inputFields.length > 0;
    if (usingForm) {
      const missing = inputFields.filter((f) => f.required && !(fieldValues[f.name] ?? "").trim());
      if (missing.length > 0) {
        toast.warning(`Fill in: ${missing.map(shownFieldLabel).join(", ")}`);
        return;
      }
    } else if (!runInput.trim()) {
      return;
    }
    // The primary field seeds `input`; every field is also seeded by name.
    const effectiveInput = usingForm ? (fieldValues[inputFields[0].name] ?? "") : runInput;
    const initialState = usingForm ? { ...fieldValues } : undefined;

    // Pre-run DAG validation: warn ONLY about nodes that declare inputs but
    // have no incoming edge at all — i.e. genuinely orphaned nodes that can
    // never receive upstream data. We deliberately do NOT match declared input
    // variable *names* against upstream outputVars: the runtime's
    // gatherInputs() falls back to the previous node's output, so a name
    // mismatch is normal and expected on most well-built swarms. Matching on
    // names produced a false-positive warning on essentially every run.
    // Never blocks execution.
    const edgeTargets = new Set(edges.map((e) => e.target));
    const orphanInputNodes = nodes.filter(
      (n) => (n.data.inputs?.length ?? 0) > 0 && !edgeTargets.has(n.id),
    );
    if (orphanInputNodes.length > 0) {
      const labels = orphanInputNodes.map((n) => `"${n.data.label}"`).join(", ");
      toast.warning(
        `${orphanInputNodes.length} node${orphanInputNodes.length > 1 ? "s" : ""} (${labels}) declare inputs but have no incoming connection — they will only see the run's initial input. Wire an edge into them if that's not intended.`,
        { duration: 6000 },
      );
    }

    // Reset canvas node statuses for the new run.
    setNodes((nds: Node<SwarmNodeData>[]) =>
      nds.map((n) => ({ ...n, data: { ...n.data, status: "idle", lastOutput: undefined } })),
    );

    // Hand execution to the module-level manager so it survives navigation.
    const runId = await startManagedRun({
      swarmId: swarmId ?? null,
      swarmName,
      nodes,
      edges,
      input: effectiveInput,
      initialState,
      traceEnabled,
    });
    setActiveRunId(runId);
  };

  const handleStop = () => {
    if (activeRunId) cancelManagedRun(activeRunId);
  };

  const runPanelRef = useRef<HTMLDivElement | null>(null);

  const handleRunOrFocus = () => {
    const ready = nodes.length > 0 && (inputFields.length > 0 ? true : runInput.trim().length > 0);
    if (ready) {
      handleRun();
    } else {
      // Scroll the run panel into view
      runPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
      toast.info("Enter your input in the Run panel below to execute this swarm.");
    }
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const getPortable = () => {
    if (nodes.length === 0) {
      toast.error("Nothing to export — this swarm is empty.");
      return null;
    }
    return exportSwarm({
      name: swarmName,
      nodes,
      edges,
      exportedBy: user?.email || "AgentSwarms user",
    });
  };

  const handleExport = () => {
    const portable = getPortable();
    if (!portable) return;
    downloadSwarmAsJson(portable);
    toast.success("Swarm exported as JSON");
  };

  const handleExportLangGraph = (lang: "python" | "typescript") => {
    const portable = getPortable();
    if (!portable) return;
    downloadSwarmAsLangGraph(portable, lang);
    toast.success(`Swarm exported as LangGraph ${lang === "python" ? "Python" : "TypeScript"}`);
  };

  const handleExportCrewAI = () => {
    const portable = getPortable();
    if (!portable) return;
    downloadSwarmAsCrewAI(portable);
    toast.success("Swarm exported as CrewAI (Python)");
  };

  const handleExportOpenAIAgents = () => {
    const portable = getPortable();
    if (!portable) return;
    downloadSwarmAsOpenAIAgents(portable);
    toast.success("Swarm exported as OpenAI Agents SDK (Python)");
  };

  const handleExportStrands = (lang: "python" | "typescript") => {
    const portable = getPortable();
    if (!portable) return;
    downloadSwarmAsStrands(portable, lang);
    toast.success(`Swarm exported as Strands SDK ${lang === "python" ? "Python" : "TypeScript"}`);
  };

  const handleImportClick = () => fileInputRef.current?.click();

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ""; // allow re-importing the same file
    if (!file || !user) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const imported = importSwarm(parsed);
      const { data: created, error } = await supabase
        .from("swarms")
        .insert({
          user_id: user.id,
          name: imported.name,
          nodes: imported.nodes as never,
          edges: imported.edges as never,
        })
        .select()
        .single();
      if (error || !created) throw new Error(error?.message || "Failed to save imported swarm");
      setSwarmList((prev) => [...prev, { id: created.id, name: created.name }]);
      applySwarmRow(created);
      toast.success(`Imported "${imported.name}"`, {
        description: `${imported.nodes.length} nodes · ${imported.edges.length} edges`,
      });
      // Function nodes carry code that runs when you press Run. It executes in
      // an isolated Worker with no network, storage or DOM access, so it can't
      // reach your session — but it is still someone else's code operating on
      // your flow data, so say so rather than letting it run unannounced.
      const withCode = imported.nodes.filter(
        (n) => (n.data as { kind?: string; functionCode?: string })?.kind === "function",
      ).length;
      if (withCode > 0) {
        toast.warning(
          `This swarm contains ${withCode} custom-code node${withCode === 1 ? "" : "s"}`,
          {
            description:
              "Review the code in each Function node before running. It runs sandboxed (no network or storage access) but still processes your flow data.",
            duration: 10000,
          },
        );
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to import swarm");
    }
  };

  if (loadError) {
    return (
      <div className="flex h-canvas items-center justify-center p-6">
        <div className="max-w-md rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <p className="font-medium text-destructive">Could not load your swarms</p>
          <p className="mt-1 text-muted-foreground">
            {loadError}. Nothing was opened or created, and your swarms are as you left them.
          </p>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                setLoadError(null);
                setLoading(true);
                setLoadAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
            <Button size="sm" variant="outline" onClick={onBackToGallery}>
              Back to gallery
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex h-canvas items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <>
      <Dialog
        open={!!edgeLabelTarget}
        onOpenChange={(o) => {
          if (!o) setEdgeLabelTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit edge label</DialogTitle>
            <DialogDescription>
              Used as the route name by Router / Condition nodes. Leave empty to clear.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="edge-label-input">Label</Label>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {edgeLabelLength(edgeLabelTarget?.value ?? "")}/{EDGE_LABEL_MAX_LENGTH}
              </span>
            </div>
            <Input
              id="edge-label-input"
              autoFocus
              maxLength={EDGE_LABEL_MAX_LENGTH}
              aria-invalid={edgeLabelProblem(edgeLabelTarget?.value ?? "") ? true : undefined}
              value={edgeLabelTarget?.value ?? ""}
              onChange={(e) =>
                setEdgeLabelTarget((prev) => (prev ? { ...prev, value: e.target.value } : prev))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitEdgeLabel();
                }
              }}
              placeholder="e.g. billing, yes, route-1"
            />
            {edgeLabelProblem(edgeLabelTarget?.value ?? "") && (
              <p className="text-[11px] text-destructive">
                {edgeLabelProblem(edgeLabelTarget?.value ?? "")} Shorten it to save.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdgeLabelTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={commitEdgeLabel}
              disabled={!!edgeLabelProblem(edgeLabelTarget?.value ?? "")}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* A named container, so the inspector can float over the canvas when
          the PAGE is narrow, whatever the window is (R600). */}
      <div ref={pageRowRef} className="@container/swarm relative flex h-canvas w-full">
        {/* Palette */}
        <aside
          className={`w-64 shrink-0 border-r border-border bg-card/40 flex-col overflow-y-auto ${
            paletteOpen ? "flex" : "hidden"
          }`}
          data-testid="node-palette"
        >
          <div className="p-3 border-b border-border">
            <h3 className="text-sm font-semibold">Node palette</h3>
            <p className="text-[11px] text-muted-foreground">Drag onto canvas or click to add</p>
          </div>
          <div className="p-2 space-y-2">
            {PALETTE_GROUPS.map((group) => (
              <div key={group.label} className="space-y-1">
                <p className="px-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {group.label}
                </p>
                {group.kinds.map((kind) => {
                  const p = PALETTE.find((item) => item.kind === kind);
                  if (!p) return null;
                  const accent = PALETTE_ACCENTS[p.kind];
                  return (
                    <Card
                      key={p.kind}
                      draggable
                      onDragStart={(e) => onDragStart(e, p)}
                      // The panel says "drag onto canvas or click to add", and
                      // click-to-add is the only half a keyboard can reach —
                      // so it has to actually be reachable. Without this the
                      // palette is 17 controls that never enter the
                      // accessibility tree, on the page where a swarm is built.
                      {...clickable(() => addNode(p), `Add ${p.label} node`)}
                      className="p-2 cursor-grab active:cursor-grabbing hover:border-primary/50 hover:bg-muted/50 transition-all border-border/50"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${accent.chip}`}
                        >
                          <accent.Icon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium truncate">{p.label}</p>
                          <p className="text-[10px] text-muted-foreground truncate">
                            {p.description}
                          </p>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Saved custom components — author once, reuse in any swarm. */}
          <div className="p-2 space-y-1 border-t border-border">
            <div className="flex items-center justify-between px-1 pt-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                My components
              </p>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-[10px]"
                onClick={() => setComponentLibOpen(true)}
              >
                <Puzzle className="h-3 w-3 mr-1" /> Manage
              </Button>
            </div>
            {componentsError ? (
              <p className="px-1 pb-1 text-[10px] text-destructive">
                Your components could not be read, so this list says nothing about them:{" "}
                {componentsError}
                {/* The palette reads them once, so it needs its own way back. */}
                <button
                  className="block underline hover:text-foreground"
                  onClick={() => void loadComponents()}
                >
                  Try again
                </button>
              </p>
            ) : myComponents.length === 0 ? (
              <p className="px-1 pb-1 text-[10px] text-muted-foreground">
                None yet —{" "}
                <button
                  className="underline hover:text-foreground"
                  onClick={() => setComponentLibOpen(true)}
                >
                  author a reusable node
                </button>
                .
              </p>
            ) : (
              myComponents.map((c) => {
                const item = componentPaletteItem(c);
                return (
                  <Card
                    key={c.id}
                    draggable
                    onDragStart={(e) => onDragStart(e, item)}
                    {...clickable(() => addNode(item), `Add ${c.name} component node`)}
                    className="p-2 cursor-grab active:cursor-grabbing hover:border-primary/50 hover:bg-muted/50 transition-all border-border/50"
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-violet-500/10 text-violet-500">
                        <Puzzle className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium truncate">{c.name}</p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          {c.description || `v${c.version} · custom component`}
                        </p>
                      </div>
                    </div>
                  </Card>
                );
              })
            )}
          </div>

          <div className="p-3 border-t border-border">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-1">
              <Sparkles className="h-3 w-3" /> Tip
            </p>
            <p className="text-[10px] text-muted-foreground mt-1">
              Drag nodes onto the canvas to build your swarm. Hit <strong>Save</strong> to keep your
              changes, or go back to the <strong>Gallery</strong> to switch swarms or load a
              template.
            </p>
          </div>

          <div className="mt-auto p-3 border-t border-border space-y-1 text-[11px] text-muted-foreground">
            <div className="flex justify-between">
              <span>Nodes:</span>
              <span className="font-mono">{nodes.length}</span>
            </div>
            <div className="flex justify-between">
              <span>Edges:</span>
              <span className="font-mono">{edges.length}</span>
            </div>
          </div>
        </aside>

        {/* Canvas + bottom run dock */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div
            ref={canvasAreaRef}
            className="relative flex-1 min-h-0"
            onDrop={onDrop}
            onDragOver={onDragOver}
          >
            <div className="absolute top-3 left-3 right-3 z-[25] flex items-center gap-2 flex-wrap pr-2">
              <Button
                onClick={() => setPaletteOpen((v) => !v)}
                variant="outline"
                size="sm"
                className="h-8 w-8 p-0 bg-card/80 backdrop-blur"
                aria-label={paletteOpen ? "Hide the node palette" : "Show the node palette"}
                title={paletteOpen ? "Hide the node palette" : "Show the node palette"}
                aria-pressed={paletteOpen}
              >
                {paletteOpen ? (
                  <PanelLeftClose className="h-3.5 w-3.5" />
                ) : (
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                )}
              </Button>
              <Button
                onClick={onBackToGallery}
                variant="outline"
                size="sm"
                className="h-8 bg-card/80 backdrop-blur"
                title="Back to swarm gallery"
              >
                <ArrowLeft className="h-3.5 w-3.5 mr-1.5" /> Gallery
              </Button>
              <Input
                aria-label="Swarm name"
                value={swarmName}
                onChange={(e) => setSwarmName(e.target.value)}
                maxLength={NAME_MAX_LENGTH}
                className="h-8 w-64 min-w-0 max-w-full text-sm font-semibold bg-card/80 backdrop-blur"
                placeholder="Swarm name"
              />
              {swarmId && (
                <StarButton
                  kind="swarm"
                  id={swarmId}
                  name={swarmName}
                  className="h-8 w-8 bg-card/80 backdrop-blur"
                />
              )}
              {/* Beside the name, where nothing covers it. FOUND BY THE TEST TEAM
                  (2026-12-22): a label at the right read "Template — Save to
                  copy" and was no button, and the Save button beyond it lay
                  under the tour and the step's settings. */}
              {!swarmId && (
                <Button
                  onClick={() => void handleSave()}
                  size="sm"
                  className="h-8"
                  disabled={saving}
                  data-testid="save-my-copy"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  Save my copy
                </Button>
              )}
              <Badge variant="outline" className="text-[10px] hidden xl:inline-flex">
                {nodes.length} nodes
              </Badge>
              <div className="ml-auto flex items-center gap-2">
                {/* ── More options dropdown ── */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 w-8 p-0 bg-card/80 backdrop-blur"
                      title="More options"
                    >
                      <MoreVertical className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    {tourSteps.length > 0 && !tourOpen && (
                      <DropdownMenuItem onClick={() => setTourOpen(true)}>
                        <GraduationCap className="h-4 w-4 mr-2" /> Tour
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem onClick={onToggleFullscreen}>
                      {isFullscreen ? (
                        <Minimize2 className="h-4 w-4 mr-2" />
                      ) : (
                        <Maximize2 className="h-4 w-4 mr-2" />
                      )}
                      {isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={handleImportClick}>
                      <Upload className="h-4 w-4 mr-2" /> Import
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleExport}>
                      <Download className="h-4 w-4 mr-2" /> Export JSON
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleExportLangGraph("python")}>
                      <Code2 className="h-4 w-4 mr-2" /> Export LangGraph Python
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleExportLangGraph("typescript")}>
                      <Code2 className="h-4 w-4 mr-2" /> Export LangGraph TypeScript
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleExportCrewAI}>
                      <Code2 className="h-4 w-4 mr-2" /> Export CrewAI (Python)
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={handleExportOpenAIAgents}>
                      <Code2 className="h-4 w-4 mr-2" /> Export OpenAI Agents SDK (Python)
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleExportStrands("python")}>
                      <Code2 className="h-4 w-4 mr-2" /> Export Strands SDK (Python)
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleExportStrands("typescript")}>
                      <Code2 className="h-4 w-4 mr-2" /> Export Strands SDK (TypeScript)
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={handleImportFile}
                />

                {/* ── Delete (only for saved swarms) ── */}
                {swarmId ? (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive bg-card/80 backdrop-blur"
                        title="Delete swarm"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Move “{swarmName}” to the trash?</AlertDialogTitle>
                        <AlertDialogDescription>{RESTORE_HINT}</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={performDeleteSwarm}
                          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        >
                          Move to trash
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                ) : null}

                {/* ── Tidy layout ── */}
                <Button
                  onClick={handleTidyLayout}
                  variant="outline"
                  size="sm"
                  className="h-8 w-8 p-0 bg-card/80 backdrop-blur"
                  title="Auto-arrange nodes"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </Button>

                {unsaved && (
                  <span
                    className="text-xs text-amber-600 dark:text-amber-400"
                    title="Save to keep them."
                    data-testid="swarm-unsaved"
                  >
                    Unsaved changes
                  </span>
                )}
                {stale && (
                  <span
                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs"
                    title="This swarm was changed in another tab or session, so Save did not write over it."
                    data-testid="swarm-stale"
                  >
                    Changed elsewhere, not saved
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-xs"
                      disabled={saving}
                      onClick={async () => {
                        if (!swarmId) return;
                        const { data, error } = await supabase
                          .from("swarms")
                          .select("*")
                          .eq("id", swarmId)
                          .maybeSingle();
                        if (error || !data) {
                          toast.error("Could not reload the swarm", {
                            description: error?.message ?? "It is no longer there.",
                          });
                          return;
                        }
                        applySwarmRow(data);
                      }}
                    >
                      Reload
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-xs"
                      disabled={saving}
                      onClick={() => void handleSave(true)}
                    >
                      Overwrite with mine
                    </Button>
                  </span>
                )}
                {/* ── Save (a template's is beside its name) ── */}
                {swarmId && (
                  <Button
                    onClick={() => void handleSave()}
                    variant="outline"
                    size="sm"
                    className="h-8"
                    disabled={saving}
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5 mr-1.5" />
                    )}
                    Save
                  </Button>
                )}

                {/* ── History (saved swarms only) ── */}
                {swarmId && (
                  <Button
                    onClick={() => setHistoryOpen(true)}
                    variant="outline"
                    size="sm"
                    className="h-8 w-8 p-0 bg-card/80 backdrop-blur"
                    title="Version history"
                  >
                    <History className="h-3.5 w-3.5" />
                  </Button>
                )}

                {/* ── Chat + Deploy (saved swarms only) ── */}
                {swarmId && (
                  <Button
                    onClick={() => setChatOpen(true)}
                    variant="outline"
                    size="sm"
                    className="h-8"
                    title="Chat with this swarm (multi-turn)"
                  >
                    <MessagesSquare className="h-3.5 w-3.5 mr-1.5" /> Chat
                  </Button>
                )}
                {swarmId && (
                  <Button
                    onClick={() => setDeployOpen(true)}
                    variant="outline"
                    size="sm"
                    className="h-8"
                    title="Deploy via API key or schedule"
                  >
                    <Rocket className="h-3.5 w-3.5 mr-1.5" /> Deploy
                    {publishedError && (
                      <span
                        className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground"
                        title={`What is live could not be read, so whether the canvas is ahead of it is unknown: ${publishedError}`}
                      >
                        Live not checked
                      </span>
                    )}
                    {draftAhead && (
                      // Drift is only actionable if you can see it without
                      // opening the dialog you have no reason to open.
                      <span
                        className="ml-1.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400"
                        title="The canvas has changes that deployed runs are not using yet"
                      >
                        Draft ahead
                      </span>
                    )}
                  </Button>
                )}

                {/* ── Run ── */}
                <Button onClick={handleRunOrFocus} className="h-8 shadow-lg" size="sm">
                  <Play className="h-3.5 w-3.5 mr-1.5" /> Run
                </Button>
              </div>
            </div>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={(_: React.MouseEvent, n: Node) => setSelectedNodeId(n.id)}
              onEdgeClick={onEdgeClick}
              onPaneClick={() => setSelectedNodeId(null)}
              nodeTypes={nodeTypes}
              fitView
              // Far enough out for Fit View to show a whole template in a
              // narrow canvas; the default 0.5 stopped first (R600).
              minZoom={CANVAS_MIN_ZOOM}
              // XYFlow's colorMode is light|dark only, and Native's canvas sits on
              // the light content surface — so anything but dark maps to light.
              fitViewOptions={{ padding: 0.2, minZoom: CANVAS_MIN_ZOOM }}
              colorMode={theme === "dark" ? "dark" : "light"}
              proOptions={{ hideAttribution: true }}
            >
              <Background
                gap={20}
                size={1}
                color={theme === "dark" ? "oklch(0.4 0.02 260)" : "oklch(0.85 0.01 260)"}
              />
              <Controls className="!bg-card !border-border" />
              <MiniMap
                pannable
                zoomable
                // Under 48rem of page the map covered a third of the graph
                // it maps (found on 8080 at 800px, R600); Fit view does its job.
                className="!bg-card !border-border @max-3xl/swarm:!hidden"
                maskColor={theme === "dark" ? "oklch(0 0 0 / 0.6)" : "oklch(0.95 0.01 260 / 0.6)"}
                nodeColor={() => "oklch(0.62 0.22 265)"}
                nodeStrokeColor={() => "oklch(0.7 0.18 265)"}
                nodeStrokeWidth={3}
                nodeBorderRadius={6}
              />
            </ReactFlow>
            {/* Blank-canvas onboarding: pointer-events-none so the canvas
                still pans/drops underneath — the hint is scenery, not a wall. */}
            {nodes.length === 0 && (
              <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
                <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-dashed border-border/70 bg-background/80 px-8 py-8 text-center backdrop-blur-sm">
                  <div className="grid h-12 w-12 place-items-center rounded-xl bg-primary/10 text-primary">
                    <Network className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-medium text-foreground">Start wiring your swarm</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {paletteOpen
                      ? "Drag a node in from the palette on the left"
                      : "Show the node palette with the button at the top left, then drag a node in"}{" "}
                    — begin with an <span className="font-medium text-foreground">Input</span>, add
                    an <span className="font-medium text-foreground">Agent</span>, connect them, and
                    press Run. Or open the Gallery for a ready-made template.
                  </p>
                </div>
              </div>
            )}
            {tourOpen && tourSteps.length > 0 && (
              <SwarmTour
                steps={tourSteps}
                templateTitle={tourTitle}
                caseStudies={tourCaseStudies}
                onFocusNode={handleFocusNode}
                onClose={() => setTourOpen(false)}
                activeNodeIds={runningNodeIds}
                isRunning={running}
              />
            )}
          </div>

          {/* Bottom horizontal run dock — always available */}
          <div ref={runPanelRef}>
            <RunPanel
              layout="bottom"
              input={runInput}
              setInput={setRunInput}
              isRunning={running}
              events={events}
              finalOutput={finalOutput}
              onRun={handleRun}
              onStop={handleStop}
              exampleInput={SWARM_TEMPLATES.find((t) => t.title === swarmName)?.exampleInput}
              traceRunId={traceRunId}
              traceEnabled={traceEnabled}
              onTraceEnabledChange={setTraceEnabled}
              state={activeRun?.state}
              inputFields={inputFields}
              fieldValues={fieldValues}
              onFieldChange={(name, val) => setFieldValues((v) => ({ ...v, [name]: val }))}
              stepNames={stepNames}
              runningNodeIds={activeRun?.runningNodeIds}
              nodeStartedAt={activeRun?.nodeStartedAt}
            />
          </div>
        </div>

        {/* Right side: inspector when a node is selected. On a page narrower
            than 64rem it floats over the canvas instead of taking its width,
            which had left the graph about 220px (R600). */}
        {selectedNode && (
          <div
            className="flex h-full shrink-0 @max-5xl/swarm:absolute @max-5xl/swarm:inset-y-0 @max-5xl/swarm:right-0 @max-5xl/swarm:z-30 @max-5xl/swarm:bg-background @max-5xl/swarm:shadow-2xl"
            data-testid="node-inspector-dock"
          >
            <NodeInspector
              // One inspector per node: its mount effect prunes MCP servers that
              // no longer exist from THIS node's selection (R323).
              key={selectedNode.id}
              node={selectedNode}
              variables={selectedNodeVars}
              knowledgeBases={knowledgeBases}
              agentLibrary={agentLibrary}
              onChange={updateSelectedNode}
              onRenameOutputVar={renameOutputVar}
              onDelete={deleteSelected}
              onDuplicate={duplicateSelected}
              onClose={() => setSelectedNodeId(null)}
            />
          </div>
        )}
      </div>

      {/* Deploy + Chat surfaces for saved swarms */}
      <ComponentLibraryDialog
        open={componentLibOpen}
        onOpenChange={setComponentLibOpen}
        onChanged={loadComponents}
      />
      <SwarmDeployDialog
        swarmId={swarmId}
        swarmName={swarmName}
        open={deployOpen}
        onOpenChange={setDeployOpen}
        nodes={nodes}
        edges={edges}
        onPublishedChange={refreshPublished}
      />
      <SwarmChatDialog
        swarmId={swarmId}
        swarmName={swarmName}
        nodes={nodes}
        edges={edges}
        open={chatOpen}
        onOpenChange={setChatOpen}
      />
      <SwarmVersionsDialog
        swarmId={swarmId}
        swarmName={swarmName}
        nodes={nodes}
        edges={edges}
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        onRestore={handleRestoreVersion}
      />
    </>
  );
}

function SwarmsPage() {
  const { template, swarm, view, new: newParam } = Route.useSearch();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { defaultSwarmView } = useLayoutPrefs();
  const [isFullscreen, setIsFullscreen] = useState(false);

  const showCanvas = view === "canvas" || !!template || !!swarm;
  const showGallery = view === "gallery" && !template && !swarm;
  // The swarm asked for by id, not whichever one the canvas falls back to.
  useRecordOpened("swarm", showCanvas ? (swarm ?? null) : null);
  // A new swarm was asked for. A swarm or a template named beside it already
  // says what to show, and wins here as it does over everything else.
  const startNew = newParam === 1 && !swarm && !template;

  // A link here can ask for a new swarm (the "New" menu). It is made the way
  // the gallery's "New Swarm" button makes one — an empty swarm of its own —
  // and then opened by its id, which takes `new` out of the address and means
  // a reload comes back to the same swarm. The canvas is not shown until it
  // exists: with no id it opens the first swarm in the list, or makes "My
  // First Swarm", and neither is the blank one that was asked for.
  const userId = user?.id;
  // Once per request: the page re-renders while the swarm is being made, and
  // a second insert would be a second swarm.
  const startingNew = useRef(false);
  const onPage = useRef(true);
  useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
    };
  }, []);
  useEffect(() => {
    if (!startNew) {
      startingNew.current = false;
      return;
    }
    if (!userId || startingNew.current) return;
    startingNew.current = true;
    void (async () => {
      const { count } = await supabase.from("swarms").select("id", { count: "exact", head: true });
      const { data: created, error } = await supabase
        .from("swarms")
        .insert({
          user_id: userId,
          name: typeof count === "number" ? `Swarm ${count + 1}` : "New swarm",
          nodes: [],
          edges: [],
        })
        .select()
        .single();
      if (error || !created) {
        toast.error("Could not create a swarm", {
          description: error?.message ?? "no row came back from the insert",
        });
        if (onPage.current) {
          void navigate({ to: "/swarms", search: { view }, replace: true });
        }
        return;
      }
      toast.success("New swarm created");
      // Left the page meanwhile: the swarm is in the gallery, and the reader
      // is not pulled back here to see it.
      if (!onPage.current) return;
      void navigate({
        to: "/swarms",
        search: { swarm: created.id, view: "canvas" },
        replace: true,
      });
    })();
  }, [startNew, view, userId, navigate]);

  // "Last opened" as a default only matters on a bare /swarms visit — any
  // explicit template/swarm/view in the URL already says what to show and
  // must win (e.g. a link shared from elsewhere in the app). The swarm it
  // returns to is the one the canvas last had open (SwarmsCanvas bookmarks it).
  useEffect(() => {
    // A request for a new swarm says what to show as well: without this a
    // bare `?new=1` went back to the last swarm opened instead.
    const lastId = lastOpenedRedirect({
      showCanvas,
      startNew,
      gallery: showGallery,
      defaultSwarmView,
      lastId: readLastSwarm(),
    });
    if (lastId) {
      void navigate({ to: "/swarms", search: { swarm: lastId, view: "canvas" }, replace: true });
    }
  }, [showCanvas, startNew, showGallery, defaultSwarmView, navigate]);

  // The gallery by name. A bare /swarms here was sent straight back to the
  // canvas under "Last opened", so the gallery could not be reached at all.
  const goToGallery = () => {
    setIsFullscreen(false);
    navigate({
      to: "/swarms",
      search: { template: undefined, swarm: undefined, view: "gallery" },
    });
  };

  if (startNew) {
    // The same wait the canvas shows while it loads a swarm.
    return (
      <div className="flex h-canvas items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!showCanvas) {
    return <SwarmGallery />;
  }

  // One tree for both sizes. FOUND IN R270: fullscreen was a second tree, so
  // switching to it or back unmounted the canvas and opened the swarm afresh
  // from the database, and every unsaved edit went with it, without a word.
  return (
    <div className={isFullscreen ? "fixed inset-0 z-50 flex bg-background" : "flex"}>
      <div className="flex-1 min-w-0">
        <ReactFlowProvider>
          <SwarmsCanvas
            initialTemplate={template}
            initialSwarmId={swarm}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => setIsFullscreen((f) => !f)}
            onBackToGallery={goToGallery}
          />
        </ReactFlowProvider>
      </div>
    </div>
  );
}
