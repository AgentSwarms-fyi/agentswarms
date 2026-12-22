// Agent Chat (/playground) says what failed in words. The database's, the
// model provider's and the server's own text goes to the console or the server
// log (and the developer inspector keeps the whole response), never to a toast
// or the page.
//
// FOUND FROM THE UI. A failed turn toasted "openrouter: openrouter [400]:
// {"error":{"message":"…","code":400}}" or "openrouter: Request failed (500)";
// "Could not load this agent's conversations" said "permission denied for table
// conversations"; a rename said "Could not rename chat: <database text>"; a
// message whose save failed was marked with the database's sentence; and a
// document that failed to build was answered, in the conversation, with the
// planner's raw error.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A server function is its handler, called with its validated input.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (i: unknown) => unknown = (i) => i;
    const b = {
      validator: (v: (i: unknown) => unknown) => ((validate = v), b),
      handler: (fn: (a: { data: unknown }) => unknown) => (opts: { data: unknown }) =>
        fn({ data: validate(opts.data) }),
    };
    return b;
  },
}));

// What the next database call answers, per table; every call is chainable.
const answers = new Map<string, { data: unknown; error: unknown }>();
function chain(table: string) {
  const answer = () => answers.get(table) ?? { data: null, error: null };
  const c: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") return (resolve: (v: unknown) => void) => resolve(answer());
        if (prop === "single" || prop === "maybeSingle") return async () => answer();
        return () => c;
      },
    },
  );
  return c;
}
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) },
    from: (table: string) => chain(table),
  },
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) },
  },
}));

// Sealing under the user's key: it works, or throws what the test says.
const seal = { fail: null as unknown };
vi.mock("@/utils/chat/sealedChat.server", () => ({
  DEFAULT_TITLE: "New Chat",
  openMessage: async (row: { content: string }) => ({ content: row.content, unreadable: null }),
  openTitle: async (row: { title: string }) => ({ title: row.title, unreadable: null }),
  sealMessage: async (_u: string, _id: string, content: string) => {
    if (seal.fail) throw seal.fail;
    return { content, metadata: null };
  },
  sealTitle: async (_u: string, _id: string, title: string) => {
    if (seal.fail) throw seal.fail;
    return title;
  },
}));

import { KIND_TEXT } from "@/lib/userError";
import {
  chatFailureText,
  modelStepFailureText,
  providerStatus,
  webToolFailureForLog,
  webToolFailureText,
} from "@/lib/chatFailure";
import { readableFailure } from "@/lib/docGen/biData";
import { withToken } from "@/lib/chatHistory";
import { failureForLog } from "@/lib/failureForLog";
import {
  listConversations,
  listMessages,
  saveMessage,
  setConversationTitle,
  startConversation,
} from "@/utils/chatHistory.functions";

const AGENT = "00000000-0000-4000-8000-000000000001";
const CONVO = "00000000-0000-4000-8000-000000000002";
const RAW = /permission denied|relation|violates|PGRST|TypeError|\{"|\[\d{3}\]|Request failed/;
const read = (p: string) => readFileSync(p, "utf8");

let error: ReturnType<typeof vi.spyOn>;
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.restoreAllMocks();
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  answers.clear();
  seal.fail = null;
});

