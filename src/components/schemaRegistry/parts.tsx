// The Schema Registry pages' shared pieces: the compatibility choice, the
// definition editor, references, metadata pairs, the side-by-side
// comparison of two versions, and a connected registry's address and
// sign-in.
import { useServerFn } from "@tanstack/react-start";
import { Check, CircleAlert, Copy, Minus, PlugZap, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { SecretSelect } from "@/components/secrets/SecretSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { cn } from "@/lib/utils";
import {
  COMPATIBILITY_LABELS,
  COMPATIBILITY_MODES,
  FORMAT_LABELS,
  READ_ONLY_LABEL,
  type CompatibilityMode,
  type SchemaFormat,
} from "@/utils/schemaRegistry/compat";
import { diffLines, diffSummary } from "@/utils/schemaRegistry/lineDiff";
import { testRegistryConnection } from "@/utils/schemaRegistry.functions";

/** A schema's mode as one choice: the seven modes, or "Disabled" (no new versions). */
export type ModeChoice = CompatibilityMode | "DISABLED";

export const modeChoiceOf = (compatibility: string, readOnly: boolean): ModeChoice =>
  readOnly ? "DISABLED" : (compatibility as CompatibilityMode);

export const modeLabel = (compatibility: string, readOnly = false): string =>
  readOnly
    ? READ_ONLY_LABEL.label
    : (COMPATIBILITY_LABELS[compatibility as CompatibilityMode]?.label ?? (compatibility || "—"));

export function CompatibilityField({
  id,
  value,
  onChange,
  allowDisabled = true,
  label = "Compatibility",
  connected = false,
}: {
  id: string;
  value: ModeChoice;
  onChange: (v: ModeChoice) => void;
  allowDisabled?: boolean;
  label?: string;
  /** A connected registry's schema: it has no checkpoint, so the hints do not name one. */
  connected?: boolean;
}) {
  const raw = value === "DISABLED" ? READ_ONLY_LABEL.hint : COMPATIBILITY_LABELS[value].hint;
  const hint = connected ? raw.replace(" since the checkpoint", "") : raw;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={(v) => onChange(v as ModeChoice)}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {COMPATIBILITY_MODES.map((m) => (
            <SelectItem key={m} value={m}>
              {COMPATIBILITY_LABELS[m].label}
              {m === "BACKWARD" ? " (recommended)" : ""}
            </SelectItem>
          ))}
          {allowDisabled ? <SelectItem value="DISABLED">{READ_ONLY_LABEL.label}</SelectItem> : null}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

export function FormatField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: SchemaFormat;
  onChange: (v: SchemaFormat) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Format</Label>
      <Select value={value} onValueChange={(v) => onChange(v as SchemaFormat)}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(FORMAT_LABELS) as SchemaFormat[]).map((f) => (
            <SelectItem key={f} value={f}>
              {FORMAT_LABELS[f]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">Fixed once the schema exists.</p>
    </div>
  );
}

/** A small, valid first version per format, for an empty editor. */
export const EXAMPLE_DEFINITIONS: Record<SchemaFormat, string> = {
  AVRO: JSON.stringify(
    {
      type: "record",
      name: "Order",
      namespace: "shop",
      fields: [
        { name: "order_id", type: "string" },
        { name: "total", type: "double" },
        { name: "coupon", type: ["null", "string"], default: null },
      ],
    },
    null,
    2,
  ),
  PROTOBUF: `syntax = "proto3";
package shop;

message Order {
  string order_id = 1;
  double total = 2;
  optional string coupon = 3;
}`,
  JSON: JSON.stringify(
    {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      properties: {
        order_id: { type: "string" },
        total: { type: "number" },
        coupon: { type: "string" },
      },
      required: ["order_id", "total"],
      additionalProperties: false,
    },
    null,
    2,
  ),
};

export function DefinitionField({
  id,
  value,
  onChange,
  rows = 16,
  label = "Definition",
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  label?: string;
}) {
  const lines = value ? value.split("\n").length : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-[11px] tabular-nums text-muted-foreground">
          {lines} line{lines === 1 ? "" : "s"} ·{" "}
          {new TextEncoder().encode(value).length.toLocaleString()} bytes
        </span>
      </div>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        spellCheck={false}
        className="font-mono text-xs leading-5"
      />
    </div>
  );
}

export type RefDraft = { name: string; subject: string; version: string };

export function ReferencesField({
  value,
  onChange,
  format,
}: {
  value: RefDraft[];
  onChange: (v: RefDraft[]) => void;
  format: SchemaFormat;
}) {
  const nameHint =
    format === "AVRO"
      ? "the type's full name, e.g. shop.Money"
      : format === "PROTOBUF"
        ? 'the import path, e.g. "money.proto"'
        : "the $ref it is named by, e.g. money.json";
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <Label>References</Label>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => onChange([...value, { name: "", subject: "", version: "latest" }])}
          disabled={value.length >= 50}
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Add reference
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Other schemas in this registry this one uses. The name is {nameHint}; latest is pinned to
        its number when the version is kept.
      </p>
      {value.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_6rem_auto] items-center gap-2">
          <Input
            aria-label={`Reference ${i + 1} name`}
            placeholder="Name"
            value={r.name}
            onChange={(e) =>
              onChange(value.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
            }
          />
          <Input
            aria-label={`Reference ${i + 1} schema`}
            placeholder="Schema (subject)"
            value={r.subject}
            onChange={(e) =>
              onChange(value.map((x, j) => (j === i ? { ...x, subject: e.target.value } : x)))
            }
          />
          <Input
            aria-label={`Reference ${i + 1} version`}
            placeholder="latest"
            value={r.version}
            onChange={(e) =>
              onChange(value.map((x, j) => (j === i ? { ...x, version: e.target.value } : x)))
            }
          />
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Remove reference ${i + 1}`}
            onClick={() => onChange(value.filter((_, j) => j !== i))}
          >
            <Minus className="h-4 w-4" />
          </Button>
        </div>
      ))}
    </div>
  );
}

/** References as the server takes them; a problem in words, or the list. */
export function referencesOut(
  drafts: RefDraft[],
):
  | { ok: true; refs: { name: string; subject: string; version: number }[] }
  | { ok: false; error: string } {
  const refs: { name: string; subject: string; version: number }[] = [];
  for (const [i, d] of drafts.entries()) {
    if (!d.name.trim() && !d.subject.trim()) continue;
    if (!d.name.trim() || !d.subject.trim()) {
      return { ok: false, error: `Reference ${i + 1} needs a name and a schema` };
    }
    const v = d.version.trim().toLowerCase();
    const version = !v || v === "latest" ? -1 : Number(v);
    if (!Number.isInteger(version) || (version < 1 && version !== -1)) {
      return { ok: false, error: `Reference ${i + 1}: the version is a number or latest` };
    }
    refs.push({ name: d.name.trim(), subject: d.subject.trim(), version });
  }
  return { ok: true, refs };
}

export function MetadataField({
  value,
  onChange,
}: {
  value: [string, string][];
  onChange: (v: [string, string][]) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <Label>Metadata</Label>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => onChange([...value, ["", ""]])}
          disabled={value.length >= 10}
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Add metadata
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Up to 10 key and value pairs on this version, such as owner: payments or source: checkout.
      </p>
      {value.map(([k, v], i) => (
        <div key={i} className="grid grid-cols-[1fr_1.5fr_auto] items-center gap-2">
          <Input
            aria-label={`Metadata ${i + 1} key`}
            placeholder="Key"
            maxLength={128}
            value={k}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))}
          />
          <Input
            aria-label={`Metadata ${i + 1} value`}
            placeholder="Value"
            maxLength={256}
            value={v}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? [x[0], e.target.value] : x)))}
          />
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Remove metadata ${i + 1}`}
            onClick={() => onChange(value.filter((_, j) => j !== i))}
          >
            <Minus className="h-4 w-4" />
          </Button>
        </div>
      ))}
    </div>
  );
}

