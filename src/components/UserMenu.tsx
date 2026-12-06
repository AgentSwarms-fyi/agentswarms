// Your account, at the bottom of the app sidebar: your picture (or initial),
// name and email, and a click opens the account menu (Dashboard, Settings,
// Keyboard shortcuts, Sign out). It was a round avatar at the top right of
// the header; the email at the bottom of the sidebar did nothing when clicked.
//
// Folded to the icon rail, it is the picture alone, and the menu opens to its
// right; open, the menu opens above it, the width of the sidebar.
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChevronsUpDown,
  Keyboard,
  LayoutDashboard,
  LogOut,
  Settings,
  User as UserIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useSidebar } from "@/components/ui/sidebar";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";

type ProfileLite = {
  display_name: string | null;
  avatar_url: string | null;
};

export function UserMenu({ onShowShortcuts }: { onShowShortcuts?: () => void }) {
  const { user, signOut } = useAuth();
  const { state, isMobile } = useSidebar();
  const rail = state === "collapsed" && !isMobile;
  const [profile, setProfile] = useState<ProfileLite | null>(null);

  useEffect(() => {
    if (!user) {
      setProfile(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("profiles")
        .select("display_name, avatar_url")
        .eq("user_id", user.id)
        .maybeSingle();
      if (!cancelled) setProfile((data as ProfileLite | null) ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!user) return null;

  const displayName =
    profile?.display_name?.trim() || (user.email ? user.email.split("@")[0] : "Account");
  const initial = (displayName[0] || "U").toUpperCase();
  const isMac =
    typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform || "");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account menu, ${user.email ?? displayName}`}
          title={rail ? (user.email ?? displayName) : undefined}
          className="flex w-full min-w-0 items-center gap-2 rounded-lg p-1.5 text-left outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-sidebar-accent group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-1"
        >
          <Avatar className="h-8 w-8 rounded-lg border border-primary/30">
            {profile?.avatar_url ? (
              <AvatarImage src={profile.avatar_url} alt={displayName} />
            ) : null}
            <AvatarFallback className="rounded-lg bg-primary/10 text-xs font-semibold text-primary">
              {initial}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1 leading-tight group-data-[collapsible=icon]:hidden">
            <span className="block truncate text-sm font-medium">{displayName}</span>
            <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
          </span>
          <ChevronsUpDown
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden"
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={rail ? "right" : "top"}
        align={rail ? "end" : "start"}
        sideOffset={8}
        className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
      >
        <DropdownMenuLabel className="flex items-center gap-2 font-normal">
          <UserIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-medium">{displayName}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {user.email ?? "Signed in"}
            </span>
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/dashboard" className="flex items-center gap-2">
            <LayoutDashboard className="h-4 w-4" /> Dashboard
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/settings" className="flex items-center gap-2">
            <Settings className="h-4 w-4" /> Settings
            <DropdownMenuShortcut>{isMac ? "⌘," : "Ctrl+,"}</DropdownMenuShortcut>
          </Link>
        </DropdownMenuItem>
        {/* Was a button in the header. "?" still opens it from anywhere. */}
        {onShowShortcuts && (
          <DropdownMenuItem onSelect={onShowShortcuts} className="flex items-center gap-2">
            <Keyboard className="h-4 w-4" /> Keyboard shortcuts
            <DropdownMenuShortcut>?</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => {
            void signOut();
          }}
          className="text-destructive focus:text-destructive"
        >
          <LogOut className="mr-2 h-4 w-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