describe("chatFailureText: a provider's refusal", () => {
  const body = '{"error":{"message":"Provider returned error","code":400}}';

  it("says what each status means, after the provider's name, never its JSON", () => {
    const said = (status: number) =>
      chatFailureText(status, `openrouter [${status}]: ${body}`, "openrouter");
    expect(said(400)).toBe(
      "openrouter did not accept the request. Try again, or pick another model.",
    );
    expect(said(401)).toBe("openrouter did not accept the saved key. Check it under Integrations.");
    expect(said(402)).toBe("openrouter says the account has no credit left for this model.");
    expect(said(403)).toBe(
      "openrouter refused the request. Check the key's access, or pick another model.",
    );
    expect(said(404)).toBe("openrouter does not have this model. Pick another model.");
    expect(said(408)).toBe("openrouter took too long to answer. Try again in a moment.");
    expect(said(504)).toBe(said(408));
    expect(said(413)).toBe(
      "This conversation is too long for the model. Start a new chat, or pick a model that takes more.",
    );
    expect(said(429)).toBe("openrouter is limiting requests right now. Try again in a minute.");
    expect(said(503)).toBe(
      "openrouter had a problem on its side. Try again in a moment, or pick another model.",
    );
    for (const s of [400, 401, 402, 403, 404, 408, 413, 429, 503]) expect(said(s)).not.toMatch(RAW);
  });

  it("names the provider the person picked, over the name inside the error", () => {
    expect(chatFailureText(502, "Gateway 404: no such model", "openai")).toBe(
      "openai does not have this model. Pick another model.",
    );
  });

  it("reads the gateway's 'name status:' form too, and names it when the page did not", () => {
    expect(chatFailureText(502, "Gateway 401: unauthorized", "")).toBe(
      "Gateway did not accept the saved key. Check it under Integrations.",
    );
    expect(chatFailureText(502, "Empty response from model", "")).toBe(
      "The model provider sent an empty reply. Try again, or pick another model.",
    );
  });

  it("says a status the page made up, and an empty reply, in words", () => {
    expect(chatFailureText(500, "Request failed (500)", "openai")).toBe(
      "openai had a problem on its side. Try again in a moment, or pick another model.",
    );
    expect(chatFailureText(502, "The request failed (HTTP 502)", "openai")).toBe(
      "openai had a problem on its side. Try again in a moment, or pick another model.",
    );
    expect(chatFailureText(0, "Request failed (500)", "openai")).toBe(
      "openai had a problem on its side. Try again in a moment, or pick another model.",
    );
    expect(chatFailureText(502, "Empty response from model", "openai")).toBe(
      "openai sent an empty reply. Try again, or pick another model.",
    );
  });

  it("tells the reader's own connection from a provider out of reach", () => {
    expect(chatFailureText(0, "Failed to fetch", "openai")).toBe(KIND_TEXT.offline);
    expect(chatFailureText(502, "fetch failed", "openai")).toBe(
      "openai could not be reached. Try again in a moment, or pick another model.",
    );
  });

  it("keeps a provider's plain sentence after its name, and hides a crash or a dump", () => {
    const plain =
      "This model's maximum context length is 8192 tokens. However, your messages resulted in 9000 tokens.";
    expect(chatFailureText(400, plain, "openai")).toBe(`openai: ${plain}`);
    const fallback = "openai did not answer. Try again in a moment, or pick another model.";
    expect(
      chatFailureText(
        500,
        "TypeError: Cannot read properties of undefined (reading 'choices')",
        "openai",
      ),
    ).toBe(fallback);
    expect(chatFailureText(500, body, "openai")).toBe(fallback);
    expect(chatFailureText(500, "", "openai")).toBe(fallback);
  });
});