/** Metadata as the server takes it: filled pairs only. */
export const metadataOut = (pairs: [string, string][]): [string, string][] =>
  pairs.map(([k, v]) => [k.trim(), v] as [string, string]).filter(([k]) => k);

/** Two definitions side by side: changed lines tinted, added and removed marked. */
export function SideBySide({
  before,
  after,
  beforeLabel,
  afterLabel,
}: {
  before: string;
  after: string;
  beforeLabel: string;
  afterLabel: string;
}) {
  const rows = useMemo(() => diffLines(before, after), [before, after]);
  const sum = diffSummary(rows);
  const cell = "whitespace-pre-wrap break-all px-2 font-mono text-[11px] leading-5";
  const num =
    "select-none px-1.5 text-right font-mono text-[10px] leading-5 text-muted-foreground tabular-nums";
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {sum.added + sum.removed + sum.changed === 0
          ? "The two definitions are the same."
          : [
              sum.changed ? `${sum.changed} line${sum.changed === 1 ? "" : "s"} changed` : null,
              sum.added ? `${sum.added} added` : null,
              sum.removed ? `${sum.removed} removed` : null,
            ]
              .filter(Boolean)
              .join(", ")}
      </p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[40rem] table-fixed border-collapse">
          <colgroup>
            <col className="w-10" />
            <col />
            <col className="w-10" />
            <col />
          </colgroup>
          <thead>
            <tr className="border-b bg-muted/40 text-left text-xs">
              <th colSpan={2} className="px-2 py-1.5 font-medium">
                {beforeLabel}
              </th>
              <th colSpan={2} className="border-l px-2 py-1.5 font-medium">
                {afterLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              if (r.kind === "same") {
                return (
                  <tr key={i}>
                    <td className={num}>{r.left}</td>
                    <td className={cell}>{r.text}</td>
                    <td className={cn(num, "border-l")}>{r.right}</td>
                    <td className={cell}>{r.text}</td>
                  </tr>
                );
              }
              const left = r.kind === "added" ? null : r.kind === "changed" ? r.before : r.text;
              const right = r.kind === "removed" ? null : r.kind === "changed" ? r.after : r.text;
              return (
                <tr key={i}>
                  <td className={num}>{r.kind === "added" ? "" : r.left}</td>
                  <td
                    className={cn(
                      cell,
                      r.kind === "changed" && "bg-amber-500/10",
                      r.kind === "removed" && "bg-rose-500/10",
                    )}
                  >
                    {left === null ? "" : (r.kind === "removed" ? "− " : "") + left}
                  </td>
                  <td className={cn(num, "border-l")}>{r.kind === "removed" ? "" : r.right}</td>
                  <td
                    className={cn(
                      cell,
                      r.kind === "changed" && "bg-amber-500/10",
                      r.kind === "added" && "bg-emerald-500/10",
                    )}
                  >
                    {right === null ? "" : (r.kind === "added" ? "+ " : "") + right}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          toast.error("Could not copy; select the text and copy it by hand");
        }
      }}
    >
      {done ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
      {label ?? (done ? "Copied" : "Copy")}
    </Button>
  );
}

