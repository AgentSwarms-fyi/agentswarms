import { createFileRoute, Outlet } from "@tanstack/react-router";
import { useAuth } from "@/hooks/use-auth";
import { AppLayout } from "@/components/AppLayout";
import { usePrefetchProviderModels } from "@/hooks/use-provider-models";
import { useEndedSessionSignOut } from "@/hooks/use-ended-session-sign-out";

export const Route = createFileRoute("/_authenticated")({
  head: () => ({
    meta: [
      // What a page without a title of its own shows. Every page under here
      // names itself (tests/unit/pageTitles.test.ts); this is the fallback.
      { title: "AgentSwarms" },
      {
        name: "description",
        content:
          "Your AgentSwarms workspace: build agents, run swarms, inspect traces, and manage knowledge bases.",
      },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { isAuthenticated, loading } = useAuth();
  // Refresh each connected provider's model catalogue on app open — OpenRouter's
  // free tier in particular changes continuously, so a list baked into the
  // bundle goes stale between releases.
  usePrefetchProviderModels();
  // A session ended elsewhere (a password change, "Sign out of all devices")
  // signs this browser out too, rather than leaving it looking signed in.
  useEndedSessionSignOut();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!isAuthenticated) {
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
    return null;
  }

  return <AppLayout />;
}
