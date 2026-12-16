// Public (before sign-in): would a new person get in? The sign-up page asks so
// it can say "no free seat" before an account is made that could not sign in.
// Yes or no only: no counts, no dates, nothing about the licence.
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/license/joinable")({
  server: {
    handlers: {
      GET: async () => {
        const { licenseJoinable } = await import("@/utils/license.server");
        return Response.json({ joinable: await licenseJoinable() });
      },
    },
  },
});