// ── A connected registry ────────────────────────────────────────────────────

export type ConnectionDraft = {
  url: string;
  auth: "none" | "basic" | "bearer";
  username_secret: string;
  password_secret: string;
  token_secret: string;
  allow_writes: boolean;
};

export const EMPTY_CONNECTION: ConnectionDraft = {
  url: "",
  auth: "none",
  username_secret: "",
  password_secret: "",
  token_secret: "",
  allow_writes: false,
};

/** What is missing before the connection can be tried, or null. */
export function connectionProblem(c: ConnectionDraft): string | null {
  if (!c.url.trim()) return "Give the registry's address.";
  if (c.auth === "basic" && (!c.username_secret || !c.password_secret))
    return "Choose the secrets holding the username and the password.";
  if (c.auth === "bearer" && !c.token_secret) return "Choose the secret holding the token.";
  return null;
}

/**
 * A registry the team runs elsewhere: its address, how the app signs in (the
 * owner's secrets, by name), whether changes are allowed from here, and a
 * test that reaches it and keeps nothing.
 */
export function ConnectionFields({
  id,
  value,
  onChange,
  tokenRef,
}: {
  id: string;
  value: ConnectionDraft;
  onChange: (next: ConnectionDraft) => void;
  tokenRef: { current: string | undefined };
}) {
  const testFn = useServerFn(testRegistryConnection);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<
    | { ok: true; subjects: number; sample: string[]; compatibility: string | null }
    | { ok: false; error: string }
    | null
  >(null);
  const set = (patch: Partial<ConnectionDraft>) => {
    setResult(null);
    onChange({ ...value, ...patch });
  };
  const missing = connectionProblem(value);

  const test = async () => {
    if (!tokenRef.current || missing) return;
    setTesting(true);
    setResult(null);
    try {
      setResult(await testFn({ data: { access_token: tokenRef.current, connection: value } }));
    } catch (e) {
      setResult({ ok: false, error: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-url`}>Address</Label>
        <Input
          id={`${id}-url`}
          className="font-mono text-xs"
          value={value.url}
          maxLength={2000}
          placeholder="https://schema-registry.example.com"
          onChange={(e) => set({ url: e.target.value })}
        />
        <p className="text-xs text-muted-foreground">
          Any registry that speaks the Confluent registry protocol. Its host must be on the egress
          allow-list (Admin → Developer runtime), which an administrator keeps.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-auth`}>Sign-in</Label>
        <Select
          value={value.auth}
          onValueChange={(v) => set({ auth: v as ConnectionDraft["auth"] })}
        >
          <SelectTrigger id={`${id}-auth`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">None</SelectItem>
            <SelectItem value="basic">Username and password (basic auth)</SelectItem>
            <SelectItem value="bearer">Token (Bearer)</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {value.auth === "basic" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Username secret</Label>
            <SecretSelect
              format="name"
              ownedOnly
              aria-label="Username secret"
              value={value.username_secret}
              onChange={(v) => set({ username_secret: v })}
              suggestedName="REGISTRY_USERNAME"
              purpose="For a connected schema registry's username."
            />
          </div>
          <div className="space-y-1.5">
            <Label>Password secret</Label>
            <SecretSelect
              format="name"
              ownedOnly
              aria-label="Password secret"
              value={value.password_secret}
              onChange={(v) => set({ password_secret: v })}
              suggestedName="REGISTRY_PASSWORD"
              purpose="For a connected schema registry's password."
            />
          </div>
        </div>
      ) : value.auth === "bearer" ? (
        <div className="space-y-1.5">
          <Label>Token secret</Label>
          <SecretSelect
            format="name"
            ownedOnly
            aria-label="Token secret"
            value={value.token_secret}
            onChange={(v) => set({ token_secret: v })}
            suggestedName="REGISTRY_TOKEN"
            purpose="For a connected schema registry's token."
          />
        </div>
      ) : null}
      {value.auth !== "none" ? (
        <p className="text-xs text-muted-foreground">
          Your own secrets. The app signs in with them when it reads the registry for you, for
          people you share it with and for pipeline runs; their values never reach a page or a run.
        </p>
      ) : null}
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          checked={value.allow_writes}
          onCheckedChange={(v) => set({ allow_writes: v === true })}
          aria-label="Allow changes from here"
          className="mt-0.5"
        />
        <span>
          Allow changes from here
          <span className="block text-xs text-muted-foreground">
            Off, the app only reads it. On, you can add schemas, register versions and change a
            schema&apos;s compatibility from these pages; the registry still checks each one.
            Deleting stays in the registry.
          </span>
        </span>
      </label>
      <div className="space-y-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void test()}
          disabled={testing || !!missing}
        >
          <PlugZap className="mr-1.5 h-4 w-4" /> {testing ? "Testing…" : "Test connection"}
        </Button>
        {missing && value.url.trim() ? (
          <p className="text-xs text-muted-foreground">{missing}</p>
        ) : null}
        {result ? (
          result.ok ? (
            <p
              role="status"
              className="flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-400"
            >
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Reached it: {result.subjects} schema{result.subjects === 1 ? "" : "s"}
                {result.sample.length
                  ? ` (${result.sample.join(", ")}${result.subjects > result.sample.length ? ", …" : ""})`
                  : ""}
                {result.compatibility ? `, compatibility ${modeLabel(result.compatibility)}` : ""}.
              </span>
            </p>
          ) : (
            <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
              <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{result.error}</span>
            </p>
          )
        ) : null}
      </div>
    </div>
  );
}
