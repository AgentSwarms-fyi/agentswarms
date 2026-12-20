// The app's own answer to GoTrue's Send Email hook (src/routes/api/auth/
// send-email.ts), without the rest of the app around it: run.sh bundles this.
// Messages are kept for GET /inbox?to=… instead of being sent: how they leave
// has its own tests (mailerTransports, mailerSmtpRoundTrip, sesEmail). Two
// addresses behave badly on purpose: slow@ and refuse@.
import http from "node:http";

import { answerAuthEmail } from "@/lib/email/authEmail.server";

const inbox: { to: string; text: string }[] = [];

http
  .createServer((req, res) => {
    if (req.method === "GET") {
      const to = new URL(req.url ?? "/", "http://app").searchParams.get("to");
      return res.end(JSON.stringify(inbox.filter((m) => m.to === to)));
    }
    const parts: Buffer[] = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", async () => {
      const answer = await answerAuthEmail(
        new Request(`http://app${req.url}`, {
          method: "POST",
          headers: req.headers as Record<string, string>,
          body: Buffer.concat(parts),
        }),
        {
          secrets: process.env.AUTH_EMAIL_HOOK_SECRET ?? "",
          authUrl: process.env.AUTH_URL ?? "",
          send: async (m) => {
            if (m.to.startsWith("refuse@")) return { sent: false, reason: "refused on purpose" };
            if (m.to.startsWith("slow@")) await new Promise((ok) => setTimeout(ok, 7_000));
            inbox.push({ to: m.to, text: m.text });
            return { sent: true };
          },
        },
      );
      res.writeHead(answer.status, Object.fromEntries(answer.headers));
      res.end(await answer.text());
    });
  })
  .listen(8090, "0.0.0.0", () => console.log("up"));
