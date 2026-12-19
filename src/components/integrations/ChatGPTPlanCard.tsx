import { useCallback, useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, Plus, RefreshCw, Shield, X } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { confirmAsk } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/hooks/use-auth";
import {
  disconnectChatGPTPlan,
  getChatGPTPlanConnections,
  selectChatGPTPlanConnection,
  startChatGPTPlanSignIn,
} from "@/utils/chatgptPlan.functions";

type Connection = {
  id: string;
  email: string | null;
  name: string | null;
  sharing: boolean;
  isSelected: boolean;
};

export function ChatGPTPlanCard() {
  const { user } = useAuth();
  const userId = user?.id;
  const [connections, setConnections] = useState<Connection[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    try {
      const result = await getChatGPTPlanConnections();
      setConnections(result.connections);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not read ChatGPT connections");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void load();
    const status = new URLSearchParams(window.location.search).get("chatgpt");
    if (status === "connected") toast.success("ChatGPT account connected");
    if (status === "error") toast.error("ChatGPT sign-in did not complete");
    if (status) window.history.replaceState({}, "", window.location.pathname);
  }, [load]);

  async function begin(connectionId?: string) {
    setBusy(connectionId ?? "new");
    try {
      const result = await startChatGPTPlanSignIn({ data: connectionId ? { connectionId } : {} });
      window.location.assign(result.url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start ChatGPT sign-in");
      setBusy(null);
    }
  }

  async function select(id: string) {
    setBusy(id);
    try {
      await selectChatGPTPlanConnection({ data: { connectionId: id } });
      await load();
      toast.success("ChatGPT account selected");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not select ChatGPT account");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(id: string) {
    if (
      !(await confirmAsk({
        title: "Disconnect this ChatGPT account?",
        body: "AgentSwarms will remove the local credentials and request revocation from OpenAI.",
        actionLabel: "Disconnect",
      }))
    )
      return;
    setBusy(id);
    try {
      const result = await disconnectChatGPTPlan({ data: { connectionId: id } });
      await load();
      if (result.revoked) toast.success("ChatGPT account disconnected and authorization revoked");
      else toast.warning("Local credentials removed, but OpenAI did not confirm revocation");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not disconnect ChatGPT account");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="glow-card border-primary/40 bg-primary/5">
      <CardHeader className="p-4 pb-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted ring-1 ring-inset ring-border/50">
              <Shield className="h-4 w-4 text-primary" />
            </div>
            <CardTitle className="text-base">ChatGPT plan</CardTitle>
          </div>
          <Badge className="bg-primary text-primary-foreground">Official OAuth</Badge>
        </div>
        <p className="pt-2 text-xs text-muted-foreground">
          Use an eligible ChatGPT plan through Sign in with ChatGPT and the public Responses API.
          Tokens stay on this server and are encrypted at rest.
        </p>
      </CardHeader>
      <CardContent className="space-y-3 p-4 pt-0">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Checking connections…
          </div>
        ) : connections.length === 0 ? (
          <Button
            type="button"
            data-oai-siwc-button
            onClick={() => void begin()}
            disabled={busy !== null}
          >
            {busy === "new" ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Shield className="mr-2 h-4 w-4" />
            )}
            Continue with ChatGPT
          </Button>
        ) : (
          <>
            {connections.map((connection) => (
              <div
                key={connection.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/50 p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {connection.email || connection.name || "ChatGPT account"}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                    {connection.sharing ? (
                      <Badge variant="outline" className="border-primary/30 text-primary">
                        <Check className="mr-1 h-3 w-3" /> Plan usage enabled
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="border-warning/40 text-warning">
                        <X className="mr-1 h-3 w-3" /> Identity only
                      </Badge>
                    )}
                    {connection.isSelected && <Badge variant="secondary">Selected</Badge>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {!connection.isSelected && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void select(connection.id)}
                      aria-label={`Use ${connection.email || connection.name || "ChatGPT account"}`}
                    >
                      Use
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void begin(connection.id)}
                    aria-label={`Reconnect ${connection.email || connection.name || "ChatGPT account"}`}
                  >
                    {busy === connection.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-destructive"
                    disabled={busy !== null}
                    onClick={() => void disconnect(connection.id)}
                    aria-label={`Disconnect ${connection.email || connection.name || "ChatGPT account"}`}
                  >
                    <X className="mr-1 h-3 w-3" /> Disconnect
                  </Button>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-oai-siwc-button
                disabled={busy !== null}
                onClick={() => void begin()}
              >
                <Plus className="mr-1 h-3 w-3" /> Add account
              </Button>
              {connections.some((connection) => connection.sharing) && (
                <a
                  className="inline-flex items-center gap-1 text-xs text-primary underline"
                  href="https://chatgpt.com/settings/usage"
                  target="_blank"
                  rel="noreferrer"
                >
                  Manage usage <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
