// Editor for one MCP server: write the Python, deploy it to a sandboxed
// kernel, watch what it exposes, test a tool, and decide who may call it.
//
// The right rail is ordered by what you actually do in sequence — Deploy,
// Tools, Test, then Access — rather than by how the data is stored.
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import CodeMirror from "@uiw/react-codemirror";
import { python } from "@codemirror/lang-python";
import { vscodeDark, vscodeLight } from "@uiw/codemirror-theme-vscode";
import { EditorView } from "@codemirror/view";
import { editorName } from "@/lib/editorName";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Flame,
  Globe,
  History,
  KeyRound,
  Loader2,
  Play,
  Plug,
  Rocket,
  ScrollText,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BiModelSelect } from "@/components/bi/BiModelSelect";
import { StarButton } from "@/components/StarButton";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/hooks/use-auth";
import { useRecordOpened } from "@/hooks/use-object-marks";
import { saveFailureText, useSaveBeforeLeave } from "@/hooks/use-save-before-leave";
import { fingerprintOf } from "@/lib/definitionFingerprint";
import { mcpSourceDefinition } from "@/lib/mcpSource";
import { hasExtraPackages } from "@/lib/mcp/requirements";
import { cn } from "@/lib/utils";
import { generateMcpServer } from "@/lib/mcpCodegen";
import { isUnrestrictedKey, toolScopeLabel } from "@/lib/mcpKeyScope";
import { SecretSelect } from "@/components/secrets/SecretSelect";
import { useSecretList } from "@/hooks/use-secret-list";
import { ENV_NAME_RE, SECRET_BINDING_RE } from "@/lib/secretBindings";
import { parseSecretRef, secretRef } from "@/lib/secretRefs";
import { usableSecrets } from "@/lib/secretChoices";
import {
  mcpAppApproveTools,
  mcpAppDeploy,
  mcpAppGet,
  mcpAppKeyCreate,
  mcpAppKeyRevoke,
  mcpAppKeysList,
  mcpAppLogs,
  mcpAppRegisterInternal,
  mcpAppRestoreVersion,
  mcpAppSave,
  mcpAppSetPublic,
  mcpAppStop,
  mcpAppTest,
  mcpAppUnregisterInternal,
  mcpAppVersions,
  type McpAppSummary,
  type McpKeyRow,
  type McpVersionRow,
} from "@/utils/mcpApps.functions";
import type { JsonValue } from "@/utils/mcpApps/sse";

/**
 * A server call this page makes, with a failure to answer said on screen
 * (R361). Its handlers awaited the calls bare, so a rejected one (a dropped
 * connection, a refused request) went unhandled: Deploy stayed disabled for
 * good, and Stop, Approve, Restore, Public, Register, Unregister and Revoke
 * did nothing, with nothing on screen. Save has caught its rejection since
 * R280. `null` means the call did not answer.
 */
async function reported<T>(call: () => Promise<T>, what: string): Promise<T | null> {
  try {
    return await call();
  } catch (e) {
    toast.error(`${what}: ${e instanceof Error ? e.message : String(e)}`, { duration: 8000 });
    return null;
  }
}

export const Route = createFileRoute("/_authenticated/mcp-builder_/$appId")({
  component: McpAppEditor,
  head: () => ({ meta: [{ title: "MCP server — AgentSwarms" }] }),
});

type App = McpAppSummary & { source_code: string };

const editorTheme = EditorView.theme({
  "&": { backgroundColor: "transparent", fontSize: "13px" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    border: "none",
    color: "hsl(var(--muted-foreground))",
  },
  ".cm-activeLineGutter": { backgroundColor: "transparent" },
  ".cm-activeLine": { backgroundColor: "transparent" },
});

// `name` says what is copied; never the value itself (one of them is a key).
function CopyRow({ value, name }: { value: string; name: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded bg-muted px-2 py-1.5 text-[11px]">
        {value}
      </code>
      <Button
        size="sm"
        variant="secondary"
        className="h-7 shrink-0 gap-1 text-xs"
        aria-label={copied ? `Copied the ${name}` : `Copy the ${name}`}
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      </Button>
    </div>
  );
}

