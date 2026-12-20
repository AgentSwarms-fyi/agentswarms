// What the Knowledge page says when a step failed: the app's own words, never
// the text a database, a provider or a fetched site sent back.
//
// WHY. Errors on this page come from more places than a database read. The
// embed step quotes the provider ("embeddings 401: {"error":{"message":
// "Incorrect API key provided: sk-…"}}"), a URL import quotes Firecrawl, a
// GitHub import quotes GitHub, a connector sync quotes Notion or SharePoint,
// and a failed write is the database's own sentence wrapped in a step name
// ("updating notes.md: permission denied for table knowledge_documents").
// Many of these are stored on the source or the knowledge base and shown on
// every later visit, so they are said in words where they are shown, which
// covers the rows written before this too.
//
// HOW. kbErrorText() reads the shapes this code writes:
//   "<Service> <status>: <its answer>"  → what that status means, by service
//   "<step>: <database text>"           → the database rules (userErrorMessage)
//   anything else                       → userErrorMessage
// The app's own sentences ("No embedding provider is connected", a budget
// refusal, "No files in owner/repo@main matched *.md") are kept.
//
// Pure, so the browser and the server use the same rules.

import { errorKind, KIND_TEXT, userErrorMessage } from "./userError";

/** What follows "what failed" when the reason is not one we can name. */
export const KB_TRY_AGAIN = "Try again in a moment.";

/** "<Service> <status>: <answer>", as the ingest, embed and sync code throws it. */
const SERVICE_STATUS = /^([A-Za-z][\w .()/-]{0,40}?) (\d{3}):(?:\s|$)/;

/** The service's name as a person knows it. */
function serviceName(raw: string): string {
  if (/^embeddings?$/i.test(raw)) return "The embedding provider";
  if (/^github\b/i.test(raw)) return "GitHub";
  return raw.trim();
}

/** What a refused call to `name` means, by its HTTP status. */
function serviceWords(name: string, status: number): string {
  if (status === 401)
    return `${name} did not accept the saved key or sign-in. Update it, then try again.`;
  if (status === 402) return `${name} says the account has no credit left.`;
  if (status === 403)
    return `${name} refused access. Check that the account is allowed to open it.`;
  if (status === 404) {
    return name === "The embedding provider"
      ? `${name} does not have this model. Pick another one in RAG settings.`
      : `${name} could not find it. Check the address or name.`;
  }
  if (status === 408 || status === 504)
    return `${name} took too long to answer. Try again in a moment.`;
  if (status === 413) return `${name} said the request was too large.`;
  if (status === 429) return `${name} is limiting requests right now. Try again in a few minutes.`;
  if (status >= 500) return `${name} had a problem on its side. Try again later.`;
  return `${name} did not accept the request. Check the settings and try again.`;
}

/**
 * "<step>: <database text>", as the sync and embed code wraps a failed read
 * or write. The step names a document; the text after it is the database's.
 */
const WRAPPED_DB =
  /^(reading existing documents|refreshing .+?|updating .+?|adding .+?|inserting .+?|removing deleted items|kb_chunk_parents insert failed|could not check existing chunks): /i;

/** The database's text, in words: a kind we know, or the fallback. */
function databaseWords(text: string, fallback: string): string {
  const kind = errorKind(text);
  return kind && kind !== "server" ? KIND_TEXT[kind] : fallback;
}

function textOf(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    const message = (err as { message?: unknown }).message;
    return typeof message === "string" ? message : "";
  }
  return "";
}

/**
 * The reason to show for a failed knowledge base step: the app's own words,
 * or one plain sentence for what the database or a service sent back.
 */
export function kbErrorText(err: unknown, fallback: string = KB_TRY_AGAIN): string {
  const text = textOf(err).trim();

  const status = SERVICE_STATUS.exec(text);
  if (status) return serviceWords(serviceName(status[1]), Number(status[2]));

  const wrapped = WRAPPED_DB.exec(text);
  if (wrapped) return databaseWords(text.slice(wrapped[0].length), fallback);
  if (/^embeddings mismatch for /i.test(text)) return fallback;
  if (/^document write failed$/i.test(text)) return `The document was not saved. ${fallback}`;

  // Sentences this code writes around a reason it was handed: the sentence
  // stays, the reason is said in words.
  for (const lead of ["The document was not saved", "A credential could not be read"]) {
    if (text.startsWith(`${lead}: `)) {
      return `${lead}. ${userErrorMessage(text.slice(lead.length + 2), fallback)}`;
    }
  }

  return userErrorMessage(err, fallback);
}

/**
 * The same, for a reason a source's import or sync recorded. Those ran on the
 * server, so a fetch that did not connect is the source being out of reach,
 * not the reader's own connection.
 */
export function sourceErrorText(err: unknown, fallback: string = KB_TRY_AGAIN): string {
  if (errorKind(err) === "offline") {
    return "The source could not be reached. Check its address, then try again.";
  }
  return kbErrorText(err, fallback);
}

/** A document id in front of an embed warning ("<uuid>: Q&A generation …"). */
const DOC_ID_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}: /i;

/**
 * An embed warning, in words. The embed step names the document by its id
 * and quotes the model's error; the reader gets neither.
 */
export function embedWarningText(warning: string): string {
  const id = DOC_ID_PREFIX.exec(warning);
  if (!id) return kbErrorText(warning, "A document was not fully indexed.");
  const why = kbErrorText(warning.slice(id[0].length), "Its questions and answers were not made.");
  return `A document was not fully indexed. ${why}`;
}

/**
 * Why a file could not be read in the browser. The reader's own sentences
 * ("Legacy .doc files are not supported…") are kept; a crash inside it is not
 * shown.
 */
export function fileReadText(err: unknown): string {
  return kbErrorText(err, "It may be damaged, or in a format this page cannot read.");
}

/**
 * Why the drop zone turned a file away. The drop zone's own text for a large
 * file is "File is larger than 52428800 bytes"; the page's own list of types
 * is kept.
 */
export function rejectedFileText(
  name: string,
  errors: readonly { code?: string; message?: string }[] | undefined,
): string {
  const list = errors ?? [];
  if (list.some((e) => e.code === "file-too-large")) return `${name} is larger than 50 MB.`;
  const own = list.find(
    (e) => e.code === "file-invalid-type" && e.message?.startsWith("Unsupported"),
  );
  return own ? `${name} was not added. ${own.message}` : `${name} was not added.`;
}