describe("a provider's refusal in every form the code throws it", () => {
  // FOUND IN REVIEW (PR 214). The pattern knew "<name> [<status>]:" and
  // "<name> <status>:", and the adapters throw "<Name> error [<status>]:"
  // (src/utils/providers/adapters/*.server.ts), some with names of several
  // words, and the document gateway "Gateway error <status>:"
  // (src/utils/bi/llmJson.server.ts). Each reached the page as thrown.
  const forms: [string, string, number][] = [
    ['openrouter [400]: {"error":{"message":"bad"}}', "openrouter", 400],
    ['Gemini error [401]: {"error":"invalid key"}', "Gemini", 401],
    ["Anthropic error [529]: overloaded", "Anthropic", 529],
    ["Azure OpenAI error [429]: Requests to the ChatCompletions_Create…", "Azure OpenAI", 429],
    ["OCI Generative AI error [500]: {}", "OCI Generative AI", 500],
    ['Claude Platform on AWS error [403]: {"message":"denied"}', "Claude Platform on AWS", 403],
    ["Vertex auth failed [401]: invalid_grant", "Vertex", 401],
    ['Gateway error 401: {"error":"bad key"}', "Gateway", 401],
    ["Gateway 402: credits", "Gateway", 402],
  ];
  for (const [text, name, status] of forms) {
    it(JSON.stringify(text.slice(0, 32)), () => {
      expect(providerStatus(text)).toEqual({ name, status });
    });
  }

  it("does not read a sentence with a number in it as a refusal", () => {
    for (const text of [
      "Found 12 rows: none matched",
      "The model said 500: nothing more",
      "This model's maximum context length is 8192 tokens.",
      "Request failed (500)",
    ]) {
      expect(providerStatus(text), text).toBeNull();
    }
  });

  it("says Gemini's and the gateway's refusals in words, not as thrown", () => {
    const gemini = chatFailureText(502, 'Gemini error [401]: {"error":"invalid key"}', "gemini");
    expect(gemini).toBe("gemini did not accept the saved key. Check it under Integrations.");
    expect(chatFailureText(502, "Azure OpenAI error [429]: slow down", "")).toBe(
      "Azure OpenAI is limiting requests right now. Try again in a minute.",
    );
    const gateway = modelStepFailureText(
      new Error('Gateway error 401: {"error":"bad key"}'),
      "Try again in a moment.",
    );
    expect(gateway).toBe("Gateway did not accept the saved key. Check it under Integrations.");
    for (const out of [gemini, gateway]) expect(out).not.toMatch(RAW);
  });
});

describe("a web search or page read that failed", () => {
  // FOUND IN REVIEW (PR 214). Brave, Tavily, SerpAPI and ScrapingBee answer
  // "<status>: <their response>", DuckDuckGo "DuckDuckGo <status>"
  // (src/utils/tools/registry.server.ts); the research warning showed it.
  it("names the service and says the status, never the service's response", () => {
    expect(webToolFailureText('401: {"error":"invalid key"}', "brave", "x")).toBe(
      "Brave Search did not accept the API key. Check it in the agent's tool settings in the Agent Builder.",
    );
    expect(webToolFailureText("429: Too Many Requests", "tavily", "x")).toBe(
      "Tavily is limiting requests right now. Try again in a minute.",
    );
    expect(webToolFailureText("500: <html><body>Bad gateway</body></html>", "serpapi", "x")).toBe(
      "SerpAPI had a problem on its side. Try again in a moment.",
    );
    expect(webToolFailureText("DuckDuckGo 503", "duckduckgo", "x")).toBe(
      "DuckDuckGo had a problem on its side. Try again in a moment.",
    );
    expect(webToolFailureText('402: {"error":"plan"}', "scrapingbee", "x")).toBe(
      "ScrapingBee says the account has no credit left.",
    );
    expect(webToolFailureText('403: {"x":1}', undefined, "x")).toMatch(
      /^The search service refused/,
    );
  });

  it("keeps the app's own sentence, and hides anything else raw", () => {
    const own = "The brave key could not be read: no secret named BRAVE_KEY";
    expect(webToolFailureText(own, "brave", "The search failed.")).toBe(own);
    expect(webToolFailureText('{"error":"boom"}', "brave", "The search failed.")).toBe(
      "The search failed.",
    );
  });
});

