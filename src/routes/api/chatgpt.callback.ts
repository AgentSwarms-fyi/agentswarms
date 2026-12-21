import { createFileRoute } from "@tanstack/react-router";
import { appRedirect, finishChatGPTPlanAuthorization } from "@/utils/chatgptPlan.server";

export const Route = createFileRoute("/api/chatgpt/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          await finishChatGPTPlanAuthorization(request.url);
          return Response.redirect(appRedirect("connected"), 302);
        } catch (error) {
          const message = error instanceof Error ? error.message : "ChatGPT sign-in failed";
          console.error("[chatgpt] OAuth callback failed:", message);
          return Response.redirect(appRedirect("error"), 302);
        }
      },
    },
  },
});
