// Connect an external source (Google Drive, Notion, SharePoint, Dropbox) to a
// knowledge base: credentials, what to sync, how often, and who may see the
// result.
//
// Credentials go to /api/kb/sources, which validates the config against the
// real connector, encrypts them server-side, and never returns them. Editing a
// source therefore shows EMPTY credential fields — leaving them empty keeps
// what's stored; typing replaces it.

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useResetOnOpen } from "@/hooks/use-reset-on-open";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Cloud, FileText, Layers, Box, Globe, BookOpen } from "lucide-react";
import { reportFailure } from "@/lib/silentFailureNet";
import { kbErrorText, KB_TRY_AGAIN, sourceErrorText } from "@/lib/kbErrorText";
import { SecretSelect } from "@/components/secrets/SecretSelect";
import { secretRef } from "@/lib/secretRefs";
import { kbCredentialHosts } from "@/lib/kbCredentialHosts";

export type ConnectorSourceRow = {
  id: string;
  kind: string;
  label: string | null;
  config: Record<string, unknown>;
  sync_schedule: string;
  access_scope: string;
};

type Field = {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  optional?: boolean;
  /** Textarea whose value becomes a string[] (split on commas/newlines). */
  list?: boolean;
  help?: string;
};

type ProviderDef = {
  kind: "gdrive" | "notion" | "sharepoint" | "dropbox" | "web" | "confluence";
  name: string;
  icon: typeof Cloud;
  blurb: string;
  credFields: Field[];
  configFields: Field[];
  /** Whether the provider can mirror per-document sharing into access control. */
  acl: boolean;
};

const PROVIDERS: ProviderDef[] = [
  {
    kind: "web",
    name: "Website",
    icon: Globe,
    blurb:
      "Index a public site from its sitemap or by following its own links, and keep it in sync.",
    credFields: [],
    configFields: [
      {
        key: "start_urls",
        label: "Start URL(s)",
        list: true,
        placeholder: "https://docs.example.com",
        help: "Only pages on this site are followed. One per line.",
      },
      {
        key: "sitemap_url",
        label: "Sitemap URL",
        optional: true,
        placeholder: "https://docs.example.com/sitemap.xml",
        help: "Left empty, /sitemap.xml is tried, then links are followed from the start URL.",
      },
      {
        key: "path_prefixes",
        label: "Only paths starting with",
        list: true,
        optional: true,
        placeholder: "/docs",
        help: "Optional. Keeps a crawl to one section of a large site.",
      },
      {
        key: "max_pages",
        label: "Max pages",
        optional: true,
        placeholder: "100",
        help: "Up to 500. robots.txt is honoured; a JavaScript-only site yields little text.",
      },
    ],
    acl: false,
  },
  {
    kind: "confluence",
    name: "Confluence",
    icon: BookOpen,
    blurb: "Sync every page in chosen spaces — Cloud or Data Center.",
    credFields: [
      {
        key: "token",
        label: "API token / personal access token",
        secret: true,
        help: "Cloud: id.atlassian.com → Security → API tokens. Data Center: Profile → Personal Access Tokens.",
      },
      {
        key: "email",
        label: "Account email (Cloud only)",
        optional: true,
        help: "Confluence Cloud authenticates with email + API token. Leave empty for Data Center.",
      },
    ],
    configFields: [
      {
        key: "site_url",
        label: "Site URL",
        placeholder: "https://acme.atlassian.net or https://confluence.example.com",
      },
      {
        key: "space_keys",
        label: "Space keys",
        list: true,
        placeholder: "ENG",
        help: "The short code in each space's URL. One per line.",
      },
    ],
    acl: false,
  },
  {
    kind: "gdrive",
    name: "Google Drive",
    icon: Cloud,
    blurb: "Sync a Drive folder — Google Docs, Sheets and text files.",
    credFields: [
      {
        key: "access_token",
        label: "Access token",
        secret: true,
        optional: true,
        help: "Quickest start (expires ~1h). For scheduled syncs use the refresh-token fields instead.",
      },
      { key: "refresh_token", label: "Refresh token", secret: true, optional: true },
      { key: "client_id", label: "OAuth client ID", optional: true },
      { key: "client_secret", label: "OAuth client secret", secret: true, optional: true },
    ],
    configFields: [
      {
        key: "folder_id",
        label: "Folder ID",
        placeholder: "1AbC… (from the folder URL) or root",
        help: "The part of the folder URL after /folders/ — subfolders are included.",
      },
    ],
    acl: true,
  },
  {
    kind: "notion",
    name: "Notion",
    icon: FileText,
    blurb: "Sync pages and databases shared with an internal integration.",
    credFields: [
      {
        key: "token",
        label: "Integration secret",
        secret: true,
        help: "Create one under Settings → Connections → Develop or manage integrations, then share the pages with it.",
      },
    ],
    configFields: [
      {
        key: "page_ids",
        label: "Page IDs",
        list: true,
        optional: true,
        placeholder: "One per line — the 32-char id from each page URL",
      },
      {
        key: "database_ids",
        label: "Database IDs",
        list: true,
        optional: true,
        placeholder: "One per line — every page in the database is synced",
      },
    ],
    acl: false,
  },
  {
    kind: "sharepoint",
    name: "SharePoint",
    icon: Layers,
    blurb: "Sync a document library via Microsoft Graph (app registration).",
    credFields: [
      { key: "tenant_id", label: "Tenant ID" },
      { key: "client_id", label: "Client ID" },
      {
        key: "client_secret",
        label: "Client secret",
        secret: true,
        help: "Entra app registration with admin-consented Files.Read.All application permission.",
      },
    ],
    configFields: [
      {
        key: "site_id",
        label: "Site ID",
        optional: true,
        placeholder: "host,siteCollectionId,siteId",
      },
      { key: "drive_id", label: "Drive ID (overrides site)", optional: true },
      {
        key: "folder_path",
        label: "Folder path",
        optional: true,
        placeholder: "Shared Documents/Policies",
      },
    ],
    acl: true,
  },
  {
    kind: "dropbox",
    name: "Dropbox",
    icon: Box,
    blurb: "Sync a folder — Dropbox's native hashes make change detection exact.",
    credFields: [
      {
        key: "access_token",
        label: "Access token",
        secret: true,
        optional: true,
        help: "App Console → Generate. For scheduled syncs use the refresh-token fields instead.",
      },
      { key: "refresh_token", label: "Refresh token", secret: true, optional: true },
      { key: "app_key", label: "App key", optional: true },
      { key: "app_secret", label: "App secret", secret: true, optional: true },
    ],
    configFields: [
      {
        key: "path",
        label: "Folder path",
        optional: true,
        placeholder: "/Team/Docs (empty = everything)",
      },
    ],
    acl: true,
  },
];