describe("modelStepFailureText and readableFailure", () => {
  it("says a planner's provider refusal by its status, keeps the app's sentence, hides a crash", () => {
    expect(
      modelStepFailureText(
        new Error('Gateway 402: {"error":{"message":"This request requires more credits"}}'),
        "Try again in a moment.",
      ),
    ).toBe("Gateway says the account has no credit left for this model.");
    expect(
      modelStepFailureText(new Error("The plan had no slides to build."), "Try again in a moment."),
    ).toBe("The plan had no slides to build.");
    expect(
      modelStepFailureText(new TypeError("plan.slides is not iterable"), "Try again in a moment."),
    ).toBe("Try again in a moment.");
    // A fetch that failed in the browser is a TypeError too, and is the connection.
    expect(modelStepFailureText(new TypeError("Failed to fetch"), "Try again in a moment.")).toBe(
      KIND_TEXT.offline,
    );
  });

  it("a slide's reason is never a crash or a JSON body", () => {
    expect(readableFailure("TypeError: Cannot read properties of null (reading 'rows')")).toBe(
      "the questions could not be answered",
    );
    expect(readableFailure('{"error":"boom"}')).toBe("the questions could not be answered");
    expect(readableFailure("")).toBe("the questions could not be answered");
    expect(readableFailure("The analyst found no column for revenue")).toBe(
      "The analyst found no column for revenue",
    );
  });
});

describe("chat history on the server", () => {
  it("logs a failed read or write and answers in words", async () => {
    const raw = { message: "permission denied for table conversations", code: "42501" };
    answers.set("conversations", { data: null, error: raw });
    const listed = await listConversations({ data: { access_token: "t", agent_id: AGENT } });
    expect(listed).toEqual({ ok: false, error: KIND_TEXT.permission });
    const started = await startConversation({ data: { access_token: "t", agent_id: AGENT } });
    expect(started).toEqual({ ok: false, error: KIND_TEXT.permission });
    const renamed = await setConversationTitle({
      data: { access_token: "t", id: CONVO, title: "x" },
    });
    expect(renamed).toEqual({ ok: false, error: KIND_TEXT.permission });
    expect(error).toHaveBeenCalledWith("chatHistory: listing conversations failed:", {
      code: "42501",
      message: raw.message,
    });
    expect(error).toHaveBeenCalledWith("chatHistory: starting a conversation failed:", {
      code: "42501",
      message: raw.message,
    });
    expect(error).toHaveBeenCalledWith("chatHistory: renaming a conversation failed:", {
      code: "42501",
      message: raw.message,
    });

    const crash = { message: "internal error: could not read block 7", code: "XX000" };
    answers.set("messages", { data: null, error: crash });
    const messages = await listMessages({ data: { access_token: "t", conversation_id: CONVO } });
    expect(messages).toEqual({ ok: false, error: "Try again in a moment." });
  });

  it("says a conversation that did not come back in words", async () => {
    answers.set("conversations", { data: null, error: null });
    const r = await startConversation({ data: { access_token: "t", agent_id: AGENT } });
    expect(r).toEqual({ ok: false, error: "No conversation came back. Try again in a moment." });
  });

  it("a message that could not be sealed or saved is said in words; a worded refusal is kept", async () => {
    answers.set("conversations", { data: { id: CONVO }, error: null });
    const args = { access_token: "t", conversation_id: CONVO, role: "user", content: "hi" };

    seal.fail = new TypeError("Cannot read properties of undefined (reading 'wrap')");
    expect(await saveMessage({ data: args })).toEqual({
      ok: false,
      error: "Try again in a moment.",
    });
    expect(error).toHaveBeenCalledWith("chatHistory: sealing a message failed:", {
      code: "TypeError",
      message: "Cannot read properties of undefined (reading 'wrap')",
    });

    const refusal =
      "Your data key is not available on this server, so new messages cannot be kept.";
    seal.fail = new Error(refusal);
    expect(await saveMessage({ data: args })).toEqual({ ok: false, error: refusal });

    seal.fail = null;
    const raw = { message: 'new row violates row-level security policy for table "messages"' };
    answers.set("messages", { data: null, error: raw });
    expect(await saveMessage({ data: args })).toEqual({ ok: false, error: KIND_TEXT.permission });
    expect(error).toHaveBeenCalledWith("chatHistory: saving a message failed:", {
      message: raw.message,
    });
  });
});

