import { createFileRoute, redirect } from "@tanstack/react-router";

// There was an Account page here. Everything on it is on Settings → Account
// now (src/components/settings/AccountSettingsPanel.tsx); an old link or
// bookmark opens that tab, which asks a signed-out visitor to sign in first.
export const Route = createFileRoute("/account")({
  beforeLoad: () => {
    throw redirect({ to: "/settings", search: { tab: "account" }, replace: true });
  },
});