const SCHEDULES = [
  { id: "manual", label: "Manual only" },
  { id: "hourly", label: "Hourly" },
  { id: "daily", label: "Daily" },
  { id: "weekly", label: "Weekly" },
];

const SCOPES = [
  {
    id: "inherit",
    label: "Everyone with this KB",
    hint: "Documents behave like uploads — visible wherever the knowledge base is visible.",
  },
  {
    id: "private",
    label: "Only me",
    hint: "Retrieval returns these documents only for you, even if the KB is shared.",
  },
  {
    id: "source_acl",
    label: "Match source permissions",
    hint: "Mirrors the provider's sharing per document; people not shared on the original file won't retrieve it.",
  },
];

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  knowledgeBaseId: string;
  /** Present = edit that source (credential fields start empty = keep stored). */
  editing?: ConnectorSourceRow | null;
  onSaved: () => void;
};

export function ConnectSourceDialog({
  open,
  onOpenChange,
  knowledgeBaseId,
  editing,
  onSaved,
}: Props) {
  const [kind, setKind] = useState<ProviderDef["kind"] | null>(null);
  const [label, setLabel] = useState("");
  const [creds, setCreds] = useState<Record<string, string>>({});
  // On an edit, what is stored for each credential: the secret a field names,
  // or that a value was typed into it before. Names only (R494). `loaded` says
  // the answer came back, so a field with nothing stored can say so.
  const [stored, setStored] = useState<{
    secrets: Record<string, string>;
    raw: string[];
    loaded: boolean;
  }>({ secrets: {}, raw: [], loaded: false });
  const [config, setConfig] = useState<Record<string, string>>({});
  const [schedule, setSchedule] = useState("manual");
  const [scope, setScope] = useState("inherit");
  const [saving, setSaving] = useState<"idle" | "save" | "sync">("idle");

  const provider = useMemo(() => PROVIDERS.find((p) => p.kind === kind) ?? null, [kind]);

  // R219: filled when the dialog opens. Keyed on `editing`, which the
  // knowledge page builds inline, this ran on every render of that page: a
  // session refresh put the saved label, settings, schedule and scope back
  // over an edit in progress, and emptied the credentials being typed.
  useResetOnOpen(open, () => {
    setStored({ secrets: {}, raw: [], loaded: false });
    if (editing) {
      setKind(editing.kind as ProviderDef["kind"]);
      setLabel(editing.label ?? "");
      setCreds({});
      void loadStoredCredentials(editing.id);
      const cfg: Record<string, string> = {};
      for (const [k, v] of Object.entries(editing.config ?? {})) {
        cfg[k] = Array.isArray(v) ? (v as string[]).join("\n") : String(v ?? "");
      }
      setConfig(cfg);
      setSchedule(editing.sync_schedule ?? "manual");
      setScope(editing.access_scope ?? "inherit");
    } else {
      setKind(null);
      setLabel("");
      setCreds({});
      setConfig({});
      setSchedule("manual");
      setScope("inherit");
    }
  });

  async function loadStoredCredentials(sourceId: string) {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) return;
      const res = await fetch("/api/kb/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "credentials", source_id: sourceId }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        secrets?: Record<string, string>;
        raw?: string[];
      };
      if (res.ok) setStored({ secrets: json.secrets ?? {}, raw: json.raw ?? [], loaded: true });
    } catch {
      // Without it the fields read as empty, and leaving them so keeps what is stored.
    }
  }

  async function save(syncNow: boolean) {
    if (!provider) return;
    setSaving(syncNow ? "sync" : "save");
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        toast.error("Please sign in again");
        return;
      }

      const configOut: Record<string, unknown> = {};
      for (const f of provider.configFields) {
        const raw = (config[f.key] ?? "").trim();
        if (!raw) continue;
        configOut[f.key] = f.list
          ? raw
              .split(/[\n,]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : raw;
      }
      const credsOut: Record<string, string> = {};
      for (const f of provider.credFields) {
        const raw = (creds[f.key] ?? "").trim();
        if (raw) credsOut[f.key] = raw;
      }

      const res = await fetch("/api/kb/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: "upsert",
          source_id: editing?.id,
          knowledge_base_id: knowledgeBaseId,
          kind: provider.kind,
          label: label.trim() || provider.name,
          config: configOut,
          // The fields changed; on an edit the rest keep what is stored. Sent as
          // {} when the provider has none to store, where undefined would read
          // as "credentials required".
          credentials:
            provider.credFields.length === 0
              ? {}
              : Object.keys(credsOut).length > 0
                ? credsOut
                : undefined,
          sync_schedule: schedule,
          access_scope: scope,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error) console.warn("The source was not saved", json.error);
        toast.error(
          `The source was not saved. ${json.error ? kbErrorText(json.error) : KB_TRY_AGAIN}`,
        );
        return;
      }

      if (syncNow) {
        const syncRes = await fetch("/api/kb/sources/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ source_id: json.source.id }),
        });
        const syncJson = await syncRes.json().catch(() => ({}));
        if (syncJson.error) console.warn("The source sync reported", syncJson.error);
        if (!syncRes.ok && syncRes.status !== 207) {
          toast.error(
            `The sync did not finish. ${syncJson.error ? sourceErrorText(syncJson.error) : KB_TRY_AGAIN}`,
          );
        } else {
          const s = syncJson.stats ?? {};
          toast.success(
            `Synced — ${s.added ?? 0} added, ${s.updated ?? 0} updated, ${s.unchanged ?? 0} unchanged` +
              (syncJson.error ? `. ${sourceErrorText(syncJson.error)}` : ""),
          );
        }
      } else {
        toast.success(editing ? "Source updated" : "Source connected");
      }
      onSaved();
      onOpenChange(false);
    } catch (e) {
      reportFailure("connect the source", e);
    } finally {
      setSaving("idle");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit source" : "Connect a source"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "A credential you leave as it is keeps what's stored."
              : "Sync documents from an external service into this knowledge base."}
          </DialogDescription>
        </DialogHeader>

        {!provider ? (
          <div className="grid grid-cols-2 gap-2">
            {PROVIDERS.map((p) => (
              <button
                key={p.kind}
                type="button"
                onClick={() => setKind(p.kind)}
                className="glow-card rounded-xl border border-border bg-card p-3.5 text-left"
              >
                <div className="mb-2.5 grid h-9 w-9 place-items-center rounded-lg bg-primary/10 text-primary ring-1 ring-inset ring-border/50">
                  <p.icon className="h-4.5 w-4.5" />
                </div>
                <p className="text-sm font-medium">{p.name}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{p.blurb}</p>
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            {!editing && (
              <button
                type="button"
                className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                onClick={() => setKind(null)}
              >
                ← Choose a different provider
              </button>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="src-label">Name</Label>
              <Input
                id="src-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={`${provider.name} source`}
              />
            </div>

            <div className="space-y-3 rounded-md border border-border/60 p-3">
              <p className="text-xs font-medium text-muted-foreground">Credentials</p>
              {provider.credFields.map((f) => (
                <div key={f.key} className="space-y-1.5">
                  <Label htmlFor={`cred-${f.key}`} className="text-xs">
                    {f.label}
                    {f.optional ? " (optional)" : ""}
                  </Label>
                  {f.secret ? (
                    // One of the owner's secrets, resolved at sync time toward
                    // this provider's hosts (R494).
                    <SecretSelect
                      id={`cred-${f.key}`}
                      value={
                        creds[f.key] ||
                        (stored.secrets[f.key] ? secretRef(stored.secrets[f.key]) : "")
                      }
                      onChange={(v) => setCreds((c) => ({ ...c, [f.key]: v }))}
                      storedKey={stored.raw.includes(f.key) && !creds[f.key]}
                      optional={f.optional && !editing}
                      destination={kbCredentialHosts(provider.kind, {
                        site_url: config.site_url ?? "",
                      })}
                      suggestedName={`${provider.kind}_${f.key}`.toUpperCase()}
                      purpose={`${provider.name}: ${f.label}.`}
                    />
                  ) : (
                    <Input
                      id={`cred-${f.key}`}
                      autoComplete="off"
                      value={creds[f.key] ?? ""}
                      onChange={(e) => setCreds((c) => ({ ...c, [f.key]: e.target.value }))}
                      // "(stored)" only where something is: an optional field
                      // left empty stores nothing. Until the answer is in, assume
                      // it is, as before.
                      placeholder={
                        editing && (!stored.loaded || stored.raw.includes(f.key))
                          ? "•••••• (stored)"
                          : f.placeholder
                      }
                    />
                  )}
                  {f.help && <p className="text-[11px] text-muted-foreground">{f.help}</p>}
                </div>
              ))}
            </div>

            <div className="space-y-3 rounded-md border border-border/60 p-3">
              <p className="text-xs font-medium text-muted-foreground">What to sync</p>
              {provider.configFields.map((f) => (
                <div key={f.key} className="space-y-1.5">
                  <Label htmlFor={`cfg-${f.key}`} className="text-xs">
                    {f.label}
                    {f.optional ? " (optional)" : ""}
                  </Label>
                  {f.list ? (
                    <Textarea
                      id={`cfg-${f.key}`}
                      rows={2}
                      value={config[f.key] ?? ""}
                      onChange={(e) => setConfig((c) => ({ ...c, [f.key]: e.target.value }))}
                      placeholder={f.placeholder}
                    />
                  ) : (
                    <Input
                      id={`cfg-${f.key}`}
                      value={config[f.key] ?? ""}
                      onChange={(e) => setConfig((c) => ({ ...c, [f.key]: e.target.value }))}
                      placeholder={f.placeholder}
                    />
                  )}
                  {f.help && <p className="text-[11px] text-muted-foreground">{f.help}</p>}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Sync schedule</Label>
                <Select value={schedule} onValueChange={setSchedule}>
                  <SelectTrigger aria-label="Sync schedule">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SCHEDULES.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">
                  Unchanged files are skipped — re-syncs cost a listing, not a re-index.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Who can retrieve these documents</Label>
                <Select value={scope} onValueChange={setScope}>
                  <SelectTrigger aria-label="Who can retrieve these documents">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SCOPES.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">
                  {SCOPES.find((s) => s.id === scope)?.hint}
                  {scope === "source_acl" && !provider.acl
                    ? " This provider doesn't expose sharing info — documents will be visible only to you."
                    : ""}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" disabled={saving !== "idle"} onClick={() => save(false)}>
                {saving === "save" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                Save
              </Button>
              <Button disabled={saving !== "idle"} onClick={() => save(true)}>
                {saving === "sync" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                Save & sync now
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