describe("what the server log keeps of a chat history failure", () => {
  // FOUND IN REVIEW (PR 214): the whole database error was logged, and its
  // details and hint can carry the row's own values.
  it("the code and the message, never the details or the hint", async () => {
    const raw = {
      code: "23503",
      message: 'insert or update on table "conversations" violates foreign key constraint',
      details: `Key (agent_id)=(${AGENT}) is not present in table "agents".`,
      hint: "Check the agent id.",
    };
    expect(failureForLog(raw)).toEqual({ code: "23503", message: raw.message });
    answers.set("conversations", { data: null, error: raw });
    await startConversation({ data: { access_token: "t", agent_id: AGENT } });
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain("23503");
    expect(logged).not.toContain(AGENT);
    expect(logged).not.toContain("Check the agent id");
  });

  it("a thrown error's name and message; anything else as text", () => {
    expect(failureForLog(new RangeError("too big"))).toEqual({
      code: "RangeError",
      message: "too big",
    });
    expect(failureForLog({})).toEqual({ message: "(no message)" });
    expect(failureForLog("down")).toEqual({ message: "down" });
  });
});

describe("chat history in the browser", () => {
  it("a call that throws is logged and said in words", async () => {
    const thrown = new TypeError("Failed to fetch");
    const r = await withToken(async () => {
      throw thrown;
    });
    expect(r).toEqual({ data: null, error: { message: KIND_TEXT.offline } });
    expect(warn).toHaveBeenCalledWith("A chat history call failed", thrown);
  });
});

