// Identity & Access Management console (superadmin-only).
// Users · Groups · Access (model rules + resource shares) · Settings.
import { PageHeader } from "@/components/PageHeader";
import { createFileRoute, Link } from "@tanstack/react-router";
import { iamTabFrom, type IamTab } from "@/lib/iamTabs";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { format, formatDistanceToNow } from "date-fns";
import {
  Ban,
  BarChart3,
  RotateCcw,
  Layers,
  Building2,
  Check,
  Copy,
  Database as DatabaseIcon,
  BookMarked,
  BookOpen,
  FolderTree,
  EyeOff,
  Filter,
  Fingerprint,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users as UsersIcon,
  Wallet,
  X,
  Brain,
  Network,
} from "lucide-react";
import { CustomerKeysCard } from "@/components/admin/CustomerKeysCard";
import { RetentionCard } from "@/components/admin/RetentionCard";
import { GroupBudgetsTab } from "@/components/admin/GroupBudgetsTab";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { TemplateInsertMenu, type TemplateToken } from "@/components/templates/TemplateInsert";
import { addFilterValue, attributeFilterTokens } from "@/lib/iamAttributeTokens";

import { useAuth } from "@/hooks/use-auth";
import { useTokenRef } from "@/hooks/use-token-ref";
import { invalidateIamState, useIsSuperadmin } from "@/hooks/use-iam";
import { clickable } from "@/lib/clickable";
import { useSingleFlight } from "@/lib/singleFlight";
import { PROVIDER_LABELS, type ProviderId } from "@/utils/providers/types";
import {
  iamAddGroupMember,
  iamCreateGrant,
  iamCreateGroup,
  iamCreateSsoProvider,
  iamUpdateSsoProvider,
  iamCreateUser,
  iamDeleteGrant,
  iamDeleteGroup,
  iamDeleteSsoProvider,
  iamLinkSsoAccounts,
  iamListScimTokens,
  iamCreateScimToken,
  iamRevokeScimToken,
  type IamScimToken,
  iamDeleteUser,
  iamGetSettings,
  iamDeleteUserAttribute,
  iamGrantSuperadmin,
  iamListGrantableResources,
  iamListGrants,
  iamListGroups,
  iamListModelRules,
  iamListSsoProviders,
  iamListUserAttributes,
  iamListUsers,
  iamPurgeUser,
  iamRecoverUser,
  iamRemoveGroupMember,
  iamSetUserAttribute,
  iamRevokeSuperadmin,
  iamSetModelRules,
  iamSetUserBan,
  iamUpdateGroup,
  iamUpdateSettings,
  type IamGrantRow,
  type IamGroupRow,
  type IamModelRuleRow,
  type IamResourceOption,
  type IamSettings,
  type IamSsoProvider,
  type IamUserRow,
} from "@/utils/iam.functions";
import {
  createKmsDataKey,
  getKeyEncryptionStatus,
  reEncryptCredentials,
  type KeyStatusPayload,
} from "@/utils/providers/keyRotation.functions";
import { reportFailure } from "@/lib/silentFailureNet";
import { publicConfig } from "@/lib/publicConfig";
import { IDENTITY_CENTER_ATTRIBUTES, identityCenterSteps } from "@/lib/identityCenterSaml";
import { OKTA_ATTRIBUTES, oktaSteps } from "@/lib/oktaSaml";
import { auth0Steps } from "@/lib/auth0Saml";

export const Route = createFileRoute("/_authenticated/admin/iam")({
  // The tab is in the address so that another page can link to one of them
  // ("Admin → IAM → Budgets") and so a refresh stays where it was.
  validateSearch: (s: Record<string, unknown>): { tab?: IamTab } =>
    typeof s.tab === "string" ? { tab: iamTabFrom(s.tab) } : {},
  component: AdminIamPage,
  head: () => ({ meta: [{ title: "IAM — AgentSwarms" }] }),
});

function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%";
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => alphabet[b % alphabet.length])
    .join("");
}

