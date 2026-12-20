// Where the sign-in service hands over its mail (GoTrue's Send Email hook):
// src/lib/email/authEmail.server.ts says why, and what protects it.
import { createFileRoute } from "@tanstack/react-router";

import { answerAuthEmail } from "@/lib/email/authEmail.server";
import { sendMail } from "@/lib/email/mailer.server";
import { publicConfig } from "@/lib/publicConfig";

export const Route = createFileRoute("/api/auth/send-email")({
  server: {
    handlers: {
      POST: ({ request }) => {
        const base = process.env.PUBLIC_SUPABASE_URL || publicConfig().supabaseUrl || "";
        return answerAuthEmail(request, {
          secrets: process.env.AUTH_EMAIL_HOOK_SECRET?.trim() ?? "",
          authUrl: `${base.replace(/\/$/, "")}/auth/v1`,
          send: sendMail,
        });
      },
    },
  },
});
