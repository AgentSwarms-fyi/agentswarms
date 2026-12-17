import {
  Outlet,
  Link,
  createRootRoute,
  HeadContent,
  Scripts,
  ScriptOnce,
} from "@tanstack/react-router";
import { Toaster } from "@/components/ui/sonner";
import { useEffect } from "react";
import { installSilentFailureNet } from "@/lib/silentFailureNet";
import { ConfirmHost } from "@/components/ui/confirm-host";
import { ThemeProvider } from "@/components/ThemeProvider";
import { LayoutPrefsProvider } from "@/components/LayoutPrefsProvider";
import { CookieConsent } from "@/components/CookieConsent";
import { SchemaHealthGuard } from "@/components/SchemaHealthGuard";
import { PUBLIC_CONFIG_ELEMENT_ID, publicConfigScriptText } from "@/lib/publicConfig";

// Runs before React hydrates — sets the theme class (and accent color, if
// one is set) from localStorage so the page never flashes the wrong one.
// Falls back to the app default, which is "native" (dark chrome, light
// workspace) with no accent override (this app's built-in teal).
//
// Kept in sync BY HAND with applyTheme/applyAccent/readInitialTheme in
// components/ThemeProvider.tsx and ACCENTS in hooks/use-theme.ts: this has to be a string that runs
// before any bundle loads, so it cannot import them. If either list changes,
// change it here too.
//
// Rendered through ScriptOnce, which gives it the request's CSP nonce (R397):
// a bare <script> had none, and the default policy refuses inline scripts
// without one. ScriptOnce also removes the tag after it runs, so the client
// has nothing to hydrate against it.
const themeBootScript = `
(function(){try{
  var t = localStorage.getItem('agentswarms.theme.v2');
  if (t === 'system') {
    t = (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  var d = document.documentElement;
  d.classList.remove('dark','native');
  if (t === 'light') { d.style.colorScheme='light'; }
  else if (t === 'dark') { d.classList.add('dark'); d.style.colorScheme='dark'; }
  else { d.classList.add('native'); d.style.colorScheme='light'; }
  var a = localStorage.getItem('agentswarms.accent.v1');
  var accents = {
    teal: { light: 'oklch(0.52 0.12 205)', dark: 'oklch(0.72 0.13 195)' },
    blue: { light: 'oklch(0.52 0.12 250)', dark: 'oklch(0.72 0.13 250)' },
    purple: { light: 'oklch(0.52 0.12 300)', dark: 'oklch(0.72 0.13 300)' },
    rose: { light: 'oklch(0.55 0.15 20)', dark: 'oklch(0.72 0.13 20)' },
    amber: { light: 'oklch(0.55 0.14 70)', dark: 'oklch(0.75 0.13 75)' },
    green: { light: 'oklch(0.52 0.12 145)', dark: 'oklch(0.72 0.13 145)' }
  };
  if (a && accents[a]) {
    d.style.setProperty('--primary', t === 'dark' ? accents[a].dark : accents[a].light);
  }
}catch(e){}})();
`;

import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

/**
 * What a self-hosted install is called before any page names itself. These
 * were the hosted learning site's ("The Hands-On School for Agentic AI"), so
 * every company's own install, and its 404 page, introduced itself as a school
 * (2026-12-17).
 */
const SITE_TITLE = "AgentSwarms — Self-hosted data and AI platform";
const SITE_DESCRIPTION =
  "Your data, reports and AI agents on infrastructure you control: pipelines, a lakehouse, dashboards, an AI analyst, machine learning and AI agents with approvals, behind your own sign-in.";
/** The tab's name on a page nothing matched, rather than the site's tagline. */
const NOT_FOUND_TITLE = "Page not found — AgentSwarms";

export const Route = createRootRoute({
  // A page nothing matched renders only this route, so its title is the one
  // the tab shows: say what happened. The router marks that match _notFound.
  head: ({ matches }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      {
        title: matches.some((m) => m._notFound || m.status === "notFound")
          ? NOT_FOUND_TITLE
          : SITE_TITLE,
      },
      { name: "description", content: SITE_DESCRIPTION },
      {
        name: "keywords",
        content:
          "self-hosted data platform, self-hosted BI, AI analyst, AI agents, multi-agent swarms, lakehouse, ETL pipelines, machine learning, data governance, single sign-on, audit trail",
      },
      { name: "author", content: "AgentSwarms" },
      { name: "google-site-verification", content: "ygg2nXLsleEPk5VKSn0eyspqKvV9-MLpL6RXbX6zOPI" },
      {
        name: "robots",
        content: "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1",
      },
      {
        name: "googlebot",
        content: "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1",
      },
      { name: "theme-color", content: "#0F172A" },
      { property: "og:title", content: SITE_TITLE },
      { property: "og:description", content: SITE_DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "AgentSwarms" },
      { property: "og:locale", content: "en_US" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: SITE_TITLE },
      { name: "twitter:description", content: SITE_DESCRIPTION },
      // Served by the install itself: a page of a company's own install does
      // not point crawlers and chat previews at an outside upload host.
      { property: "og:image", content: "/og-image.png" },
      { name: "twitter:image", content: "/og-image.png" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      // Fonts are self-hosted (public/fonts, @font-face in styles.css): an
      // enterprise deployment must not send every visitor to a font CDN, must
      // keep working air-gapped, and the variable files carry weights 100–900
      // where the old CDN link fetched four static cuts. Preloaded because
      // font-display: swap without a preload buys a visible reflow instead.
      {
        rel: "preload",
        href: "/fonts/inter-var-latin.woff2",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "preload",
        href: "/fonts/inter-tight-var-latin.woff2",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      { rel: "icon", type: "image/x-icon", href: "/favicon.ico" },
      { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32x32.png" },
      { rel: "icon", type: "image/png", sizes: "16x16", href: "/favicon-16x16.png" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        {/* The browser's runtime settings (R464, lib/publicConfig): the
            server renders its PUBLIC_* values as JSON, and the browser reads
            them before the build-time VITE_* ones. A data block is never
            executed, so it needs no CSP nonce. While hydrating, the browser
            renders back the text the server sent, so the two cannot differ. */}
        <script
          id={PUBLIC_CONFIG_ELEMENT_ID}
          type="application/json"
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: publicConfigScriptText() }}
        />
        <ScriptOnce>{themeBootScript}</ScriptOnce>
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/**
 * The last resort under every handler that forgot to catch (R245). Mounted
 * beside the Toaster because it has nothing to say without one.
 */
function SilentFailureNet() {
  useEffect(() => installSilentFailureNet(), []);
  return null;
}

/**
 * Registers the PWA service worker (installable + offline shell) once the
 * page has loaded; failures are swallowed so they never affect it. This was
 * an inline script in head, one more that needed the CSP nonce (R397), and
 * nothing about it has to run before the app does.
 */
function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    };
    if (document.readyState === "complete") {
      register();
      return;
    }
    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);
  return null;
}

function RootComponent() {
  return (
    <ThemeProvider>
      <LayoutPrefsProvider>
        <Outlet />
        <Toaster />
        <SilentFailureNet />
        <ServiceWorkerRegistration />
        {/* Mounted beside the Toaster and for the same reason: asking the user
            something must not depend on a browser dialog they can switch off. */}
        <ConfirmHost />
        <CookieConsent />
        <SchemaHealthGuard />
      </LayoutPrefsProvider>
    </ThemeProvider>
  );
}