function AdminIamPage() {
  // Read through iamTabFrom here as well: what a route validates is merged
  // over what the address said, so a value this page does not know can still
  // arrive, and a tab that does not exist selects nothing.
  const tab = iamTabFrom(Route.useSearch().tab);
  const navigate = Route.useNavigate();
  const { user, session } = useAuth();
  const isSuperadmin = useIsSuperadmin();
  const token = session?.access_token;
  const { tokenRef, signedIn } = useTokenRef(token);

  const listUsers = useServerFn(iamListUsers);
  const listGroups = useServerFn(iamListGroups);
  const listRules = useServerFn(iamListModelRules);
  const listGrants = useServerFn(iamListGrants);
  const listResources = useServerFn(iamListGrantableResources);
  const getSettings = useServerFn(iamGetSettings);
  const listSso = useServerFn(iamListSsoProviders);

  const [users, setUsers] = useState<IamUserRow[] | null>(null);
  // Days a deleted account stays recoverable (Data retention → Deleted
  // accounts); 0 deletes at once. Worded into the Delete dialog.
  const [deletionWindowDays, setDeletionWindowDays] = useState(0);
  const [groups, setGroups] = useState<IamGroupRow[] | null>(null);
  const [rules, setRules] = useState<IamModelRuleRow[] | null>(null);
  const [grants, setGrants] = useState<IamGrantRow[] | null>(null);
  const [resources, setResources] = useState<IamResourceOption[] | null>(null);
  const [settings, setSettings] = useState<IamSettings | null>(null);
  const [ssoProviders, setSsoProviders] = useState<IamSsoProvider[]>([]);
  const [samlDisabledMsg, setSamlDisabledMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Not keyed on the token (R125): every session refresh reloaded the lists,
  // and a new rules list reset the model-rules draft being edited.
  const reload = useCallback(() => {
    const token = tokenRef.current;
    if (!token) return;
    setError(null);
    Promise.all([
      listUsers({ data: { access_token: token } }),
      listGroups({ data: { access_token: token } }),
      listRules({ data: { access_token: token } }),
      listGrants({ data: { access_token: token } }),
      listResources({ data: { access_token: token } }),
      getSettings({ data: { access_token: token } }),
      listSso({ data: { access_token: token } }),
    ])
      .then(([u, g, r, gr, res, st, sso]) => {
        if (!u.ok) return setError(u.error);
        if (!g.ok) return setError(g.error);
        if (!r.ok) return setError(r.error);
        if (!gr.ok) return setError(gr.error);
        if (!res.ok) return setError(res.error);
        if (!st.ok) return setError(st.error);
        setUsers(u.users);
        setDeletionWindowDays(u.deletion_window_days);
        setGroups(g.groups);
        setRules(r.rules);
        setGrants(gr.grants);
        setResources(res.resources);
        setSettings({
          allow_public_signup: st.allow_public_signup,
          sso_enabled: st.sso_enabled,
          sso_enforced: st.sso_enforced,
          model_access_default: st.model_access_default,
        });
        // SSO provider listing is non-fatal: SAML may simply not be enabled
        // on the Supabase project yet.
        if (sso.ok) {
          setSsoProviders(sso.providers);
          setSamlDisabledMsg(null);
        } else {
          setSsoProviders([]);
          setSamlDisabledMsg(sso.error);
        }
      })
      .catch((e) => setError(String(e?.message ?? e)))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, listUsers, listGroups, listRules, listGrants, listResources, getSettings, listSso]);

  useEffect(() => {
    if (!isSuperadmin || !signedIn) return;
    reload();
  }, [isSuperadmin, signedIn, reload]);

  const userById = useMemo(() => new Map((users ?? []).map((u) => [u.user_id, u])), [users]);
  const groupById = useMemo(() => new Map((groups ?? []).map((g) => [g.id, g])), [groups]);

  if (!user) return null;

  if (!isSuperadmin) {
    return (
      <div className="p-6">
        <Card className="max-w-lg mx-auto mt-12 border-destructive/40">
          <CardContent className="p-8 text-center">
            <ShieldAlert className="h-10 w-10 text-destructive mx-auto mb-3" />
            <h2 className="text-lg font-semibold mb-1">Restricted area</h2>
            <p className="text-sm text-muted-foreground mb-4">
              Identity &amp; Access Management is only available to superadmins.
            </p>
            <Link to="/dashboard" className="text-sm text-primary hover:underline">
              Go back to dashboard
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (loading || !users || !groups || !rules || !grants || !resources) {
    // A failed load leaves every list null, so the page cannot be rendered —
    // but it must still be RECOVERABLE. MEASURED: this used to show three
    // skeletons and a line of red text with no control of any kind, because
    // the Refresh button lives in the main view below, which is unreachable
    // while the gate is active. A reload was the only way out.
    if (error && !loading) {
      return (
        <div className="p-6">
          <div
            role="alert"
            className="rounded-lg border border-dashed border-destructive/40 p-8 text-center"
          >
            <p className="text-sm text-destructive">
              Identity &amp; Access Management could not be loaded — {error}.
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Every user, group, rule and grant is unchanged and still enforced; this page just
              cannot read them right now.
            </p>
            <Button variant="outline" size="sm" className="mt-3 gap-1.5" onClick={reload}>
              <RefreshCw className="h-3.5 w-3.5" /> Try again
            </Button>
          </div>
        </div>
      );
    }
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-9 w-96" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="IAM"
        description="Add people, put them in groups, and choose which models, knowledge bases and tables each can use."
        actions={
          <Button variant="outline" size="sm" onClick={reload} className="gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        }
      />

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <Tabs
        value={tab}
        onValueChange={(next) =>
          void navigate({ search: { tab: iamTabFrom(next) }, replace: true })
        }
      >
        <TabsList>
          <TabsTrigger value="users" className="gap-1.5">
            <UsersIcon className="h-3.5 w-3.5" /> Users
          </TabsTrigger>
          <TabsTrigger value="groups" className="gap-1.5">
            <UsersIcon className="h-3.5 w-3.5" /> Groups
          </TabsTrigger>
          <TabsTrigger value="access" className="gap-1.5">
            <KeyRound className="h-3.5 w-3.5" /> Access
          </TabsTrigger>
          <TabsTrigger value="attributes" className="gap-1.5">
            <Fingerprint className="h-3.5 w-3.5" /> Attributes
          </TabsTrigger>
          <TabsTrigger value="budgets" className="gap-1.5">
            <Wallet className="h-3.5 w-3.5" /> Budgets
          </TabsTrigger>
          <TabsTrigger value="sso" className="gap-1.5">
            <Building2 className="h-3.5 w-3.5" /> SSO
          </TabsTrigger>
          <TabsTrigger value="settings" className="gap-1.5">
            <Settings2 className="h-3.5 w-3.5" /> Settings
          </TabsTrigger>
        </TabsList>

        <TabsContent value="users" className="mt-4">
          <UsersTab
            token={token!}
            selfId={user.id}
            users={users}
            groups={groups}
            deletionWindowDays={deletionWindowDays}
            reload={reload}
          />
        </TabsContent>
        <TabsContent value="groups" className="mt-4">
          <GroupsTab token={token!} users={users} groups={groups} reload={reload} />
        </TabsContent>
        <TabsContent value="access" className="mt-4">
          <AccessTab
            token={token!}
            modelAccessDefault={settings?.model_access_default ?? "allow"}
            users={users}
            groups={groups}
            rules={rules}
            grants={grants}
            resources={resources}
            userById={userById}
            groupById={groupById}
            reload={reload}
          />
        </TabsContent>
        <TabsContent value="attributes" className="mt-4">
          <AttributesTab token={token!} users={users} userById={userById} />
        </TabsContent>
        <TabsContent value="budgets" className="mt-4">
          <GroupBudgetsTab groups={groups} />
        </TabsContent>
        <TabsContent value="sso" className="mt-4">
          <SsoTab
            token={token!}
            settings={settings}
            setSettings={setSettings}
            providers={ssoProviders}
            samlDisabledMsg={samlDisabledMsg}
            reload={reload}
          />
        </TabsContent>
        <TabsContent value="settings" className="mt-4">
          <SettingsTab
            token={token!}
            users={users}
            groups={groups}
            settings={settings}
            setSettings={setSettings}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ─── Users tab ───────────────────────────────────────────────────────────────

function UsersTab({
  token,
  selfId,
  users,
  groups,
  deletionWindowDays,
  reload,
}: {
  token: string;
  selfId: string;
  users: IamUserRow[];
  groups: IamGroupRow[];
  deletionWindowDays: number;
  reload: () => void;
}) {
  const createUser = useServerFn(iamCreateUser);
  const setBan = useServerFn(iamSetUserBan);
  const deleteUser = useServerFn(iamDeleteUser);
  const recoverUser = useServerFn(iamRecoverUser);
  const purgeUser = useServerFn(iamPurgeUser);
  const grantSuper = useServerFn(iamGrantSuperadmin);
  const revokeSuper = useServerFn(iamRevokeSuperadmin);
  const addMember = useServerFn(iamAddGroupMember);
  const removeMember = useServerFn(iamRemoveGroupMember);

  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [mode, setMode] = useState<"invite" | "password">("invite");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [groupsFor, setGroupsFor] = useState<IamUserRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<IamUserRow | null>(null);
  // A deleted account to delete permanently now, without waiting.
  const [purgeTarget, setPurgeTarget] = useState<IamUserRow | null>(null);
  const deletedCount = users.filter((u) => u.deleted).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.email ?? "").toLowerCase().includes(q) ||
        (u.display_name ?? "").toLowerCase().includes(q),
    );
  }, [users, search]);

  const submitAdd = async () => {
    if (!email.trim()) return toast.error("Email is required");
    if (mode === "password" && password.length < 8)
      return toast.error("Password must be at least 8 characters");
    setBusy(true);
    try {
      const res = await createUser({
        data: {
          access_token: token,
          email: email.trim(),
          display_name: displayName.trim() || undefined,
          password: mode === "password" ? password : undefined,
        },
      });
      if (!res.ok) return toast.error(res.error);
      toast.success(
        res.invited ? `Invitation sent to ${email.trim()}` : `Account created for ${email.trim()}`,
      );
      setAddOpen(false);
      setEmail("");
      setDisplayName("");
      setPassword("");
      reload();
    } catch (e) {
      reportFailure("create the user", e);
    } finally {
      setBusy(false);
    }
  };

  const act = async (
    fn: () => Promise<{ ok: boolean; error?: string; notice?: string }>,
    okMsg: string,
  ) => {
    const res = await fn();
    if (!res.ok) return toast.error(res.error ?? "Action failed");
    // A notice is what the change did not settle, such as no free seat.
    toast.success(okMsg, res.notice ? { description: res.notice, duration: 10_000 } : undefined);
    invalidateIamState();
    reload();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          aria-label="Search by email or name"
          placeholder="Search by email or name…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <Button size="sm" className="gap-1.5" onClick={() => setAddOpen(true)}>
          <UserPlus className="h-3.5 w-3.5" /> Add user
        </Button>
      </div>
      {deletedCount > 0 ? (
        <p className="text-xs text-muted-foreground">
          {deletedCount} deleted {deletedCount === 1 ? "account stays" : "accounts stay"} here until{" "}
          {deletedCount === 1 ? "its" : "their"} recovery date, then{" "}
          {deletedCount === 1 ? "is" : "are"} permanently deleted. Recover one from its ⋯ menu.
        </p>
      ) : null}

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Groups</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last sign-in</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((u) => (
                <TableRow key={u.user_id}>
                  <TableCell>
                    <div className="flex items-center gap-2.5">
                      {/* Initials chip: rows become scannable by shape and
                          letter, not by reading every address. */}
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-semibold uppercase text-primary ring-1 ring-inset ring-primary/15">
                        {(u.display_name || u.email || "?").slice(0, 2)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-medium">{u.email ?? "—"}</div>
                        {/* Profiles default display_name to the email; repeating
                            it as a subtitle is noise, so only a real name shows. */}
                        {u.display_name && u.display_name !== u.email ? (
                          <div className="truncate text-xs text-muted-foreground">
                            {u.display_name}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {u.group_ids.length === 0 ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : (
                        u.group_ids.map((gid) => (
                          <Badge key={gid} variant="secondary" className="text-[10px]">
                            {groups.find((g) => g.id === gid)?.name ?? "?"}
                          </Badge>
                        ))
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    {u.deleted ? (
                      // Deleted but recoverable: what happened and when it ends,
                      // in place of the badges below (its ban is the deletion's).
                      <div className="space-y-0.5">
                        <Badge variant="destructive" className="text-[10px]">
                          Deleted
                        </Badge>
                        <div className="text-[11px] leading-snug text-muted-foreground">
                          {format(new Date(u.deleted.deleted_at), "d MMM yyyy")} by{" "}
                          {u.deleted.by_self ? "themselves" : (u.deleted.by_email ?? "an admin")}.
                          <br />
                          Recoverable until{" "}
                          {format(new Date(u.deleted.purge_after), "d MMM yyyy, HH:mm")}
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {u.is_superadmin ? (
                          <Badge className="gap-1 bg-primary/15 text-primary border-primary/30 text-[10px]">
                            <ShieldCheck className="h-3 w-3" /> Superadmin
                          </Badge>
                        ) : null}
                        {u.banned ? (
                          <Badge variant="destructive" className="text-[10px]">
                            Banned
                          </Badge>
                        ) : null}
                        {u.invite_pending ? (
                          <Badge variant="outline" className="text-[10px]">
                            Invite pending
                          </Badge>
                        ) : null}
                        {/* Seat licensing (Admin → Licence): the root admin is free. */}
                        {u.seat === "root" ? (
                          <Badge
                            variant="outline"
                            className="text-[10px]"
                            title="Free, never a seat"
                          >
                            Root admin
                          </Badge>
                        ) : u.seat === "held" ? (
                          <Badge variant="outline" className="text-[10px]">
                            Seat
                          </Badge>
                        ) : u.seat === "none" && !u.banned ? (
                          <Badge
                            variant="outline"
                            className="text-[10px] text-muted-foreground"
                            title="Takes a seat at their next sign-in, if one is free"
                          >
                            No seat
                          </Badge>
                        ) : null}
                        {!u.is_superadmin && !u.banned && !u.invite_pending ? (
                          <span className="text-xs text-muted-foreground">Active</span>
                        ) : null}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {u.last_sign_in_at
                      ? formatDistanceToNow(new Date(u.last_sign_in_at), { addSuffix: true })
                      : "never"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {u.created_at ? format(new Date(u.created_at), "d MMM yyyy") : "—"}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          aria-label={`Actions for ${u.display_name || u.email}`}
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0"
                        >
                          ⋯
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        {u.deleted ? (
                          // A deleted account offers only these two: anything
                          // else would act on an account that is not in use.
                          <>
                            <DropdownMenuItem
                              onClick={() =>
                                act(
                                  () =>
                                    recoverUser({
                                      data: { access_token: token, user_id: u.user_id },
                                    }),
                                  `${u.email ?? "Account"} recovered. Same email and password work again.`,
                                )
                              }
                            >
                              <RotateCcw className="h-3.5 w-3.5 mr-2" /> Recover account
                            </DropdownMenuItem>
                            {u.user_id !== selfId ? (
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => setPurgeTarget(u)}
                              >
                                <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete permanently now
                              </DropdownMenuItem>
                            ) : null}
                          </>
                        ) : (
                          <>
                            <DropdownMenuItem onClick={() => setGroupsFor(u)}>
                              Manage groups
                            </DropdownMenuItem>
                            {u.is_superadmin ? (
                              <DropdownMenuItem
                                onClick={() =>
                                  act(
                                    () =>
                                      revokeSuper({
                                        data: { access_token: token, user_id: u.user_id },
                                      }),
                                    "Superadmin revoked",
                                  )
                                }
                              >
                                Revoke superadmin
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                onClick={() =>
                                  act(
                                    () =>
                                      grantSuper({
                                        data: { access_token: token, user_id: u.user_id },
                                      }),
                                    "Superadmin granted",
                                  )
                                }
                              >
                                Make superadmin
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            {u.user_id !== selfId ? (
                              <>
                                <DropdownMenuItem
                                  onClick={() =>
                                    act(
                                      () =>
                                        setBan({
                                          data: {
                                            access_token: token,
                                            user_id: u.user_id,
                                            banned: !u.banned,
                                          },
                                        }),
                                      u.banned ? "User unbanned" : "User banned",
                                    )
                                  }
                                >
                                  <Ban className="h-3.5 w-3.5 mr-2" />
                                  {u.banned ? "Unban user" : "Ban user"}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  className="text-destructive focus:text-destructive"
                                  onClick={() => setDeleteTarget(u)}
                                >
                                  <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete user
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Add user dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add user</DialogTitle>
            <DialogDescription>
              Invite by email (they set their own password) or create the account with a temporary
              password you share with them.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant={mode === "invite" ? "default" : "outline"}
                aria-pressed={mode === "invite"}
                onClick={() => setMode("invite")}
              >
                Invite by email
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === "password" ? "default" : "outline"}
                aria-pressed={mode === "password"}
                onClick={() => setMode("password")}
              >
                Set a password
              </Button>
            </div>
            <div className="space-y-2">
              <Label htmlFor="iam-email">Email</Label>
              <Input
                id="iam-email"
                type="email"
                placeholder="person@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="iam-name">Display name (optional)</Label>
              <Input
                id="iam-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </div>
            {mode === "password" ? (
              <div className="space-y-2">
                <Label htmlFor="iam-pass">Temporary password</Label>
                <div className="flex gap-2">
                  <Input
                    id="iam-pass"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="font-mono"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setPassword(generatePassword());
                      setCopied(false);
                    }}
                  >
                    Generate
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!password}
                    aria-label={copied ? "Password copied" : "Copy the password"}
                    onClick={() => {
                      void navigator.clipboard.writeText(password);
                      setCopied(true);
                    }}
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Share this with the user out of band — it is not emailed.
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                The invitation email is sent by your Supabase project's auth mailer.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitAdd} disabled={busy}>
              {mode === "invite" ? "Send invite" : "Create account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manage groups dialog */}
      <Dialog open={!!groupsFor} onOpenChange={(o) => !o && setGroupsFor(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Groups for {groupsFor?.email}</DialogTitle>
            <DialogDescription>Toggle membership; changes apply immediately.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {groups.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No groups yet — create one in the Groups tab.
              </p>
            ) : (
              groups.map((g) => {
                const member = groupsFor?.group_ids.includes(g.id) ?? false;
                return (
                  <label key={g.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={member}
                      onCheckedChange={async (checked) => {
                        if (!groupsFor) return;
                        const fn = checked ? addMember : removeMember;
                        const res = await fn({
                          data: {
                            access_token: token,
                            group_id: g.id,
                            user_id: groupsFor.user_id,
                          },
                        });
                        if (!res.ok) return toast.error(res.error);
                        setGroupsFor({
                          ...groupsFor,
                          group_ids: checked
                            ? [...groupsFor.group_ids, g.id]
                            : groupsFor.group_ids.filter((id) => id !== g.id),
                        });
                        invalidateIamState();
                        reload();
                      }}
                    />
                    {g.name}
                  </label>
                );
              })
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deletionWindowDays > 0
                ? `They are signed out on every device and cannot sign in, and their keys, embeds, links and schedules stop. For ${deletionWindowDays} ${deletionWindowDays === 1 ? "day" : "days"} the account stays here as Deleted and you can recover it, with everything it owns. After that it and everything it owns (agents, swarms, knowledge bases, data tables, traces) are permanently deleted.`
                : "This permanently deletes the account and everything it owns (agents, swarms, knowledge bases, data tables, traces). This cannot be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!deleteTarget) return;
                void act(
                  () =>
                    deleteUser({ data: { access_token: token, user_id: deleteTarget.user_id } }),
                  "User deleted",
                );
                setDeleteTarget(null);
              }}
            >
              Delete user
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete a deleted account permanently now */}
      <AlertDialog open={!!purgeTarget} onOpenChange={(o) => !o && setPurgeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {purgeTarget?.email} permanently now?</AlertDialogTitle>
            <AlertDialogDescription>
              It could be recovered until{" "}
              {purgeTarget?.deleted
                ? format(new Date(purgeTarget.deleted.purge_after), "d MMM yyyy")
                : "its recovery date"}
              . Deleting it now removes the account and everything it owns (agents, swarms,
              knowledge bases, data tables, traces) at once, and it can no longer be recovered.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!purgeTarget) return;
                void act(
                  () => purgeUser({ data: { access_token: token, user_id: purgeTarget.user_id } }),
                  "Account permanently deleted",
                );
                setPurgeTarget(null);
              }}
            >
              Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ─── Groups tab ──────────────────────────────────────────────────────────────

function GroupsTab({
  token,
  users,
  groups,
  reload,
}: {
  token: string;
  users: IamUserRow[];
  groups: IamGroupRow[];
  reload: () => void;
}) {
  const createGroup = useServerFn(iamCreateGroup);
  const updateGroup = useServerFn(iamUpdateGroup);
  const deleteGroup = useServerFn(iamDeleteGroup);
  const addMember = useServerFn(iamAddGroupMember);
  const removeMember = useServerFn(iamRemoveGroupMember);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [openGroup, setOpenGroup] = useState<IamGroupRow | null>(null);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [addUserId, setAddUserId] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Keep the sheet in sync with reloaded data.
  useEffect(() => {
    if (!openGroup) return;
    const fresh = groups.find((g) => g.id === openGroup.id);
    if (fresh && fresh !== openGroup) setOpenGroup(fresh);
  }, [groups, openGroup]);

  const openSheet = (g: IamGroupRow) => {
    setOpenGroup(g);
    setEditName(g.name);
    setEditDesc(g.description ?? "");
    setAddUserId("");
  };

  const nonMembers = useMemo(
    () => users.filter((u) => !(openGroup?.member_user_ids ?? []).includes(u.user_id)),
    [users, openGroup],
  );

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" className="gap-1.5" onClick={() => setCreateOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Create group
        </Button>
      </div>

      {groups.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-muted-foreground">
            No groups yet. Groups let you manage model access and resource shares for many users at
            once.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map((g) => (
            <Card
              key={g.id}
              className="cursor-pointer transition hover:border-primary/40"
              {...clickable(() => openSheet(g), `Group ${g.name}`)}
            >
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{g.name}</CardTitle>
                {g.description ? <CardDescription>{g.description}</CardDescription> : null}
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted-foreground">
                  {g.member_user_ids.length} member{g.member_user_ids.length === 1 ? "" : "s"}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create group */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Create group</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Name</Label>
              <Input
                aria-label="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="eng"
              />
            </div>
            <div className="space-y-2">
              <Label>Description (optional)</Label>
              <Textarea
                aria-label="Description (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (!name.trim()) return toast.error("Name is required");
                const res = await createGroup({
                  data: {
                    access_token: token,
                    name: name.trim(),
                    description: description.trim() || undefined,
                  },
                });
                if (!res.ok) return toast.error(res.error);
                toast.success("Group created");
                setCreateOpen(false);
                setName("");
                setDescription("");
                reload();
              }}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Group detail sheet */}
      <Sheet open={!!openGroup} onOpenChange={(o) => !o && setOpenGroup(null)}>
        <SheetContent className="sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{openGroup?.name}</SheetTitle>
            <SheetDescription>Manage this group's details and members.</SheetDescription>
          </SheetHeader>
          {openGroup ? (
            <div className="mt-6 space-y-6">
              <div className="space-y-2">
                <Label>Name</Label>
                <Input
                  aria-label="Name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                />
                <Label>Description</Label>
                <Textarea
                  aria-label="Description"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  rows={2}
                />
                <Button
                  size="sm"
                  onClick={async () => {
                    const res = await updateGroup({
                      data: {
                        access_token: token,
                        group_id: openGroup.id,
                        name: editName.trim(),
                        description: editDesc.trim() || undefined,
                      },
                    });
                    if (!res.ok) return toast.error(res.error);
                    toast.success("Group updated");
                    reload();
                  }}
                >
                  Save changes
                </Button>
              </div>

              <div className="space-y-2">
                <Label>Members ({openGroup.member_user_ids.length})</Label>
                <div className="space-y-1.5">
                  {openGroup.member_user_ids.map((uid) => {
                    const u = users.find((x) => x.user_id === uid);
                    return (
                      <div
                        key={uid}
                        className="flex items-center justify-between rounded-md border border-border/60 px-3 py-1.5 text-sm"
                      >
                        <span className="truncate">{u?.email ?? uid}</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                          aria-label={`Remove ${u?.email ?? uid} from the group`}
                          title="Remove"
                          onClick={async () => {
                            const res = await removeMember({
                              data: {
                                access_token: token,
                                group_id: openGroup.id,
                                user_id: uid,
                              },
                            });
                            if (!res.ok) return toast.error(res.error);
                            invalidateIamState();
                            reload();
                          }}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <Select value={addUserId} onValueChange={setAddUserId}>
                    <SelectTrigger aria-label="Member to add" className="flex-1">
                      <SelectValue placeholder="Add a member…" />
                    </SelectTrigger>
                    <SelectContent>
                      {nonMembers.map((u) => (
                        <SelectItem key={u.user_id} value={u.user_id}>
                          {u.email ?? u.user_id}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    disabled={!addUserId}
                    onClick={async () => {
                      const res = await addMember({
                        data: {
                          access_token: token,
                          group_id: openGroup.id,
                          user_id: addUserId,
                        },
                      });
                      if (!res.ok) return toast.error(res.error);
                      setAddUserId("");
                      invalidateIamState();
                      reload();
                    }}
                  >
                    Add
                  </Button>
                </div>
              </div>

              <div className="border-t border-border/60 pt-4">
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1.5" /> Delete group
                </Button>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete group "{openGroup?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Members keep their accounts; any model rules and resource shares attached to this
              group are removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!openGroup) return;
                const res = await deleteGroup({
                  data: { access_token: token, group_id: openGroup.id },
                });
                if (!res.ok) return toast.error(res.error);
                toast.success("Group deleted");
                setConfirmDelete(false);
                setOpenGroup(null);
                invalidateIamState();
                reload();
              }}
            >
              Delete group
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ─── Access tab ──────────────────────────────────────────────────────────────

const PROVIDER_IDS = Object.keys(PROVIDER_LABELS) as ProviderId[];

function AccessTab({
  token,
  modelAccessDefault,
  users,
  groups,
  rules,
  grants,
  resources,
  userById,
  groupById,
  reload,
}: {
  token: string;
  modelAccessDefault: "allow" | "deny";
  users: IamUserRow[];
  groups: IamGroupRow[];
  rules: IamModelRuleRow[];
  grants: IamGrantRow[];
  resources: IamResourceOption[];
  userById: Map<string, IamUserRow>;
  groupById: Map<string, IamGroupRow>;
  reload: () => void;
}) {
  const setRulesFn = useServerFn(iamSetModelRules);
  const createGrant = useServerFn(iamCreateGrant);
  const deleteGrant = useServerFn(iamDeleteGrant);
  const listAttributesFn = useServerFn(iamListUserAttributes);

  // Model rules editor state
  const [principalType, setPrincipalType] = useState<"group" | "user">("group");
  const [principalId, setPrincipalId] = useState("");
  const [draft, setDraft] = useState<{ provider: string; model_pattern: string }[]>([]);
  const [newProvider, setNewProvider] = useState<string>("openrouter");
  const [newPattern, setNewPattern] = useState("*");
  const [dirty, setDirty] = useState(false);

  // The draft starts from what is saved for the chosen principal, and starts
  // again only when that changes (another principal, or its rules saved).
  // Keyed on the whole rules list, any reload of the page (a share created,
  // the session refreshed) threw away rules added but not yet saved.
  const savedRules = useMemo(
    () =>
      JSON.stringify(
        rules
          .filter((r) => r.principal_type === principalType && r.principal_id === principalId)
          .map((r) => ({ provider: r.provider, model_pattern: r.model_pattern })),
      ),
    [rules, principalType, principalId],
  );
  useEffect(() => {
    if (!principalId) {
      setDraft([]);
      setDirty(false);
      return;
    }
    setDraft(JSON.parse(savedRules) as { provider: string; model_pattern: string }[]);
    setDirty(false);
  }, [principalType, principalId, savedRules]);

  // Share builder state: pick the resource TYPE first, then the resource —
  // one flat dropdown across every KB/table/secret/dashboard gets unwieldy.
  type ShareResourceType =
    | "knowledge_base"
    | "data_table"
    | "secret"
    | "bi_dashboard"
    | "semantic_model"
    | "catalog_source"
    | "integration"
    | "provider_credential"
    | "warehouse_connection"
    | "saas_connection"
    | "ai_analyst"
    | "lakehouse_schema"
    | "ml_model"
    | "ontology"
    | "schema_registry";
  const [shareResourceType, setShareResourceType] = useState<ShareResourceType>("knowledge_base");
  const [shareResourceId, setShareResourceId] = useState("");
  const [sharePrincipalType, setSharePrincipalType] = useState<"group" | "user">("group");
  const [sharePrincipalId, setSharePrincipalId] = useState("");
  // Optional row-level filter (BI dashboards only).
  const [shareFilterColumn, setShareFilterColumn] = useState("");
  const [shareFilterValues, setShareFilterValues] = useState("");
  const [shareMaskColumns, setShareMaskColumns] = useState("");
  // Dashboards, datasets and semantic models all serve rows, so all three
  // accept a row filter and a column mask. Restricting one without the others
  // left a way around it. For a semantic model the filter names a DIMENSION
  // and is compiled into the governed query itself; the mask hides fields
  // (metrics or dimensions) by name.
  // An ontology share takes them too: the filter names `Type.property`
  // (Customer.region) and the mask names properties (Customer.email).
  const shareIsDashboard =
    shareResourceType === "bi_dashboard" ||
    shareResourceType === "data_table" ||
    shareResourceType === "semantic_model" ||
    shareResourceType === "ontology";

  // The attribute keys set on the Attributes tab, offered as {{user.<key>}}
  // values (R496): the token was typed from memory, and a misspelt key is a
  // grant that refuses every query its grantees make. Loaded when the row
  // filter first appears; the tab remounts on return, so new keys show.
  const [attributeTokens, setAttributeTokens] = useState<TemplateToken[] | null>(null);
  useEffect(() => {
    if (!shareIsDashboard || attributeTokens) return;
    let alive = true;
    listAttributesFn({ data: { access_token: token } })
      .then((res) => {
        if (alive && "attributes" in res) setAttributeTokens(attributeFilterTokens(res.attributes));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [shareIsDashboard, attributeTokens, listAttributesFn, token]);
  const shareTypeOptions: { value: ShareResourceType; label: string }[] = [
    { value: "knowledge_base", label: "📚 Knowledge base" },
    { value: "data_table", label: "🗃 SQL data table" },
    { value: "secret", label: "🔑 Secret" },
    { value: "bi_dashboard", label: "📊 BI dashboard" },
    { value: "semantic_model", label: "🧮 Semantic model" },
    { value: "catalog_source", label: "🗂 Data catalog source" },
    { value: "integration", label: "🤖 LLM key (Integrations page)" },
    { value: "provider_credential", label: "☁️ LLM credential (Bedrock/Vertex/Azure/OCI…)" },
    // Sharing a connection shares its USE, not its credential: the grantee's
    // queries run against the owner's warehouse, and the credential is
    // decrypted server-side and never sent anywhere.
    { value: "warehouse_connection", label: "🏢 Database / warehouse connection" },
    { value: "saas_connection", label: "🔌 App source (Sheets, Stripe, CRM…)" },
    // Sharing an analyst shares its USE, not the owner's data access: the
    // grantee's questions run as them. Their saved analyses stay their own.
    { value: "ai_analyst", label: "🧠 AI analyst" },
    { value: "lakehouse_schema", label: "🗄️ Lakehouse schema" },
    // Sharing a model shares predictions with it and its metrics; training,
    // promotion and deletion stay with the owner.
    { value: "ml_model", label: "🧪 ML model" },
    // Sharing an ontology lets the grantee explore its objects as themselves
    // (their own lakehouse access still applies), ask it questions, propose
    // changes and request actions; editing and approving stay with the owner.
    { value: "ontology", label: "🕸️ Ontology" },
    // Sharing a registry shares reading it: its schemas and versions on the
    // page, and through its API with the reader's own keys.
    { value: "schema_registry", label: "🔖 Schema registry" },
  ];
  const shareableOfType = resources.filter((r) => r.resource_type === shareResourceType);
  // A secret is usable by a grantee only toward the hosts its owner allowed
  // (R419), so the dialog says where before anyone shares it.
  const sharePicked = shareableOfType.find((r) => r.id === shareResourceId);

  const principalName = (type: string, id: string) =>
    type === "group"
      ? (groupById.get(id)?.name ?? "deleted group")
      : (userById.get(id)?.email ?? "deleted user");

  return (
    <div className="space-y-6">
      {/* Model access */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Model access</CardTitle>
          <CardDescription>
            {modelAccessDefault === "deny"
              ? "The default is deny: only superadmins can use models until a rule allows them. Rules grant an allow-list to a user or group — the allowed set is the union of their own rules and all their groups' rules."
              : "By default everyone can use every model. Add rules to a user or group to restrict them to an allow-list — their allowed set is the union of their own rules and all their groups' rules."}{" "}
            Patterns: <code className="text-xs">*</code> (all models of a provider),{" "}
            <code className="text-xs">openai/*</code> (prefix), or an exact model id. The default
            itself is set under Settings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Select
              value={principalType}
              onValueChange={(v) => {
                setPrincipalType(v as "group" | "user");
                setPrincipalId("");
              }}
            >
              <SelectTrigger aria-label="Group or user" className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="group">Group</SelectItem>
                <SelectItem value="user">User</SelectItem>
              </SelectContent>
            </Select>
            <Select value={principalId} onValueChange={setPrincipalId}>
              <SelectTrigger
                aria-label={principalType === "group" ? "Group" : "User"}
                className="w-64"
              >
                <SelectValue
                  placeholder={principalType === "group" ? "Pick a group…" : "Pick a user…"}
                />
              </SelectTrigger>
              <SelectContent>
                {principalType === "group"
                  ? groups.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))
                  : users.map((u) => (
                      <SelectItem key={u.user_id} value={u.user_id}>
                        {u.email ?? u.user_id}
                      </SelectItem>
                    ))}
              </SelectContent>
            </Select>
          </div>

          {principalId ? (
            <>
              {draft.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No rules — this {principalType} is unrestricted (unless rules apply from
                  elsewhere).
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {draft.map((r, i) => (
                    <Badge key={`${r.provider}-${r.model_pattern}-${i}`} variant="secondary">
                      {PROVIDER_LABELS[r.provider as ProviderId] ?? r.provider} ·{" "}
                      <span className="font-mono ml-1">{r.model_pattern}</span>
                      <button
                        type="button"
                        className="ml-1.5 hover:text-destructive"
                        aria-label={`Remove the rule ${r.model_pattern}`}
                        title="Remove"
                        onClick={() => {
                          setDraft(draft.filter((_, j) => j !== i));
                          setDirty(true);
                        }}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Select value={newProvider} onValueChange={setNewProvider}>
                  <SelectTrigger aria-label="Provider" className="w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PROVIDER_IDS.map((p) => (
                      <SelectItem key={p} value={p}>
                        {PROVIDER_LABELS[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  aria-label="Model pattern"
                  className="w-56 font-mono"
                  value={newPattern}
                  onChange={(e) => setNewPattern(e.target.value)}
                  placeholder="* or openai/gpt-4o-mini"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (!newPattern.trim()) return;
                    setDraft([
                      ...draft,
                      { provider: newProvider, model_pattern: newPattern.trim() },
                    ]);
                    setNewPattern("*");
                    setDirty(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" /> Add rule
                </Button>
              </div>

              <Button
                size="sm"
                disabled={!dirty}
                onClick={async () => {
                  const res = await setRulesFn({
                    data: {
                      access_token: token,
                      principal_type: principalType,
                      principal_id: principalId,
                      rules: draft,
                    },
                  });
                  if (!res.ok) return toast.error(res.error);
                  toast.success("Model rules saved");
                  invalidateIamState();
                  reload();
                }}
              >
                Save rules
              </Button>
            </>
          ) : null}
        </CardContent>
      </Card>

      {/* Resource shares */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Resource shares</CardTitle>
          <CardDescription>
            Grant access to any user's knowledge base, SQL data table, secret, BI dashboard,
            semantic model, catalog source, LLM key or credential, database / app connection, AI
            analyst, lakehouse schema, ML model, ontology or schema registry. Everything is shared{" "}
            <strong>read-only</strong>. Credentials are never exposed: secrets become usable via{" "}
            <code className="text-xs">{"{{secret:NAME}}"}</code> references, sent only to the hosts
            each secret's owner allows, and a shared connection runs as its owner — the grantee's
            queries hit the owner's warehouse, and a shared app source syncs into the owner's
            datasets.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Select
              value={shareResourceType}
              onValueChange={(v) => {
                setShareResourceType(v as ShareResourceType);
                setShareResourceId("");
              }}
            >
              <SelectTrigger aria-label="Resource type" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {shareTypeOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={shareResourceId} onValueChange={setShareResourceId}>
              <SelectTrigger aria-label="Resource to share" className="w-72">
                <SelectValue
                  placeholder={
                    shareableOfType.length === 0
                      ? "Nothing of this type to share"
                      : `Pick from ${shareableOfType.length}…`
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {shareableOfType.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                    {r.owner_user_id
                      ? ` — ${userById.get(r.owner_user_id)?.email ?? "unknown owner"}`
                      : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={sharePrincipalType}
              onValueChange={(v) => {
                setSharePrincipalType(v as "group" | "user");
                setSharePrincipalId("");
              }}
            >
              <SelectTrigger aria-label="Share with group or user" className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="group">Group</SelectItem>
                <SelectItem value="user">User</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sharePrincipalId} onValueChange={setSharePrincipalId}>
              <SelectTrigger
                aria-label={
                  sharePrincipalType === "group" ? "Group to share with" : "User to share with"
                }
                className="w-56"
              >
                <SelectValue
                  placeholder={sharePrincipalType === "group" ? "Pick a group…" : "Pick a user…"}
                />
              </SelectTrigger>
              <SelectContent>
                {sharePrincipalType === "group"
                  ? groups.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))
                  : users.map((u) => (
                      <SelectItem key={u.user_id} value={u.user_id}>
                        {u.email ?? u.user_id}
                      </SelectItem>
                    ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              disabled={!shareResourceId || !sharePrincipalId}
              onClick={async () => {
                const filterValues = shareFilterValues
                  .split(",")
                  .map((v) => v.trim())
                  .filter(Boolean);
                const row_filter =
                  shareIsDashboard && shareFilterColumn.trim() && filterValues.length > 0
                    ? { column: shareFilterColumn.trim(), values: filterValues }
                    : undefined;
                const column_mask = shareIsDashboard
                  ? shareMaskColumns
                      .split(",")
                      .map((v) => v.trim())
                      .filter(Boolean)
                  : [];
                const res = await createGrant({
                  data: {
                    access_token: token,
                    resource_type: shareResourceType,
                    resource_id: shareResourceId,
                    principal_type: sharePrincipalType,
                    principal_id: sharePrincipalId,
                    row_filter,
                    column_mask,
                  },
                });
                if (!res.ok) return toast.error(res.error);
                toast.success("Share created");
                setShareResourceId("");
                setSharePrincipalId("");
                setShareFilterColumn("");
                setShareFilterValues("");
                setShareMaskColumns("");
                reload();
              }}
            >
              Share
            </Button>
          </div>

          {sharePicked?.note ? (
            <p
              role={sharePicked.warn ? "alert" : undefined}
              className={`text-xs ${sharePicked.warn ? "text-warning" : "text-muted-foreground"}`}
            >
              {sharePicked.name}: {sharePicked.note}. Its owner sets where it may go under Secrets →
              Allowed hosts.
            </p>
          ) : null}

          {shareIsDashboard && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border bg-muted/30 px-3 py-2">
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Filter className="h-3.5 w-3.5" /> Row-level filter (optional)
              </span>
              <Input
                className="h-8 w-44 text-xs"
                aria-label="Row filter column"
                value={shareFilterColumn}
                onChange={(e) => setShareFilterColumn(e.target.value)}
                placeholder={
                  shareResourceType === "semantic_model"
                    ? "Dimension name, e.g. region"
                    : shareResourceType === "ontology"
                      ? "Type.property, e.g. Customer.region"
                      : "Column, e.g. Region"
                }
              />
              <div className="flex items-center gap-1">
                <Input
                  className="h-8 w-72 text-xs"
                  aria-label="Row filter values"
                  value={shareFilterValues}
                  onChange={(e) => setShareFilterValues(e.target.value)}
                  placeholder="Values, comma-separated — e.g. EMEA, APAC"
                />
                <TemplateInsertMenu
                  tokens={attributeTokens ?? []}
                  onPick={(v) => setShareFilterValues((cur) => addFilterValue(cur, v))}
                  label="Attribute"
                  ariaLabel="Insert an attribute into the row filter values"
                  emptyNote={
                    attributeTokens === null
                      ? "Loading attributes…"
                      : "Attributes are set per user on the Attributes tab; each key set there is listed here."
                  }
                  className="h-8"
                />
              </div>
              <span className="text-[11px] text-muted-foreground">
                The grantee only sees rows where the column matches one of these values. Pick an{" "}
                <strong>Attribute</strong> to add a value like{" "}
                <code className="font-mono">{"{{user.region}}"}</code>: it resolves to each
                viewer&apos;s own values from the Attributes tab — one grant, per-viewer rows; a
                viewer missing the attribute is refused, never unfiltered. Re-sharing with the same
                principal updates the filter.
              </span>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <EyeOff className="h-3.5 w-3.5" /> Hidden columns (optional)
              </span>
              <Input
                className="h-8 w-72 text-xs"
                aria-label="Hidden columns"
                value={shareMaskColumns}
                onChange={(e) => setShareMaskColumns(e.target.value)}
                placeholder={
                  shareResourceType === "ontology"
                    ? "Properties to hide — e.g. Customer.email, salary"
                    : "Columns to hide, comma-separated — e.g. salary, email"
                }
              />
              <span className="text-[11px] text-muted-foreground">
                Masked columns are removed server-side before results reach the grantee. A grant
                with a filter or mask disables the grantee's direct data reads entirely — they are
                served the restricted view instead.
              </span>
            </div>
          )}

          {grants.length === 0 ? (
            <p className="text-sm text-muted-foreground">No shares yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Resource</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead>Shared with</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {grants.map((g) => (
                  <TableRow key={g.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {g.resource_type === "knowledge_base" ? (
                          <BookOpen className="h-4 w-4 text-muted-foreground" />
                        ) : g.resource_type === "secret" ? (
                          <KeyRound className="h-4 w-4 text-muted-foreground" />
                        ) : g.resource_type === "bi_dashboard" ? (
                          <BarChart3 className="h-4 w-4 text-muted-foreground" />
                        ) : g.resource_type === "semantic_model" ? (
                          <Layers className="h-4 w-4 text-muted-foreground" />
                        ) : g.resource_type === "catalog_source" ? (
                          <FolderTree className="h-4 w-4 text-muted-foreground" />
                        ) : g.resource_type === "ml_model" ? (
                          <Brain className="h-4 w-4 text-muted-foreground" />
                        ) : g.resource_type === "ontology" ? (
                          <Network className="h-4 w-4 text-muted-foreground" />
                        ) : g.resource_type === "schema_registry" ? (
                          <BookMarked className="h-4 w-4 text-muted-foreground" />
                        ) : (
                          <DatabaseIcon className="h-4 w-4 text-muted-foreground" />
                        )}
                        <span className={g.resource_name ? "" : "italic text-muted-foreground"}>
                          {g.resource_name ?? "(deleted)"}
                        </span>
                      </div>
                      {g.resource_note ? (
                        <p className="mt-0.5 pl-6 text-[11px] text-muted-foreground">
                          {g.resource_note}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {g.resource_owner_id
                        ? (userById.get(g.resource_owner_id)?.email ?? "—")
                        : "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant="secondary" className="text-[10px]">
                          {g.principal_type === "group" ? "group" : "user"} ·{" "}
                          {principalName(g.principal_type, g.principal_id)}
                        </Badge>
                        {g.row_filter && (
                          <Badge
                            variant="outline"
                            className="gap-1 text-[10px] font-normal"
                            title={`Only rows where ${g.row_filter.column} is one of: ${g.row_filter.values.join(", ")}`}
                          >
                            <Filter className="h-2.5 w-2.5" />
                            {g.row_filter.column} ∈{" "}
                            {g.row_filter.values.length > 3
                              ? `${g.row_filter.values.slice(0, 3).join(", ")} +${g.row_filter.values.length - 3}`
                              : g.row_filter.values.join(", ")}
                          </Badge>
                        )}
                        {g.column_mask.length > 0 && (
                          <Badge
                            variant="outline"
                            className="gap-1 text-[10px] font-normal"
                            title={`Hidden columns: ${g.column_mask.join(", ")}`}
                          >
                            <EyeOff className="h-2.5 w-2.5" />
                            {g.column_mask.length} hidden
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                        aria-label={`Revoke the share of ${g.resource_name ?? "this item"} with ${principalName(g.principal_type, g.principal_id)}`}
                        title="Revoke"
                        onClick={async () => {
                          const res = await deleteGrant({
                            data: { access_token: token, grant_id: g.id },
                          });
                          if (!res.ok) return toast.error(res.error);
                          toast.success("Share revoked");
                          reload();
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ─── Settings tab ────────────────────────────────────────────────────────────

function SettingsTab({
  token,
  users,
  groups,
  settings,
  setSettings,
}: {
  token: string;
  users: IamUserRow[];
  groups: IamGroupRow[];
  settings: IamSettings | null;
  setSettings: (v: IamSettings) => void;
}) {
  const updateSettings = useServerFn(iamUpdateSettings);
  const superadmins = users.filter((u) => u.is_superadmin);
  const allowSignup = settings?.allow_public_signup ?? true;

  return (
    <div className="space-y-6 max-w-2xl">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Public signup</CardTitle>
          <CardDescription>
            When disabled, only invited, admin-created, or SSO-provisioned users can register — new
            self-service signups (including OAuth) are rejected at the database level.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <label className="flex items-center gap-3 text-sm">
            <Switch
              checked={allowSignup}
              onCheckedChange={async (checked) => {
                const res = await updateSettings({
                  data: { access_token: token, allow_public_signup: checked },
                });
                if (!res.ok) return toast.error(res.error);
                if (settings) setSettings({ ...settings, allow_public_signup: checked });
                toast.success(checked ? "Public signup enabled" : "Instance is now invite-only");
              }}
            />
            Allow anyone to sign up
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Default model access</CardTitle>
          <CardDescription>
            What happens for a user with <strong>no model rules</strong>. Historically they were
            unrestricted; in deny mode they can call <strong>no models at all</strong> until a rule
            in the Model access tab allow-lists them (directly or via a group). Superadmins always
            bypass deny mode, so you cannot lock yourself out. Resource access — knowledge bases,
            datasets, secrets, dashboards, connections — is unaffected: those are already owner-only
            plus explicit grants.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <label className="flex items-center gap-3 text-sm">
            <Switch
              checked={(settings?.model_access_default ?? "allow") === "deny"}
              onCheckedChange={async (checked) => {
                const mode = checked ? ("deny" as const) : ("allow" as const);
                const res = await updateSettings({
                  data: { access_token: token, model_access_default: mode },
                });
                if (!res.ok) return toast.error(res.error);
                if (settings) setSettings({ ...settings, model_access_default: mode });
                toast.success(
                  mode === "deny"
                    ? "Deny by default — users without rules can call no models"
                    : "Allow by default — users without rules are unrestricted",
                );
              }}
            />
            Deny by default (allow-list only)
          </label>
        </CardContent>
      </Card>

      <RetentionCard token={token} />

      <CredentialKeyCard token={token} />

      <CustomerKeysCard token={token} users={users} groups={groups} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Superadmins</CardTitle>
          <CardDescription>
            Manage superadmins from the Users tab. The account matching the{" "}
            <code className="text-xs">ADMIN_EMAIL</code> environment variable is always a superadmin
            and cannot be demoted.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-1.5">
          {superadmins.map((u) => (
            <div key={u.user_id} className="flex items-center gap-2 text-sm">
              <ShieldCheck className="h-4 w-4 text-primary" />
              {u.email}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * Credential encryption key — status and the re-encrypt sweep.
 *
 * Rotation is deliberately split. Swapping the secret itself is the operator's
 * job (edit the env, restart) because a self-hosted app cannot rewrite its own
 * environment, and pretending otherwise would be the kind of button that looks
 * like it worked. What software CAN do is the sweep: move every stored
 * ciphertext onto the current key, which is what this card runs and reports.
 */
function CredentialKeyCard({ token }: { token: string }) {
  const statusFn = useServerFn(getKeyEncryptionStatus);
  const rotateFn = useServerFn(reEncryptCredentials);
  const createKeyFn = useServerFn(createKmsDataKey);
  const [status, setStatus] = useState<KeyStatusPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const res = await statusFn({ data: { access_token: token } });
    if (!res.ok) {
      setError(res.error);
      setStatus(null);
      return;
    }
    setError(null);
    setStatus(res);
  }, [statusFn, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = status?.totals;
  const pending = totals ? totals.onDeploymentKey + totals.onOther + totals.legacy : 0;
  const kms = status?.kms ?? null;
  const external = kms?.external ?? null;
  const externalInUse = !!kms && kms.provider !== "env";
  const externalName = (id: string) =>
    id === "vault"
      ? "Vault Transit"
      : id === "aws"
        ? "AWS KMS"
        : id === "azure"
          ? "Azure Key Vault"
          : id === "gcp"
            ? "Cloud KMS"
            : id === "oci"
              ? "OCI Vault"
              : id.toUpperCase();

  const createKey = async () => {
    setCreating(true);
    const t = toast.loading("Creating a data key…");
    try {
      const res = await createKeyFn({ data: { access_token: token } });
      if (!res.ok) return toast.error(res.error, { id: t });
      toast.success(
        externalInUse
          ? `Data key ${res.kid} created and active after the next restart.`
          : `Data key ${res.kid} wrapped by ${externalName(res.provider)}. Set KMS_PROVIDER=${res.provider} and restart to switch.`,
        { id: t, duration: 8000 },
      );
      await load();
    } catch (e) {
      reportFailure("create the data key", e, { id: t });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Credential encryption key</CardTitle>
        <CardDescription>
          Provider keys, warehouse passwords and stored secrets are encrypted with AES-256-GCM, each
          user&apos;s under that user&apos;s own key, which this deployment key wraps (or a customer
          key, below). The deployment key comes from{" "}
          <code className="text-xs">PROVIDER_CREDS_SECRET</code> by default, or from a data key
          wrapped by an external key provider (<code className="text-xs">KMS_PROVIDER</code>) that
          never leaves it. To rotate an env secret: put the new one in{" "}
          <code className="text-xs">PROVIDER_CREDS_SECRET</code>, move the old one to{" "}
          <code className="text-xs">PROVIDER_CREDS_SECRET_OLD</code>, restart, then run the sweep
          below. Both keys decrypt in the meantime, so nothing breaks mid-rotation. New to keys?{" "}
          <Link to="/docs/keys" className="text-primary hover:underline">
            Keys &amp; encryption
          </Link>{" "}
          explains them from the beginning; none of it needs setting up.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !status ? (
          <p className="text-sm text-muted-foreground">Checking…</p>
        ) : (
          <>
            {kms ? (
              <div className="space-y-2 rounded-md border border-border/60 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">Key provider</span>
                  <Badge variant={externalInUse ? "default" : "secondary"}>
                    {externalInUse ? externalName(kms.provider) : "env (PROVIDER_CREDS_SECRET)"}
                  </Badge>
                  {kms.keyRef ? (
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                      {kms.keyRef}
                    </code>
                  ) : null}
                  {kms.ready ? (
                    <span className="text-xs text-emerald-600 dark:text-emerald-400">
                      keyring loaded
                    </span>
                  ) : (
                    <span className="text-xs text-destructive">{kms.error}</span>
                  )}
                </div>
                {kms.activeDek ? (
                  <p className="text-xs text-muted-foreground">
                    Data key <code className="font-mono">{kms.activeDek.kid}</code> wrapped by{" "}
                    {externalName(kms.activeDek.provider)}
                    {/* Its key only when it is not the configured one (a rotation
                        between keys); otherwise the ARN is already on the card. */}
                    {kms.activeDek.keyRef !== (external?.keyRef ?? kms.keyRef)
                      ? ` (${kms.activeDek.keyRef})`
                      : ""}
                    , {formatDistanceToNow(new Date(kms.activeDek.createdAt), { addSuffix: true })}
                    {kms.retiredDeks > 0
                      ? `; ${kms.retiredDeks} retired data key${kms.retiredDeks === 1 ? "" : "s"} still accepted for reading`
                      : ""}
                    {!externalInUse
                      ? ` — not in use until KMS_PROVIDER=${kms.activeDek.provider} is set and the app restarts`
                      : ""}
                    .
                  </p>
                ) : null}
                {kms.otherDeks.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {/* Kept, not retired, by a data key made for another
                        provider (R432): each reads only under its own
                        KMS_PROVIDER, which is the way back. */}
                    Also kept:{" "}
                    {kms.otherDeks.map((d, i) => (
                      <Fragment key={d.kid}>
                        {i > 0 ? "; " : ""}
                        the {externalName(d.provider)} data key{" "}
                        <code className="font-mono">{d.kid}</code>, read only with{" "}
                        <code className="font-mono">KMS_PROVIDER={d.provider}</code>
                      </Fragment>
                    ))}
                    .
                  </p>
                ) : null}
                {external ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-muted-foreground">
                      {externalName(external.id)}
                      {external.probe.facts?.some((f) => f.label === "Key")
                        ? ""
                        : ` at ${external.keyRef}`}
                      :
                    </span>
                    <span
                      className={
                        external.probe.ok
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-destructive"
                      }
                    >
                      {external.probe.detail}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={creating || !external.probe.ok}
                      onClick={() => void createKey()}
                    >
                      {creating ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {/* Rotate only this provider's own key (R431). Another
                          provider's is kept, not replaced (R432). */}
                      {kms.activeDek?.provider === external.id
                        ? `Rotate the data key in ${externalName(external.id)}`
                        : `Create a data key in ${externalName(external.id)}`}
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No external key provider configured, and none is needed: the deployment key from{" "}
                    <code className="font-mono">PROVIDER_CREDS_SECRET</code> covers everything. To
                    use one, set <code className="font-mono">KMS_KEY_REF</code> and the
                    provider&apos;s variables (Vault: <code className="font-mono">VAULT_ADDR</code>{" "}
                    and a token or Kubernetes role; AWS KMS: the key&apos;s ARN or alias, and a role
                    or <code className="font-mono">AWS_*</code> keys; Azure Key Vault: the key
                    identifier, and a managed or workload identity or{" "}
                    <code className="font-mono">AZURE_*</code> variables; Cloud KMS: the key&apos;s
                    resource name, and a service account on the metadata server or{" "}
                    <code className="font-mono">GOOGLE_APPLICATION_CREDENTIALS</code>; OCI Vault:
                    the key&apos;s OCID and{" "}
                    <code className="font-mono">OCI_KMS_CRYPTO_ENDPOINT</code>, and an instance or
                    resource principal or <code className="font-mono">OCI_CONFIG_FILE</code>),
                    restart, and the option to wrap a data key appears here.
                  </p>
                )}
                {external?.probe.facts?.length ? (
                  <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs">
                    {external.probe.facts.map((f) => (
                      <Fragment key={f.label}>
                        <dt className="text-muted-foreground">{f.label}</dt>
                        <dd className="break-all font-mono">{f.value}</dd>
                      </Fragment>
                    ))}
                  </dl>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">Deployment key</span>
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{status.current}</code>
              {status.previous.length > 0 && (
                <>
                  <span className="text-muted-foreground">· also accepting</span>
                  {status.previous.map((p) => (
                    <code key={p} className="rounded bg-muted px-1.5 py-0.5 font-mono">
                      {p}
                    </code>
                  ))}
                </>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              A fingerprint, not the key — a separate hash that identifies which key wrote a row
              without revealing anything about the key itself.
            </p>

            {totals && totals.blobs === 0 ? (
              <p className="text-sm text-muted-foreground">
                No encrypted credentials stored yet — nothing to rotate.
              </p>
            ) : (
              totals && (
                <div className="rounded-md border border-border/60 p-3 text-sm">
                  <div className="flex flex-wrap gap-x-5 gap-y-1">
                    <span>
                      <strong>{totals.blobs}</strong> encrypted value
                      {totals.blobs === 1 ? "" : "s"}
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {totals.onCurrent} on the current key
                    </span>
                    {totals.onDeploymentKey > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">
                        {totals.onDeploymentKey} on the deployment key, not yet on their
                        owner&apos;s key
                      </span>
                    )}
                    {totals.onOther > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">
                        {totals.onOther} on an older key
                      </span>
                    )}
                    {totals.legacy > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">
                        {totals.legacy} unstamped (written before key ids)
                      </span>
                    )}
                    {totals.unreadable > 0 && (
                      <span className="text-destructive">
                        {totals.unreadable} on a key this server does not hold
                      </span>
                    )}
                  </div>
                  {pending > 0 && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      These still decrypt. Sweeping moves them onto their owners&apos; keys, under
                      the current key, so the old secret can be retired.
                    </p>
                  )}
                  {totals.unreadable > 0 && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {/* They used to be counted as "older" under "These still
                          decrypt", which a provider switch made untrue (R432). */}
                      Those do not decrypt here, and a sweep leaves them as they are.
                      {totals.unreadableKids.map((kid) => {
                        const dek = kms?.otherDeks.find((d) => d.kid === kid);
                        return (
                          <Fragment key={kid}>
                            {" "}
                            <code className="font-mono">{kid}</code>
                            {dek
                              ? ` is the ${externalName(dek.provider)} data key: they read with KMS_PROVIDER=${dek.provider}.`
                              : status.userKeys.notes[kid]
                                ? ` is ${status.userKeys.notes[kid]}: enter those credentials again.`
                                : " is not a key this server has: put its secret back in PROVIDER_CREDS_SECRET_OLD, or enter those credentials again."}
                          </Fragment>
                        );
                      })}{" "}
                      Changing key providers is described in docs/KEY_MANAGEMENT.md.
                    </p>
                  )}
                </div>
              )
            )}

            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !totals || totals.blobs === 0}
                onClick={async () => {
                  setBusy(true);
                  const t = toast.loading("Re-encrypting stored credentials…");
                  // R263: this had no try at all. A rejection left the loading
                  // toast spinning and `busy` set, so the button stayed disabled
                  // under a spinner until the page was reloaded.
                  try {
                    const res = await rotateFn({ data: { access_token: token } });
                    if (!res.ok) {
                      toast.error(res.error, { id: t });
                      return;
                    }
                    const rewrapped =
                      res.userKeysRewrapped + res.customerKeysRewrapped > 0
                        ? `; re-wrapped ${res.userKeysRewrapped} user key(s) and ${res.customerKeysRewrapped} customer key(s)`
                        : "";
                    if (res.ownerFailures.length > 0) {
                      toast.error(
                        `Re-encrypted ${res.totalMigrated}${rewrapped}; ${res.ownerFailures.length} user(s) could not be moved: ${res.ownerFailures[0].error}`,
                        { id: t, duration: 12000 },
                      );
                    } else if (res.totalFailed > 0) {
                      toast.error(
                        `Re-encrypted ${res.totalMigrated}${rewrapped}; ${res.totalFailed} could not be read with any configured key — they were left untouched.`,
                        { id: t },
                      );
                    } else if (res.totalMigrated === 0 && !rewrapped) {
                      toast.success("Everything is already on the current key.", { id: t });
                    } else {
                      toast.success(`Re-encrypted ${res.totalMigrated} value(s)${rewrapped}.`, {
                        id: t,
                      });
                    }
                    await load();
                  } catch (e) {
                    reportFailure("re-encrypt the stored credentials", e, { id: t });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                )}
                Re-encrypt to current key
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void load()}>
                Refresh
              </Button>
            </div>

            <p className="text-xs text-muted-foreground">
              Safe to run at any time: values already on the current key are skipped, and anything
              that cannot be decrypted is reported and left exactly as it was rather than replaced.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ─── SSO tab ─────────────────────────────────────────────────────────────────

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="flex gap-2">
        <Input aria-label={label} readOnly value={value} className="font-mono text-xs" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={copied ? `${label} copied` : `Copy ${label}`}
          onClick={() => {
            void navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        </Button>
      </div>
    </div>
  );
}

function SsoTab({
  token,
  settings,
  setSettings,
  providers,
  samlDisabledMsg,
  reload,
}: {
  token: string;
  settings: IamSettings | null;
  setSettings: (v: IamSettings) => void;
  providers: IamSsoProvider[];
  samlDisabledMsg: string | null;
  reload: () => void;
}) {
  const updateSettings = useServerFn(iamUpdateSettings);
  const createProvider = useServerFn(iamCreateSsoProvider);
  const updateProvider = useServerFn(iamUpdateSsoProvider);
  const deleteProvider = useServerFn(iamDeleteSsoProvider);
  const linkAccounts = useServerFn(iamLinkSsoAccounts);

  const [addOpen, setAddOpen] = useState(false);
  // Accounts that signed themselves up with an address nothing proves is
  // theirs: single sign-on opens one only when an admin says so (2026-12-21).
  const [reviewTarget, setReviewTarget] = useState<IamSsoProvider | null>(null);
  const [reviewPicks, setReviewPicks] = useState<Set<string>>(new Set());
  // AWS IAM Identity Center has steps of its own; any other SAML 2.0 provider
  // gives a metadata URL or XML (2026-12-20).
  const [kind, setKind] = useState<"aws" | "okta" | "auth0" | "other">("aws");
  const [editTarget, setEditTarget] = useState<IamSsoProvider | null>(null);
  const [editDomains, setEditDomains] = useState("");
  const [editXml, setEditXml] = useState("");
  const [metaMode, setMetaMode] = useState<"url" | "xml">("url");
  const [metadataUrl, setMetadataUrl] = useState("");
  const [metadataXml, setMetadataXml] = useState("");
  const [domainsInput, setDomainsInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<IamSsoProvider | null>(null);

  // The URL the BROWSER (and so the identity provider) reaches: PUBLIC_SUPABASE_URL
  // at runtime, else the build-time VITE_SUPABASE_URL (R464).
  const supabaseUrl = (publicConfig().supabaseUrl ?? "").replace(/\/$/, "");
  const acsUrl = `${supabaseUrl}/auth/v1/sso/saml/acs`;
  const entityId = `${supabaseUrl}/auth/v1/sso/saml/metadata`;

  const patchSettings = async (patch: Partial<IamSettings>, okMsg: string) => {
    const res = await updateSettings({ data: { access_token: token, ...patch } });
    if (!res.ok) return toast.error(res.error);
    if (settings) setSettings({ ...settings, ...patch });
    toast.success(okMsg);
  };

  const submitProvider = async () => {
    const domains = domainsInput
      .split(",")
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    if (domains.length === 0) return toast.error("Enter at least one email domain");
    const byUrl = kind !== "aws" && metaMode === "url";
    if (byUrl && !metadataUrl.trim()) return toast.error("Metadata URL is required");
    if (!byUrl && !metadataXml.trim())
      return toast.error(
        kind === "aws"
          ? "Upload the metadata file Identity Center gave you"
          : "Metadata XML is required",
      );
    setBusy(true);
    try {
      const res = await createProvider({
        data: {
          access_token: token,
          metadata_url: byUrl ? metadataUrl.trim() : undefined,
          metadata_xml: byUrl ? undefined : metadataXml.trim(),
          domains,
        },
      });
      if (!res.ok) return toast.error(res.error);
      toast.success(
        res.linked
          ? `Identity provider added. ${res.linked} ${res.linked === 1 ? "account already here signs" : "accounts already here sign"} in through it, into ${res.linked === 1 ? "its own account" : "their own accounts"}.`
          : "Identity provider added",
      );
      setAddOpen(false);
      setMetadataUrl("");
      setMetadataXml("");
      setDomainsInput("");
      reload();
    } catch (e) {
      reportFailure("add the identity provider", e);
    } finally {
      setBusy(false);
    }
  };

  const submitEdit = async () => {
    if (!editTarget) return;
    const domains = editDomains
      .split(",")
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    if (domains.length === 0) return toast.error("Enter at least one email domain");
    setBusy(true);
    try {
      const res = await updateProvider({
        data: {
          access_token: token,
          provider_id: editTarget.id,
          metadata_xml: editXml.trim() || undefined,
          domains,
        },
      });
      if (!res.ok) return toast.error(res.error);
      toast.success("Identity provider saved");
      setEditTarget(null);
      reload();
    } catch (e) {
      reportFailure("save the identity provider", e);
    } finally {
      setBusy(false);
    }
  };

  const submitReview = async () => {
    if (!reviewTarget || reviewPicks.size === 0) return;
    setBusy(true);
    try {
      const res = await linkAccounts({
        data: {
          access_token: token,
          provider_id: reviewTarget.id,
          user_ids: [...reviewPicks],
        },
      });
      if (!res.ok) return toast.error(res.error);
      toast.success(
        `${res.linked} ${res.linked === 1 ? "account" : "accounts"} linked to single sign-on`,
      );
      setReviewTarget(null);
      reload();
    } catch (e) {
      reportFailure("link the accounts", e);
    } finally {
      setBusy(false);
    }
  };

  const readMetadataFile = async (file: File | undefined, into: (xml: string) => void) => {
    if (!file) return;
    if (file.size > 1_000_000) return toast.error("That file is too large to be SAML metadata");
    const text = await file.text();
    if (!/<(\w+:)?EntityDescriptor[\s>]/.test(text))
      return toast.error("That file is not SAML metadata: it has no EntityDescriptor");
    into(text);
  };

  return (
    <div className="space-y-6 max-w-3xl">
      {samlDisabledMsg ? (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="p-4 text-sm text-amber-700 dark:text-amber-400">
            {samlDisabledMsg}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Single sign-on</CardTitle>
          <CardDescription>
            Let people sign in through your identity provider: AWS IAM Identity Center, Okta, Auth0,
            Microsoft Entra ID, Google Workspace or any SAML 2.0 provider. Each provider signs in
            the email domains you give it. An account that already exists on those domains, and
            whose address was confirmed, signs in through it into that account; the root admin keeps
            its password.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-center gap-3 text-sm">
            <Switch
              checked={settings?.sso_enabled ?? false}
              disabled={!settings}
              onCheckedChange={(checked) =>
                patchSettings(
                  { sso_enabled: checked },
                  checked ? "SSO sign-in enabled" : "SSO sign-in disabled",
                )
              }
            />
            Show "Continue with single sign-on" on the login page
          </label>
          <label className="flex items-center gap-3 text-sm">
            <Switch
              checked={settings?.sso_enforced ?? false}
              disabled={!settings || !settings.sso_enabled}
              onCheckedChange={(checked) =>
                patchSettings(
                  { sso_enforced: checked },
                  checked ? "SSO is now required for sign-in" : "Native sign-in restored",
                )
              }
            />
            <span>
              Require SSO: only single sign-on signs anyone in
              <span className="block text-xs text-muted-foreground">
                Password and social sign-in are refused, and sessions begun with them end at their
                next refresh, within the hour. The root admin keeps a password way in, at{" "}
                <code>/login?native=1</code>, for when the identity provider is down.
              </span>
            </span>
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Service provider details</CardTitle>
          <CardDescription>
            Paste these into your IdP when creating the SAML application. AWS IAM Identity Center,
            Okta and Auth0 have their steps under Add provider. Entra ID: "Reply URL" +
            "Identifier".
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <CopyField label="ACS URL (assertion consumer service)" value={acsUrl} />
          <CopyField label="Entity ID / Audience" value={entityId} />
        </CardContent>
      </Card>

      <ScimCard token={token} />

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">Identity providers</CardTitle>
              <CardDescription>
                Each provider handles sign-ins for its assigned email domains.
              </CardDescription>
            </div>
            <Button
              size="sm"
              className="gap-1.5"
              disabled={!!samlDisabledMsg}
              onClick={() => setAddOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" /> Add provider
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {providers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No identity providers yet. Create the SAML app in your IdP first, then add its
              metadata here.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Provider</TableHead>
                  <TableHead>Email domains</TableHead>
                  <TableHead>Added</TableHead>
                  <TableHead className="w-20" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {providers.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-muted-foreground" />
                        <span className="max-w-72 truncate font-mono text-xs">
                          {p.metadata_url ?? p.entity_id ?? p.id}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {p.domains.map((d) => (
                          <Badge key={d} variant="secondary" className="text-[10px]">
                            {d}
                          </Badge>
                        ))}
                      </div>
                      {p.unlinked_total > 0 ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          {p.unlinked_total === 1
                            ? "1 account not linked"
                            : `${p.unlinked_total} accounts not linked`}
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 text-xs"
                            aria-label={`Review the accounts not linked for ${p.domains.join(", ")}`}
                            onClick={() => {
                              setReviewTarget(p);
                              setReviewPicks(new Set());
                            }}
                          >
                            Review
                          </Button>
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {p.created_at ? format(new Date(p.created_at), "d MMM yyyy") : "—"}
                    </TableCell>
                    <TableCell className="flex gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground"
                        aria-label={
                          p.domains.length
                            ? `Edit the identity provider for ${p.domains.join(", ")}`
                            : "Edit this identity provider"
                        }
                        title="Edit"
                        onClick={() => {
                          setEditTarget(p);
                          setEditDomains(p.domains.join(", "));
                          setEditXml("");
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                        aria-label={
                          p.domains.length
                            ? `Remove the identity provider for ${p.domains.join(", ")}`
                            : "Remove this identity provider"
                        }
                        title="Remove"
                        onClick={() => setDeleteTarget(p)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Accounts whose address nobody has proven */}
      <Dialog open={!!reviewTarget} onOpenChange={(open) => !open && setReviewTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Accounts not linked to single sign-on</DialogTitle>
            <DialogDescription>
              These accounts signed themselves up with an address on{" "}
              {reviewTarget?.domains.join(", ")}, and nothing shows the address is theirs. Until you
              link one, single sign-on with its address is refused.
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-[45vh] divide-y overflow-y-auto rounded-md border">
            {(reviewTarget?.unlinked ?? []).map((u) => (
              <li key={u.id}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm">
                  <Checkbox
                    className="mt-0.5"
                    checked={reviewPicks.has(u.id)}
                    onCheckedChange={(on) =>
                      setReviewPicks((prev) => {
                        const next = new Set(prev);
                        if (on === true) next.add(u.id);
                        else next.delete(u.id);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0">
                    <span className="block truncate">{u.email}</span>
                    <span className="block text-xs text-muted-foreground">
                      {u.created_at
                        ? `Signed up ${format(new Date(u.created_at), "d MMM yyyy")}`
                        : "Signed up"}
                      {u.last_sign_in_at
                        ? `, last signed in ${format(new Date(u.last_sign_in_at), "d MMM yyyy")}`
                        : ", never signed in"}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {reviewTarget && reviewTarget.unlinked_total > reviewTarget.unlinked.length ? (
            <p className="text-xs text-muted-foreground">
              The first {reviewTarget.unlinked.length} of {reviewTarget.unlinked_total}. Link these
              to see the rest.
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            Link only an account you know belongs to that person: whoever signed it up keeps its
            password. Delete any other in the Users tab, then permanently: a deleted account holds
            its address until then, and only after that can the address&apos;s owner sign in.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReviewTarget(null)}>
              Cancel
            </Button>
            <Button onClick={submitReview} disabled={busy || reviewPicks.size === 0}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {reviewPicks.size > 1 ? `Link ${reviewPicks.size} accounts` : "Link account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add provider dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add identity provider</DialogTitle>
            <DialogDescription>
              Make a SAML 2.0 application for this install in your identity provider, then give its
              metadata here.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
            <div
              className="grid grid-cols-2 gap-2"
              role="radiogroup"
              aria-label="Identity provider"
            >
              {(
                [
                  ["aws", "AWS IAM Identity Center"],
                  ["okta", "Okta"],
                  ["auth0", "Auth0"],
                  ["other", "Entra ID, Google or another"],
                ] as const
              ).map(([id, name]) => (
                <Button
                  key={id}
                  type="button"
                  size="sm"
                  role="radio"
                  aria-checked={kind === id}
                  variant={kind === id ? "default" : "outline"}
                  className="h-auto whitespace-normal py-2"
                  onClick={() => setKind(id)}
                >
                  {name}
                </Button>
              ))}
            </div>
            {kind === "aws" ? (
              <div className="space-y-3 text-sm">
                <ol className="list-decimal space-y-1.5 pl-5 text-muted-foreground">
                  {identityCenterSteps(acsUrl, entityId).map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <CopyField label="Application ACS URL" value={acsUrl} />
                <CopyField label="Application SAML audience" value={entityId} />
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>User attribute in the application</TableHead>
                      <TableHead>Maps to this value</TableHead>
                      <TableHead>Format</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {IDENTITY_CENTER_ATTRIBUTES.map((a) => (
                      <TableRow key={a.attribute}>
                        <TableCell className="font-mono text-xs">{a.attribute}</TableCell>
                        <TableCell className="font-mono text-xs">{a.value}</TableCell>
                        <TableCell className="font-mono text-xs">{a.format}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <p className="text-xs text-muted-foreground">
                  Identity Center sends no SCIM to applications: people are made here the first time
                  they sign in, and someone who leaves is deactivated here (Users), as well as
                  unassigned there. Seats are taken at first sign-in.
                </p>
                <div className="space-y-2">
                  <Label htmlFor="sso-aws-metadata">IAM Identity Center SAML metadata file</Label>
                  <Input
                    id="sso-aws-metadata"
                    type="file"
                    accept=".xml,application/xml,text/xml"
                    onChange={(e) => void readMetadataFile(e.target.files?.[0], setMetadataXml)}
                  />
                  {metadataXml ? (
                    <p className="text-xs text-muted-foreground">
                      Read: {metadataXml.length.toLocaleString()} characters of metadata.
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}
            {kind === "okta" ? (
              <div className="space-y-3 text-sm">
                <ol className="list-decimal space-y-1.5 pl-5 text-muted-foreground">
                  {oktaSteps(acsUrl, entityId).map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <CopyField label="Single sign-on URL" value={acsUrl} />
                <CopyField label="Audience URI (SP Entity ID)" value={entityId} />
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Attribute statement: Name</TableHead>
                      <TableHead>Expression</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {OKTA_ATTRIBUTES.map((a) => (
                      <TableRow key={a.name}>
                        <TableCell className="font-mono text-xs">{a.name}</TableCell>
                        <TableCell className="font-mono text-xs">{a.expression}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <p className="text-xs text-muted-foreground">
                  Okta can also create, update and deactivate people here, and push groups: that is
                  Provisioning (SCIM), on this page.{" "}
                  <Link
                    to="/docs/iam/okta"
                    target="_blank"
                    className="text-primary underline underline-offset-2"
                  >
                    The Okta guide
                  </Link>{" "}
                  shows every screen.
                </p>
              </div>
            ) : null}
            {kind === "auth0" ? (
              <div className="space-y-3 text-sm">
                <ol className="list-decimal space-y-1.5 pl-5 text-muted-foreground">
                  {auth0Steps(acsUrl).map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <CopyField label="Application Callback URL" value={acsUrl} />
                <p className="text-xs text-muted-foreground">
                  Auth0 sends no SCIM to applications: people are made here the first time they sign
                  in, and someone who leaves is blocked there and deactivated here (Users).{" "}
                  <Link
                    to="/docs/iam/auth0"
                    target="_blank"
                    className="text-primary underline underline-offset-2"
                  >
                    The Auth0 guide
                  </Link>{" "}
                  shows every screen.
                </p>
              </div>
            ) : null}
            {kind === "other" ? (
              <p className="text-sm text-muted-foreground">
                Use the service provider details above, and have the provider send the email address
                as the Name ID (format emailAddress) or as an email attribute. Entra ID: the "App
                Federation Metadata Url". Google Workspace: download the IdP metadata and paste it.
                Active Directory or LDAP:{" "}
                <Link
                  to="/docs/iam/active-directory"
                  target="_blank"
                  className="text-primary underline underline-offset-2"
                >
                  put a SAML provider in front of it
                </Link>
                .
              </p>
            ) : null}
            <div className={kind === "aws" ? "hidden" : "flex gap-2"}>
              <Button
                type="button"
                size="sm"
                variant={metaMode === "url" ? "default" : "outline"}
                aria-pressed={metaMode === "url"}
                onClick={() => setMetaMode("url")}
              >
                Metadata URL
              </Button>
              <Button
                type="button"
                size="sm"
                variant={metaMode === "xml" ? "default" : "outline"}
                aria-pressed={metaMode === "xml"}
                onClick={() => setMetaMode("xml")}
              >
                Paste metadata XML
              </Button>
            </div>
            {kind === "aws" ? null : metaMode === "url" ? (
              <div className="space-y-2">
                <Label>Metadata URL</Label>
                <Input
                  aria-label="Metadata URL"
                  value={metadataUrl}
                  onChange={(e) => setMetadataUrl(e.target.value)}
                  placeholder={
                    kind === "auth0"
                      ? "https://your-tenant.eu.auth0.com/samlp/metadata/client-id"
                      : "https://your-org.okta.com/app/xxxx/sso/saml/metadata"
                  }
                  className="font-mono text-xs"
                />
              </div>
            ) : (
              <div className="space-y-2">
                <Label>Metadata XML</Label>
                <Textarea
                  aria-label="Metadata XML"
                  value={metadataXml}
                  onChange={(e) => setMetadataXml(e.target.value)}
                  rows={6}
                  placeholder="<EntityDescriptor …>"
                  className="font-mono text-xs"
                />
              </div>
            )}
            <div className="space-y-2">
              <Label>Email domains (comma-separated)</Label>
              <Input
                aria-label="Email domains (comma-separated)"
                value={domainsInput}
                onChange={(e) => setDomainsInput(e.target.value)}
                placeholder="company.com, subsidiary.io"
              />
              <p className="text-xs text-muted-foreground">
                Users whose work email matches one of these domains are routed to this IdP.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitProvider} disabled={busy}>
              Add provider
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit provider */}
      <Dialog open={!!editTarget} onOpenChange={(o) => !o && setEditTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit identity provider</DialogTitle>
            <DialogDescription>
              Change the email domains it signs in, or give it new metadata when its signing
              certificate changes. Accounts already on a new domain sign in through it into their
              own accounts.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="sso-edit-domains">Email domains (comma-separated)</Label>
              <Input
                id="sso-edit-domains"
                value={editDomains}
                onChange={(e) => setEditDomains(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="sso-edit-metadata">New metadata file (optional)</Label>
              <Input
                id="sso-edit-metadata"
                type="file"
                accept=".xml,application/xml,text/xml"
                onChange={(e) => void readMetadataFile(e.target.files?.[0], setEditXml)}
              />
              {editXml ? (
                <p className="text-xs text-muted-foreground">
                  Read: {editXml.length.toLocaleString()} characters of metadata.
                </p>
              ) : null}
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button onClick={submitEdit} disabled={busy}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete provider confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this identity provider?</AlertDialogTitle>
            <AlertDialogDescription>
              Users from {deleteTarget?.domains.join(", ") || "its domains"} will no longer be able
              to sign in via SSO. Their accounts are not deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleteTarget) return;
                const res = await deleteProvider({
                  data: { access_token: token, provider_id: deleteTarget.id },
                });
                if (!res.ok) return toast.error(res.error);
                toast.success("Identity provider removed");
                setDeleteTarget(null);
                reload();
              }}
            >
              Remove provider
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ─── Attributes tab ──────────────────────────────────────────────────────────
//
// Key/values pairs pinned on a user, referenced from share grants as
// {{user.<key>}} — one grant rule, per-viewer rows. Admin-written only; the
// enforcement path (semantic queries) REFUSES when a referenced attribute is
// missing, so setting these is what makes an attribute-scoped share usable.

type AttributeRow = { user_id: string; key: string; values: string[]; updated_at: string };

function AttributesTab({
  token,
  users,
  userById,
}: {
  token: string;
  users: IamUserRow[];
  userById: Map<string, IamUserRow>;
}) {
  const listFn = useServerFn(iamListUserAttributes);
  const setFn = useServerFn(iamSetUserAttribute);
  const deleteFn = useServerFn(iamDeleteUserAttribute);

  const [rows, setRows] = useState<AttributeRow[] | null>(null);
  const [userId, setUserId] = useState("");
  const [key, setKey] = useState("");
  const [values, setValues] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await listFn({ data: { access_token: token } });
    if ("attributes" in res) setRows(res.attributes);
    else toast.error(res.error);
  }, [listFn, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    const list = values
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!userId) return toast.error("Pick a user");
    if (!key.trim()) return toast.error("Attribute key is required");
    if (list.length === 0) return toast.error("At least one value is required");
    setBusy(true);
    try {
      const res = await setFn({
        data: { access_token: token, user_id: userId, key: key.trim(), values: list },
      });
      if ("error" in res && res.error) return toast.error(String(res.error));
      toast.success(`Set ${key.trim()} for ${userById.get(userId)?.email ?? "user"}`);
      setKey("");
      setValues("");
      await load();
    } catch (e) {
      reportFailure("set the attribute", e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (r: AttributeRow) => {
    const res = await deleteFn({
      data: { access_token: token, user_id: r.user_id, key: r.key },
    });
    if ("error" in res && res.error) return toast.error(String(res.error));
    toast.success(`Removed ${r.key}`);
    await load();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Fingerprint className="h-4 w-4 text-primary" /> User attributes
        </CardTitle>
        <CardDescription>
          Values a share grant can reference as{" "}
          <code className="font-mono text-xs">{"{{user.<key>}}"}</code> in its row filter — e.g.
          grant a group access filtered by <code className="font-mono text-xs">region</code> equals{" "}
          <code className="font-mono text-xs">{"{{user.region}}"}</code>, and every member sees only
          their own region&apos;s rows. A query whose grant references an attribute the user does
          not have is <strong>refused</strong>, never run unfiltered.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-[1.4fr_1fr_1.6fr_auto]">
          <Select value={userId || undefined} onValueChange={setUserId}>
            <SelectTrigger className="h-9" aria-label="Attribute user">
              <SelectValue placeholder="User…" />
            </SelectTrigger>
            <SelectContent>
              {users.map((u) => (
                <SelectItem key={u.user_id} value={u.user_id}>
                  {u.email ?? u.user_id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="key, e.g. region"
            aria-label="Attribute key"
            className="h-9 font-mono"
          />
          <Input
            value={values}
            onChange={(e) => setValues(e.target.value)}
            placeholder="values, comma-separated — e.g. EMEA, APAC"
            aria-label="Attribute values"
            className="h-9 font-mono"
          />
          <Button size="sm" className="h-9" onClick={save} disabled={busy}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Set
          </Button>
        </div>

        {rows === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No attributes yet. Set one above, then pick it from the <strong>Attribute</strong> menu
            on an Access share&apos;s row filter, where it goes in as{" "}
            <code className="font-mono text-xs">{"{{user.<key>}}"}</code>.
          </p>
        ) : (
          <div className="divide-y divide-border rounded-md border">
            {rows.map((r) => (
              <div
                key={`${r.user_id}-${r.key}`}
                className="flex flex-wrap items-center gap-2 px-3 py-2"
              >
                <span className="min-w-0 flex-1 truncate text-sm">
                  {userById.get(r.user_id)?.email ?? r.user_id}
                </span>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {r.key}
                </Badge>
                <span className="max-w-[40%] truncate font-mono text-xs text-muted-foreground">
                  {r.values.join(", ")}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-muted-foreground hover:text-destructive"
                  aria-label={`Remove attribute ${r.key}`}
                  onClick={() => void remove(r)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// --- SCIM provisioning tokens ---------------------------------------------

function ScimCard({ token }: { token: string }) {
  const listTokens = useServerFn(iamListScimTokens);
  const createToken = useServerFn(iamCreateScimToken);
  const revokeToken = useServerFn(iamRevokeScimToken);
  const [tokens, setTokens] = useState<IamScimToken[] | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [minted, setMinted] = useState<{ label: string; token: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<IamScimToken | null>(null);

  const baseUrl =
    typeof window === "undefined" ? "/api/scim/v2" : `${window.location.origin}/api/scim/v2`;

  const load = useCallback(async () => {
    const res = await listTokens({ data: { access_token: token } });
    if (res.ok) setTokens(res.tokens);
    else toast.error(res.error);
  }, [listTokens, token]);

  useEffect(() => {
    void load();
  }, [load]);

  // R212: the button was disabled={busy}, but Enter in the label field
  // called mint() with no check, and the label is cleared only after the
  // await. A double Enter minted two live tokens with one label, and only the
  // second secret was shown. One guard now covers the button and the key.
  const mint = useSingleFlight(async () => {
    const name = label.trim();
    if (!name) return toast.error("Give the token a label — the IdP application it is for");
    setBusy(true);
    try {
      const res = await createToken({ data: { access_token: token, label: name } });
      if (!res.ok) return toast.error(res.error);
      setMinted({ label: name, token: res.token });
      setLabel("");
      void load();
    } catch (e) {
      reportFailure("create the provisioning token", e);
    } finally {
      setBusy(false);
    }
  });

  const revoke = async (t: IamScimToken) => {
    const res = await revokeToken({ data: { access_token: token, token_id: t.id } });
    if (!res.ok) return toast.error(res.error);
    toast.success(`Token "${t.label}" revoked`);
    setRevokeTarget(null);
    void load();
  };

  const live = (tokens ?? []).filter((t) => !t.revoked_at);
  const revoked = (tokens ?? []).filter((t) => t.revoked_at);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Provisioning (SCIM)</CardTitle>
        <CardDescription>
          Let the identity provider create users before they sign in, deactivate them when they
          leave, and keep groups in step. Okta and Microsoft Entra ID push changes to the base URL
          below with a token from here. A superadmin can never be deactivated or deleted this way.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <CopyField label="SCIM base URL (Tenant URL / SCIM connector base URL)" value={baseUrl} />

        {minted ? (
          <div className="space-y-2 rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3">
            <p className="text-sm">
              Token for <span className="font-medium">{minted.label}</span> — copy it now; it is not
              shown again.
            </p>
            <CopyField label="Bearer token" value={minted.token} />
            <Button type="button" variant="outline" size="sm" onClick={() => setMinted(null)}>
              I have copied it
            </Button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1 space-y-1">
            <Label htmlFor="scim-label" className="text-xs text-muted-foreground">
              New token label
            </Label>
            <Input
              id="scim-label"
              value={label}
              placeholder="Okta production"
              maxLength={80}
              onChange={(e) => setLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void mint();
              }}
            />
          </div>
          <Button size="sm" className="gap-1.5" disabled={busy} onClick={() => void mint()}>
            <KeyRound className="h-3.5 w-3.5" /> Mint token
          </Button>
        </div>

        {tokens === null ? (
          <p className="text-sm text-muted-foreground">Loading tokens…</p>
        ) : live.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No provisioning token yet. Mint one, then paste it into the IdP application&apos;s
            provisioning settings. Okta: afterwards turn on Create Users, Update User Attributes and
            Deactivate Users, which it leaves off (
            <Link
              to="/docs/iam/okta"
              hash="okta-scim"
              target="_blank"
              className="text-primary underline underline-offset-2"
            >
              the steps
            </Link>
            ).
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Label</TableHead>
                <TableHead>Token</TableHead>
                <TableHead>Last used by the IdP</TableHead>
                <TableHead>Requests</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {live.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-medium">{t.label}</TableCell>
                  <TableCell className="font-mono text-xs">{t.token_prefix}…</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {t.last_used_at
                      ? formatDistanceToNow(new Date(t.last_used_at), { addSuffix: true })
                      : "never"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{t.use_count}</TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                      aria-label={`Revoke token ${t.label}`}
                      onClick={() => setRevokeTarget(t)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {revoked.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {revoked.length} revoked token{revoked.length === 1 ? "" : "s"} — an IdP still using one
            gets a 401, and the attempt is audited.
          </p>
        ) : null}
      </CardContent>

      <AlertDialog open={!!revokeTarget} onOpenChange={(o) => !o && setRevokeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke &quot;{revokeTarget?.label}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              The identity provider using it stops being able to push users and groups until it is
              given a new token. Accounts it already created stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => revokeTarget && void revoke(revokeTarget)}>
              Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