describe("the page and its dialogs", () => {
  const page = read("src/routes/_authenticated/playground.tsx");
  const preview = read("src/components/playground/DocPreviewDialog.tsx");
  const gather = read("src/utils/docGen.functions.ts");
  const biData = read("src/lib/docGen/biData.ts");

  it("shows no error's own text in a toast, a list message or a mark", () => {
    expect(page).not.toMatch(/\$\{(error|saveErr|insertError)\??\.message\}/);
    expect(page).not.toMatch(/description: (error|insertError)\.message/);
    expect(page).not.toMatch(/(error|insertError)\?\.message \?\?/);
    expect(page).not.toMatch(/set\w+Error\(error \? error\.message/);
    expect(page).not.toContain("errMsg = `${provider}: ${errMsg}`");
    expect(page).not.toContain('(e as Error).message || "Generation failed"');
    expect(page).not.toMatch(/err instanceof Error \? err\.message : "parse failed"/);
    expect(preview).not.toContain("(e as Error).message ||");
    expect(gather).not.toContain('e instanceof Error ? e.message : "Failed"');
    expect(gather).not.toContain("Web research failed: ${(e as Error).message}");
    expect(biData).not.toContain("could not read your datasets: ${");
  });

  it("says what failed, then why in words, and logs the raw error", () => {
    for (const said of [
      "setAgentsError(error ? userErrorMessage(error, TRY_AGAIN) : null);",
      "setReadError(error ? userErrorMessage(error, TRY_AGAIN) : null);",
      "description: userErrorMessage(error, TRY_AGAIN),",
      "`The chat was not renamed. ${userErrorMessage(error, TRY_AGAIN)}`",
      "description: `${userErrorMessage(error, TRY_AGAIN)} It is still here.`,",
      "description: `${userErrorMessage(error, TRY_AGAIN)} The previous reply could not be removed, so it stands.`,",
      "description: `${userErrorMessage(error, TRY_AGAIN)} The conversation is unchanged.`,",
      "description: `${userErrorMessage(error, TRY_AGAIN)} It is still in the conversation.`,",
      "description: `${why} It will not be here after a reload.`,",
      'const why = error ? userErrorMessage(error, TRY_AGAIN) : "No id came back from the save.";',
      "description: `${userErrorMessage(saveErr, TRY_AGAIN)} Download it now — it won't be here after a reload.`,",
      "const reason = modelStepFailureText(e, TRY_AGAIN);",
      "toast.error(`The ${DOC_FORMAT_LABEL[format]} file was not built. ${reason}`, {",
    ])
      expect(page).toContain(said);
    expect(page.match(/: "No conversation came back\."/g)?.length).toBe(2);
    for (const logged of [
      'console.warn("The agents could not be read", error);',
      'console.warn("This agent\'s conversations could not be loaded", error);',
      'console.warn("A message was not saved", error);',
      'console.warn("The chat was not renamed", error);',
      'console.error("The document was not built", e);',
      'console.error("The chat turn failed", err);',
    ])
      expect(page).toContain(logged);
  });

  it("a failed turn is said in words, judged on what the provider said", () => {
    expect(page).toContain(
      'if (reason !== "platform") errMsg = chatFailureText(resp.status, errMsg, provider);',
    );
    expect(page).toContain(
      "errorMessage: chatFailureText(streamError.status, streamError.message, provider),",
    );
    expect(page).toContain("errorMessage: chatFailureText(0, message, provider),");
    expect(page).toContain(
      'errorMessage: chatFailureText(502, "Empty response from model", provider),',
    );
    expect(page).toContain("showChatError(result.errorMessage, result.rawMessage)");
    expect(page).toMatch(
      /function showChatError\(message: string, raw: string = message\): boolean \{[\s\S]{0,120}const lower = raw\.toLowerCase\(\);/,
    );
    // The developer inspector keeps what was answered, as it was.
    expect(page).toContain("error: errMsg,");
  });

  it("the preview, the stored download and the sources step word theirs", () => {
    expect(preview).toContain('setError(userErrorMessage(e, "This PDF could not be read."))');
    expect(preview).toContain(
      'message: userErrorMessage(e, "This document could not be opened for preview."),',
    );
    expect(page).toContain(
      'userErrorMessage(e, "This document could not be downloaded. Try again in a moment."),',
    );
    expect(gather).toContain(
      'error: `The document\'s sources could not be read. ${userErrorMessage(e, "Try again in a moment.")}`,',
    );
    // Logged as what failed and how, not the whole error (failureForLog.ts).
    expect(gather).toContain(
      'console.error("gatherDocContext: gathering the context failed:", failureForLog(e));',
    );
  });
});

describe("what the server log keeps of a failed web search or page read", () => {
  // CodeRabbit on PR 214: keep provider response bodies out of routine logs.
  it("the service and its status, never its response", () => {
    expect(webToolFailureForLog('401: {"error":"invalid key","account":"acme"}', "brave")).toEqual({
      provider: "brave",
      status: 401,
    });
    expect(webToolFailureForLog("DuckDuckGo 503", "duckduckgo")).toEqual({
      provider: "duckduckgo",
      status: 503,
    });
    expect(webToolFailureForLog("fetch failed", undefined)).toEqual({
      provider: "unknown",
      message: "fetch failed",
    });
    expect(webToolFailureForLog("x".repeat(500), "tavily").message).toHaveLength(200);
  });

  it("every web research log in gatherWebResearch goes through it", () => {
    const gather = read("src/utils/docGenWebResearch.server.ts");
    expect(gather).toMatch(
      /"gatherDocContext: the web search failed:",\s*webToolFailureForLog\(parsed\.error, parsed\.provider\)/,
    );
    expect(gather).toMatch(
      /"gatherDocContext: a page scrape failed:",\s*webToolFailureForLog\(scrapeError, scrapeProvider\)/,
    );
    expect(gather).toContain(
      'console.warn("gatherDocContext: web research failed:", failureForLog(e));',
    );
    expect(gather).not.toMatch(/console\.(warn|error)\([^)]*,\s*(parsed\.error|scrapeError|e)\);/);
  });
});