function McpAppEditor() {
  const { appId } = Route.useParams();
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const { session } = useAuth();

  const getFn = useServerFn(mcpAppGet);
  const saveFn = useServerFn(mcpAppSave);
  const deployFn = useServerFn(mcpAppDeploy);
  const stopFn = useServerFn(mcpAppStop);
  const logsFn = useServerFn(mcpAppLogs);
  const testFn = useServerFn(mcpAppTest);
  const approveFn = useServerFn(mcpAppApproveTools);
  const keysListFn = useServerFn(mcpAppKeysList);
  const keyCreateFn = useServerFn(mcpAppKeyCreate);
  const keyRevokeFn = useServerFn(mcpAppKeyRevoke);
  const setPublicFn = useServerFn(mcpAppSetPublic);
  const registerFn = useServerFn(mcpAppRegisterInternal);
  const unregisterFn = useServerFn(mcpAppUnregisterInternal);
  const versionsFn = useServerFn(mcpAppVersions);
  const restoreFn = useServerFn(mcpAppRestoreVersion);

  const [app, setApp] = useState<App | null>(null);
  const [source, setSource] = useState("");
  const [requirements, setRequirements] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saved">("idle");
  const [deploying, setDeploying] = useState(false);
  const [logs, setLogs] = useState("");
  const [keys, setKeys] = useState<McpKeyRow[]>([]);
  const [versions, setVersions] = useState<McpVersionRow[]>([]);

  // The source as loaded or last saved, so the page can tell what a save still
  // owes (R280, sweep 8). It was compared with the source as LOADED, so typing
  // back to that text after a save was never saved, and a bare dirty flag that
  // any returning save cleared erased an edit typed while the save was out.
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const [saving, setSaving] = useState(0);
  const form = JSON.stringify({ source, requirements });
  const unsaved = app !== null && savedAs !== null && form !== savedAs;
  // Read by reload, which keeps the editor's text while anything is unsaved.
  const unsavedRef = useRef(false);
  unsavedRef.current = unsaved;
  // Set when a save was refused because the source was saved elsewhere since
  // this page read it (R290, sweep 9). Autosave stops; the header says so.
  const [stale, setStale] = useState(false);

  const reload = useCallback(
    async (adopt = false) => {
      const res = await reported(
        () => getFn({ data: { id: appId } }),
        "Could not load this server",
      );
      if (!res) return;
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setApp(res.app);
      // Only adopt server text when the user has nothing unsaved, otherwise a
      // background refresh would silently discard what they are typing.
      if (adopt || !unsavedRef.current) {
        const adopted = {
          source: res.app.source_code ?? "",
          requirements: res.app.requirements ?? "",
        };
        setSource(adopted.source);
        setRequirements(adopted.requirements);
        setSavedAs(JSON.stringify(adopted));
        setStale(false);
      }
    },
    [appId, getFn],
  );

  useEffect(() => {
    void reload();
  }, [reload]);
  // The loaded server's id, so an address for a server that is gone is not recorded.
  useRecordOpened("mcp_app", app?.id);

  // Saves what the editor holds now and records it as saved, once the reply
  // has no error. An edit typed while it is out stays unsaved.
  const saveNow = useCallback(
    async (overwrite = false): Promise<string | null> => {
      // Overwrite writes even when the editor matches what it opened: the
      // store holds someone else's version, and that is what is being replaced.
      if (!unsaved && !overwrite) return null;
      const sent = form;
      // The source this page read or last saved, which a save lands only on.
      const base = savedAs
        ? (JSON.parse(savedAs) as { source: string; requirements: string })
        : null;
      const expected =
        overwrite || !base
          ? undefined
          : await fingerprintOf(
              mcpSourceDefinition({ source_code: base.source, requirements: base.requirements }),
            );
      setSaving((n) => n + 1);
      // A save the server's input check refuses rejects rather than returning
      // { ok: false }; before R280 that left "Saving…" on screen for good.
      let res: Awaited<ReturnType<typeof saveFn>>;
      try {
        res = await saveFn({
          data: {
            id: appId,
            source_code: source,
            requirements,
            // Overwriting is said in so many words: a save with neither is
            // refused, as a page opened before R290 would send (R303).
            ...(overwrite
              ? { overwrite: true as const }
              : { expected_source_fingerprint: expected }),
          },
        });
      } catch (e) {
        return saveFailureText(e);
      } finally {
        setSaving((n) => n - 1);
      }
      if (!res.ok) {
        if (res.stale) setStale(true);
        return res.error;
      }
      setStale(false);
      setSavedAs(sent);
      setSaveState("saved");
      setTimeout(() => setSaveState("idle"), 1500);
      return null;
    },
    [unsaved, form, savedAs, appId, requirements, saveFn, source],
  );

  // Debounced autosave. The editor is the primary surface here, so an explicit
  // save button would be one more thing to forget before pressing Deploy.
  useEffect(() => {
    if (!unsaved || stale) return;
    const t = setTimeout(() => {
      void saveNow().then((error) => {
        if (error) toast.error(error);
      });
    }, 1200);
    return () => clearTimeout(t);
  }, [unsaved, stale, saveNow]);

  // FOUND IN R280: the timer above is cleared when the page unmounts, so a link
  // taken inside the 1.2 s, or after a failed save, dropped the edit.
  useSaveBeforeLeave({ unsaved, saveNow, name: app?.name ?? "" });

  const patch = async (fields: Record<string, unknown>) => {
    const res = await reported(
      () => saveFn({ data: { id: appId, ...fields } as never }),
      "Could not save the change",
    );
    if (!res) return;
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    void reload();
  };

  const deploy = async () => {
    // Deploy runs the saved source, so a source that cannot be saved is not
    // deployed: the old one would go live under the new one on screen.
    const unsavedError = await saveNow();
    if (unsavedError) {
      toast.error(`Not deployed: the source could not be saved (${unsavedError}).`);
      return;
    }
    setDeploying(true);
    let res: Awaited<ReturnType<typeof deployFn>> | null;
    try {
      res = await reported(() => deployFn({ data: { id: appId } }), "Deploy did not answer");
    } finally {
      setDeploying(false);
    }
    if (!res) {
      // The deploy may still have started: read the server's state.
      void reload();
      return;
    }
    if (!res.ok) {
      toast.error(res.error, { duration: 8000 });
      void loadLogs();
      void reload();
      return;
    }
    toast.success(
      res.toolsChanged
        ? `Deployed — ${res.tools.length} tools. The tool list changed; approve it below.`
        : `Deployed — ${res.tools.length} ${res.tools.length === 1 ? "tool" : "tools"}.`,
    );
    void reload();
  };

  const loadLogs = async () => {
    const res = await reported(() => logsFn({ data: { id: appId } }), "Could not load the logs");
    if (!res) return;
    if (res.ok) setLogs(res.logs || "(no output yet)");
    else toast.error(res.error);
  };

  const loadKeys = useCallback(async () => {
    const res = await reported(
      () => keysListFn({ data: { id: appId } }),
      "Could not load the keys",
    );
    if (!res) return;
    if (res.ok) setKeys(res.keys);
    else toast.error(res.error);
  }, [appId, keysListFn]);

  const loadVersions = async () => {
    const res = await reported(
      () => versionsFn({ data: { id: appId } }),
      "Could not load the versions",
    );
    if (!res) return;
    if (res.ok) setVersions(res.versions);
    else toast.error(res.error);
  };

  const publicUrl = useMemo(
    () => (app ? `${window.location.origin}/api/mcp/s/${app.slug}` : ""),
    [app],
  );

  const toolsNeedApproval =
    !!app?.tools_changed_at &&
    (!app.tools_approved_at ||
      new Date(app.tools_changed_at).getTime() > new Date(app.tools_approved_at).getTime());

  if (!app) {
    return (
      <div className="p-6 sm:p-8">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="mt-4 h-[60vh] w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-6 py-3">
        <Button asChild size="icon" variant="ghost" className="h-8 w-8">
          <Link to="/mcp-builder" aria-label="Back to MCP Builder">
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <div className="min-w-0">
          <Input
            aria-label="Server name"
            value={app.name}
            onChange={(e) => setApp({ ...app, name: e.target.value })}
            onBlur={(e) => void patch({ name: e.target.value.trim() || app.name })}
            className="h-8 w-64 border-transparent bg-transparent px-1 text-base font-semibold shadow-none focus-visible:border-input"
          />
          <div className="px-1 font-mono text-[11px] text-muted-foreground">/{app.slug}</div>
        </div>
        <StarButton kind="mcp_app" id={app.id} name={app.name} />
        <StatusPill status={app.status} />
        <div className="ml-auto flex items-center gap-2">
          {stale && (
            <span
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs"
              title="This MCP server's source was changed in another tab or session, so it is no longer saved over it."
              data-testid="mcp-stale"
            >
              Changed elsewhere, not saved
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-xs"
                onClick={() => void reload(true)}
              >
                Reload
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-xs"
                onClick={() =>
                  void saveNow(true).then((error) => {
                    if (error) toast.error(error);
                  })
                }
              >
                Overwrite with mine
              </Button>
            </span>
          )}
          <span className="text-xs text-muted-foreground">
            {saving > 0 ? (
              "Saving…"
            ) : unsaved ? (
              <span data-testid="mcp-unsaved">Unsaved changes</span>
            ) : saveState === "saved" ? (
              "Saved"
            ) : (
              ""
            )}
          </span>
          {app.status === "ready" && (
            <Button
              size="sm"
              variant="ghost"
              className="gap-1.5"
              onClick={async () => {
                const res = await reported(
                  () => stopFn({ data: { id: appId } }),
                  "Stop did not answer",
                );
                if (!res) return;
                if (!res.ok) {
                  toast.error(res.error);
                  return;
                }
                toast.success("Stopped");
                void reload();
              }}
            >
              <Square className="h-3.5 w-3.5" />
              Stop
            </Button>
          )}
          <Button size="sm" className="gap-1.5" onClick={() => void deploy()} disabled={deploying}>
            {deploying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Rocket className="h-3.5 w-3.5" />
            )}
            Deploy
          </Button>
        </div>
      </header>

      {toolsNeedApproval && (
        <div className="flex items-start gap-2 border-b border-amber-500/30 bg-amber-500/10 px-6 py-2.5 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div className="flex-1">
            <span className="font-medium text-foreground">The tool list changed.</span>{" "}
            <span className="text-muted-foreground">
              Tool names, descriptions and schemas are instructions the calling model reads, so
              calls are blocked until you review them on the Tools tab.
            </span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            className="h-7"
            onClick={async () => {
              // Send the fingerprint THIS view rendered. If a deploy landed
              // while the diff was open, the server refuses rather than
              // approving a tool list nobody read.
              const res = await reported(
                () =>
                  approveFn({
                    data: { id: appId, tools_hash: app?.tools_hash ?? undefined },
                  }),
                "Approve did not answer",
              );
              if (!res) return;
              if (res.ok) {
                toast.success("Tools approved");
                void reload();
              } else toast.error(res.error);
            }}
          >
            Approve
          </Button>
        </div>
      )}

      <div className="grid flex-1 gap-0 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 border-r border-border">
          <div className="border-b border-border bg-muted/30 px-4 py-1.5 text-[11px] text-muted-foreground">
            server.py
          </div>
          <CodeMirror
            value={source}
            onChange={setSource}
            extensions={[python(), editorTheme, EditorView.lineWrapping, editorName("Server code")]}
            theme={isDark ? vscodeDark : vscodeLight}
            basicSetup={{ lineNumbers: true, foldGutter: true }}
            height="calc(100vh - 190px)"
          />
        </div>

        <aside className="min-w-0 p-4">
          <Tabs defaultValue="deploy">
            <TabsList className="grid w-full grid-cols-4">
              <TabsTrigger value="deploy" className="text-xs">
                Deploy
              </TabsTrigger>
              <TabsTrigger value="tools" className="text-xs">
                Tools
              </TabsTrigger>
              <TabsTrigger value="access" className="text-xs" onClick={() => void loadKeys()}>
                Access
              </TabsTrigger>
              <TabsTrigger value="ai" className="text-xs">
                AI
              </TabsTrigger>
            </TabsList>

            <TabsContent value="deploy" className="mt-4 space-y-4">
              <DeployTab
                app={app}
                requirements={requirements}
                setRequirements={setRequirements}
                onPatch={patch}
                logs={logs}
                onLoadLogs={loadLogs}
                versions={versions}
                onLoadVersions={loadVersions}
                onRestore={async (versionId) => {
                  const res = await reported(
                    () => restoreFn({ data: { id: appId, version_id: versionId } }),
                    "Restore did not answer",
                  );
                  if (!res) return;
                  if (!res.ok) {
                    toast.error(res.error);
                    return;
                  }
                  // The restored source replaces whatever the editor holds.
                  await reload(true);
                  toast.success("Source restored — deploy to make it live.");
                }}
              />
            </TabsContent>

            <TabsContent value="tools" className="mt-4">
              <ToolsTab
                app={app}
                onTest={(tool, args) => testFn({ data: { id: appId, tool, args } })}
              />
            </TabsContent>

            <TabsContent value="access" className="mt-4 space-y-5">
              <AccessTab
                app={app}
                keys={keys}
                publicUrl={publicUrl}
                onReloadKeys={loadKeys}
                onSetPublic={async (isPublic) => {
                  const res = await reported(
                    () => setPublicFn({ data: { id: appId, is_public: isPublic } }),
                    "Could not change who can call it",
                  );
                  if (!res) return;
                  if (!res.ok) {
                    toast.error(res.error);
                    return;
                  }
                  void reload();
                }}
                onRegister={async () => {
                  const res = await reported(
                    () => registerFn({ data: { id: appId } }),
                    "Register did not answer",
                  );
                  if (!res) return;
                  if (!res.ok) {
                    toast.error(res.error);
                    return;
                  }
                  toast.success("Registered — your agents can call it now.");
                  void reload();
                }}
                onUnregister={async () => {
                  const res = await reported(
                    () => unregisterFn({ data: { id: appId } }),
                    "Unregister did not answer",
                  );
                  if (!res) return;
                  if (!res.ok) {
                    toast.error(res.error);
                    return;
                  }
                  toast.success("Unregistered");
                  void reload();
                }}
                onCreateKey={(input) => keyCreateFn({ data: { id: appId, ...input } })}
                onRevokeKey={async (keyId) => {
                  const res = await reported(
                    () => keyRevokeFn({ data: { id: appId, key_id: keyId } }),
                    "Revoke did not answer",
                  );
                  if (res && !res.ok) toast.error(`The key was not revoked: ${res.error}`);
                  void loadKeys();
                }}
                onPatch={patch}
              />
            </TabsContent>

            <TabsContent value="ai" className="mt-4">
              <AiTab
                source={source}
                onApply={(code, reqs) => {
                  setSource(code);
                  if (reqs) setRequirements(reqs);
                }}
              />
            </TabsContent>
          </Tabs>
          <div className="mt-6 text-[11px] text-muted-foreground">
            Not sure where to start?{" "}
            <Link to="/docs/mcp" className="text-primary hover:underline">
              Read the MCP Builder guide
            </Link>
            .
          </div>
        </aside>
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    ready: { label: "Running", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
    deploying: { label: "Deploying", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
    error: { label: "Error", cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400" },
    stopped: { label: "Stopped", cls: "bg-muted text-muted-foreground" },
    draft: { label: "Not deployed", cls: "bg-muted text-muted-foreground" },
  };
  const s = map[status] ?? map.draft;
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", s.cls)}>{s.label}</span>
  );
}

// ── Deploy tab ──────────────────────────────────────────────────────────────

function DeployTab({
  app,
  requirements,
  setRequirements,
  onPatch,
  logs,
  onLoadLogs,
  versions,
  onLoadVersions,
  onRestore,
}: {
  app: App;
  requirements: string;
  setRequirements: (v: string) => void;
  onPatch: (fields: Record<string, unknown>) => Promise<void>;
  logs: string;
  onLoadLogs: () => void;
  versions: McpVersionRow[];
  onLoadVersions: () => void;
  onRestore: (versionId: string) => Promise<void>;
}) {
  const [envName, setEnvName] = useState("");
  const [secretName, setSecretName] = useState("");
  // The server binds only the owner's own secrets (VA-2026-10-25-28), so a
  // binding naming any other is skipped at start; the list says so.
  const owned = useSecretList();
  const ownedNames = new Set(
    usableSecrets(owned.secrets, owned.me, { ownedOnly: true }).map((s) => s.name),
  );

  const bindings = app.secret_refs ?? [];

  // R665: the box was bound to the stored value and saved on every keystroke,
  // so typing 30 over 15 saved 3 and then 30, and it could not be emptied to
  // type a new number. It now holds what is typed and saves once, on leaving
  // the box or Enter; an out-of-range number goes back to the saved one.
  const [ttlDraft, setTtlDraft] = useState<string | null>(null);
  const commitTtl = () => {
    if (ttlDraft === null) return;
    const n = Number(ttlDraft);
    setTtlDraft(null);
    if (!Number.isInteger(n) || n < 1 || n > 1440) {
      if (ttlDraft.trim() !== "")
        toast.error("Idle timeout is a whole number of minutes, 1 to 1,440.");
      return;
    }
    if (n !== app.idle_ttl_minutes) void onPatch({ idle_ttl_minutes: n });
  };

  return (
    <div className="space-y-5">
      {app.status === "error" && app.deploy_error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
          {app.deploy_error}
        </div>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Flame className="h-3.5 w-3.5" /> Keep warm
          </Label>
          <Switch
            aria-label="Keep warm"
            checked={app.keep_warm}
            onCheckedChange={(v) => void onPatch({ keep_warm: v })}
          />
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Off by default: the server starts on the first call, which waits around half a minute for
          it
          {/* R667: the packages install on every start. On 8080 a server with two
              of them did not start within the endpoint's 90 s. */}
          {hasExtraPackages(requirements)
            ? " (longer, as the extra packages below install on every start)"
            : ""}
          , and stops again after {app.idle_ttl_minutes} minutes idle. Turn this on for
          latency-sensitive servers — it holds a container permanently.
        </p>
        <div className="flex items-center gap-2">
          <Label htmlFor="ttl" className="text-xs text-muted-foreground">
            Idle timeout
          </Label>
          <Input
            id="ttl"
            type="number"
            min={1}
            max={1440}
            step={1}
            value={ttlDraft ?? String(app.idle_ttl_minutes)}
            disabled={app.keep_warm}
            onChange={(e) => setTtlDraft(e.target.value)}
            onBlur={commitTtl}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitTtl();
              if (e.key === "Escape") setTtlDraft(null);
            }}
            className="h-7 w-20 text-xs"
          />
          <span className="text-xs text-muted-foreground">minutes</span>
        </div>
      </section>

      <section className="space-y-1.5">
        <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Extra packages
        </Label>
        <Textarea
          aria-label="Extra packages"
          value={requirements}
          onChange={(e) => setRequirements(e.target.value)}
          placeholder={"stripe\nboto3==1.34.0"}
          className="min-h-[70px] font-mono text-xs"
        />
        <p className="text-[11px] text-muted-foreground">
          One per line, installed at start. httpx, pydantic, pandas, numpy, langchain, llama_index
          and <code>agentswarms</code> are already available.
        </p>
      </section>

      <section className="space-y-2">
        <Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <KeyRound className="h-3.5 w-3.5" /> Secrets
        </Label>
        {bindings.length > 0 && (
          <div className="space-y-1">
            {bindings.map((b) => {
              const m = SECRET_BINDING_RE.exec(b.trim());
              const name = m ? parseSecretRef(m[2]) : null;
              const why = !name
                ? "not a binding: skipped at start"
                : !owned.loaded
                  ? null
                  : ownedNames.has(name)
                    ? null
                    : "not one of your secrets: skipped at start";
              return (
                <div key={b} className="flex items-center gap-1.5">
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate rounded bg-muted px-2 py-1 text-[11px]">
                    {m && name ? (
                      <>
                        <code>{m[1]}</code>
                        <span className="text-muted-foreground">=</span>
                        <KeyRound className="h-3 w-3 shrink-0 opacity-60" aria-hidden />
                        <code>{name}</code>
                      </>
                    ) : (
                      <code className="truncate">{b}</code>
                    )}
                    {why ? <span className="shrink-0 text-destructive">{why}</span> : null}
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6 text-muted-foreground hover:text-destructive"
                    onClick={() => void onPatch({ secret_refs: bindings.filter((x) => x !== b) })}
                    aria-label={`Remove ${m ? m[1] : b}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        <div className="flex items-start gap-1.5">
          <Input
            value={envName}
            onChange={(e) => setEnvName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""))}
            placeholder="ENV_NAME"
            aria-label="Environment variable"
            className="h-7 flex-1 font-mono text-xs"
          />
          <SecretSelect
            className="flex-1"
            size="sm"
            format="name"
            ownedOnly
            aria-label="Secret to bind"
            value={secretName}
            onChange={(name) => {
              setSecretName(name);
              // A variable is usually named after its secret: start it there.
              if (!envName && name) setEnvName(name.toUpperCase().replace(/[^A-Z0-9_]/g, ""));
            }}
            suggestedName={envName || undefined}
            purpose={envName ? `For this server's ${envName} environment variable.` : undefined}
          />
          <Button
            size="sm"
            variant="secondary"
            className="h-7 text-xs"
            disabled={!ENV_NAME_RE.test(envName) || !secretName}
            onClick={() => {
              const entry = `${envName}=${secretRef(secretName)}`;
              if (!bindings.includes(entry)) void onPatch({ secret_refs: [...bindings, entry] });
              setEnvName("");
              setSecretName("");
            }}
          >
            Bind
          </Button>
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Name a variable and pick one of your secrets; the server reads it with{" "}
          <code>os.environ["ENV_NAME"]</code>. Values are resolved only when the container starts
          and travel over an authenticated call — they never appear in the container environment,
          the database, or the logs. A secret shared with you cannot be bound: code you write could
          print it. Manage the secrets themselves under{" "}
          <Link to="/secrets" className="text-primary hover:underline">
            Secrets
          </Link>
          .
        </p>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <ScrollText className="h-3.5 w-3.5" /> Logs
          </Label>
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={onLoadLogs}>
            Refresh
          </Button>
        </div>
        <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-2 font-mono text-[11px] leading-relaxed">
          {logs || "Press Refresh to read the container output."}
        </pre>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <History className="h-3.5 w-3.5" /> Versions
          </Label>
          <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={onLoadVersions}>
            Load
          </Button>
        </div>
        {versions.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            A snapshot is taken on every successful deploy.
          </p>
        ) : (
          <div className="divide-y divide-border/60 rounded-lg border border-border">
            {versions.map((v) => (
              <div key={v.id} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                <span className="font-medium">v{v.version}</span>
                <span className="flex-1 truncate text-muted-foreground">
                  {new Date(v.created_at).toLocaleString()}
                </span>
                <Button
                  aria-label={`Restore version ${v.version}`}
                  size="sm"
                  variant="ghost"
                  className="h-6 text-[11px]"
                  onClick={() => void onRestore(v.id)}
                >
                  Restore
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ── Tools tab ───────────────────────────────────────────────────────────────

function ToolsTab({
  app,
  onTest,
}: {
  app: App;
  onTest: (
    tool: string | undefined,
    args: Record<string, unknown> | undefined,
  ) => Promise<{ ok: true; result: JsonValue } | { ok: false; error: string }>;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [argsText, setArgsText] = useState("{}");
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<string>("");

  const run = async () => {
    let args: Record<string, unknown> = {};
    try {
      args = argsText.trim() ? JSON.parse(argsText) : {};
    } catch {
      toast.error("Arguments must be valid JSON.");
      return;
    }
    setRunning(true);
    setOutput("");
    // A call that throws must still end the run. Without this the rejection
    // went nowhere and the button stayed on its spinner for good (R98).
    try {
      const res = await onTest(selected ?? undefined, args);
      setOutput(res.ok ? JSON.stringify(res.result, null, 2) : `Error: ${res.error}`);
    } catch (e) {
      setOutput(`Error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(false);
    }
  };

  if (app.tools.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        <Wrench className="mx-auto mb-2 h-5 w-5" />
        No tools yet. Deploy the server to read its tool list.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        {app.tools.map((t) => (
          <button
            aria-pressed={selected === t.name}
            key={t.name}
            type="button"
            onClick={() => {
              setSelected(t.name);
              // Prefill the argument object from the schema so the first test
              // click is not a guess at the parameter names.
              const props = (t.inputSchema?.properties ?? {}) as Record<
                string,
                { type?: unknown } | undefined
              >;
              const stub: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(props)) {
                stub[k] =
                  v?.type === "number" || v?.type === "integer"
                    ? 0
                    : v?.type === "boolean"
                      ? false
                      : "";
              }
              setArgsText(JSON.stringify(stub, null, 2));
            }}
            className={cn(
              "w-full rounded-lg border p-2.5 text-left transition",
              selected === t.name
                ? "border-primary bg-primary/5"
                : "border-border hover:border-primary/40",
            )}
          >
            <div className="font-mono text-xs font-medium text-foreground">{t.name}</div>
            {t.description && (
              <div className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                {t.description}
              </div>
            )}
          </button>
        ))}
      </div>

      {selected && (
        <div className="space-y-2 rounded-lg border border-border p-2.5">
          <Label className="text-[11px] text-muted-foreground">Arguments (JSON)</Label>
          <Textarea
            aria-label="Arguments (JSON)"
            value={argsText}
            onChange={(e) => setArgsText(e.target.value)}
            className="min-h-[80px] font-mono text-xs"
          />
          <Button
            size="sm"
            className="w-full gap-1.5"
            onClick={() => void run()}
            disabled={running}
          >
            {running ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            Call {selected}
          </Button>
          {output && (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 font-mono text-[11px]">
              {output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

// ── Access tab ──────────────────────────────────────────────────────────────

function AccessTab({
  app,
  keys,
  publicUrl,
  onReloadKeys,
  onSetPublic,
  onRegister,
  onUnregister,
  onCreateKey,
  onRevokeKey,
  onPatch,
}: {
  app: App;
  keys: McpKeyRow[];
  publicUrl: string;
  onReloadKeys: () => void;
  onSetPublic: (isPublic: boolean) => Promise<void>;
  onRegister: () => Promise<void>;
  onUnregister: () => Promise<void>;
  onCreateKey: (input: {
    name: string;
    tool_allowlist?: string[];
    ip_allowlist?: string[];
  }) => Promise<{ ok: true; key: string; id: string } | { ok: false; error: string }>;
  onRevokeKey: (keyId: string) => Promise<void>;
  onPatch: (fields: Record<string, unknown>) => Promise<void>;
}) {
  const [keyName, setKeyName] = useState("");
  const [allowTools, setAllowTools] = useState<string[]>([]);
  const [minted, setMinted] = useState<string | null>(null);
  const [origins, setOrigins] = useState((app.allowed_origins ?? []).join(", "));

  useEffect(() => {
    onReloadKeys();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-5">
      <section className="space-y-2 rounded-lg border border-border p-3">
        <div className="flex items-center justify-between">
          <Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Plug className="h-3.5 w-3.5" /> Your agents
          </Label>
          {/* FOUND IN R617: disabled whenever the server was not Running, so a
              registered server that had stopped (the idle timeout does it
              after 15 minutes) could not be taken away from your agents —
              while every agent call still started it again. Registering
              needs a running server; withdrawing never does. */}
          <Switch
            aria-label="Your agents can call this server"
            checked={!!app.registered_server_id}
            disabled={!app.registered_server_id && app.status !== "ready"}
            onCheckedChange={(v) => void (v ? onRegister() : onUnregister())}
          />
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Adds this server to{" "}
          <Link to="/mcp" className="text-primary hover:underline">
            Connected servers
          </Link>{" "}
          so agents and swarms in this instance can call its tools, by its name. Nothing is exposed
          to the internet.{" "}
          {app.registered_server_id
            ? app.status === "ready"
              ? ""
              : "While it is not running, an agent's call starts it again (a cold start)."
            : app.status !== "ready" && "Deploy the server first."}
        </p>
      </section>

      <section className="space-y-2 rounded-lg border border-border p-3">
        <div className="flex items-center justify-between">
          <Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Globe className="h-3.5 w-3.5" /> Public endpoint
          </Label>
          <Switch
            aria-label="Public endpoint"
            checked={app.is_public}
            onCheckedChange={(v) => void onSetPublic(v)}
          />
        </div>
        {app.is_public ? (
          <>
            <CopyRow value={publicUrl} name="public URL" />
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Anyone holding a key below can call this from anywhere. Point an MCP client at the URL
              with <code>Authorization: Bearer mcps_…</code>.
            </p>
          </>
        ) : (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Off: the endpoint answers 404 to everything except your own agents. Turn it on to let
            external MCP clients — Claude Desktop, your own systems — reach it with an API key.
          </p>
        )}
      </section>

      <section className="space-y-2">
        <Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <KeyRound className="h-3.5 w-3.5" /> API keys
        </Label>
        <div className="flex items-center gap-1.5">
          <Input
            aria-label="Key name"
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            placeholder="Key name"
            className="h-7 flex-1 text-xs"
          />
          <Button
            size="sm"
            variant="secondary"
            className="h-7 text-xs"
            disabled={!keyName.trim()}
            onClick={async () => {
              const res = await onCreateKey({
                name: keyName.trim(),
                tool_allowlist: allowTools,
              });
              if (!res.ok) {
                toast.error(res.error);
                return;
              }
              setMinted(res.key);
              setKeyName("");
              setAllowTools([]);
              onReloadKeys();
            }}
          >
            Create
          </Button>
        </div>
        {app.tools.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {app.tools.map((t) => (
              <button
                aria-pressed={allowTools.includes(t.name)}
                key={t.name}
                type="button"
                onClick={() =>
                  setAllowTools((prev) =>
                    prev.includes(t.name) ? prev.filter((n) => n !== t.name) : [...prev, t.name],
                  )
                }
                className={cn(
                  "rounded-full border px-2 py-0.5 font-mono text-[10px] transition",
                  allowTools.includes(t.name)
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border text-muted-foreground",
                )}
              >
                {t.name}
              </button>
            ))}
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">
          Select tools to limit the next key to them. Nothing selected = every tool. A limited key
          cannot even list the tools it is not allowed to call.
        </p>

        {keys.length > 0 && (
          <div className="divide-y divide-border/60 rounded-lg border border-border">
            {keys.map((k) => (
              <div key={k.id} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{k.name}</div>
                  <div className="truncate font-mono text-[10px] text-muted-foreground">
                    {k.key_prefix}… · {k.use_count} calls
                    {k.last_used_at
                      ? ` · last ${new Date(k.last_used_at).toLocaleDateString()}`
                      : ""}
                    {` · `}
                    {/* Always stated. An unrestricted key showed no scope at
                        all, so the most powerful key on the page read as the
                        one with the least to say about it. */}
                    <span
                      className={
                        isUnrestrictedKey(k.tool_allowlist)
                          ? "text-amber-600 dark:text-amber-400"
                          : undefined
                      }
                      title={
                        isUnrestrictedKey(k.tool_allowlist)
                          ? "This key can call every tool this server exposes. Narrow it when creating a key if the client only needs some."
                          : k.tool_allowlist.join(", ")
                      }
                    >
                      {toolScopeLabel(k.tool_allowlist)}
                    </span>
                  </div>
                </div>
                {k.revoked_at ? (
                  <Badge variant="secondary" className="text-[10px]">
                    Revoked
                  </Badge>
                ) : (
                  <Button
                    aria-label={`Revoke ${k.name}`}
                    size="sm"
                    variant="ghost"
                    className="h-6 text-[11px] text-muted-foreground hover:text-destructive"
                    onClick={() => void onRevokeKey(k.id)}
                  >
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-1.5">
        <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Browser origins
        </Label>
        <Input
          aria-label="Browser origins"
          value={origins}
          onChange={(e) => setOrigins(e.target.value)}
          onBlur={() =>
            void onPatch({
              allowed_origins: origins
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            })
          }
          placeholder="app.example.com, *.example.com"
          className="h-7 text-xs"
        />
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Only needed for browser-based MCP clients. A request with no Origin header (curl, Claude
          Desktop, server-to-server) is unaffected — this is the DNS-rebinding check the MCP spec
          requires, not an authentication boundary.
        </p>
      </section>

      <Dialog open={!!minted} onOpenChange={(o) => !o && setMinted(null)}>
        <DialogContent className="max-w-lg [&>*]:min-w-0">
          <DialogHeader>
            <DialogTitle>Copy your key now</DialogTitle>
            <DialogDescription>
              This is the only time it is shown. It is stored hashed and cannot be recovered — only
              revoked and replaced.
            </DialogDescription>
          </DialogHeader>
          {minted && <CopyRow value={minted} name="key" />}
          <DialogFooter>
            <Button onClick={() => setMinted(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── AI tab ──────────────────────────────────────────────────────────────────

function AiTab({
  source,
  onApply,
}: {
  source: string;
  onApply: (code: string, requirements: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState("");

  const generate = async (mode: "new" | "edit") => {
    if (!prompt.trim()) return;
    setBusy(true);
    setNotes("");
    try {
      const out = await generateMcpServer({
        description: prompt.trim(),
        model: model ?? undefined,
        existingCode: mode === "edit" ? source : undefined,
      });
      onApply(out.code, out.requirements);
      setNotes(out.notes);
      toast.success("Code generated — review it, then deploy.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Sparkles className="h-3.5 w-3.5" /> Describe the server
      </Label>
      <Textarea
        aria-label="Describe the server"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Tools to look up an order by id and to refund it, using our internal orders API at ORDERS_API_URL."
        className="min-h-[110px] text-xs"
      />
      <BiModelSelect value={model} onChange={setModel} className="w-full" />
      <div className="flex gap-2">
        <Button
          size="sm"
          className="flex-1 gap-1.5"
          onClick={() => void generate("new")}
          disabled={busy || !prompt.trim()}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          Write it
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="flex-1"
          onClick={() => void generate("edit")}
          disabled={busy || !prompt.trim()}
        >
          Change existing
        </Button>
      </div>
      {notes && (
        <p className="rounded-lg bg-muted p-2 text-[11px] leading-relaxed text-muted-foreground">
          {notes}
        </p>
      )}
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Generated code replaces the editor contents. It runs in the same sandbox as anything you
        write yourself — read it before deploying, especially the network calls.
      </p>
    </div>
  );
}
