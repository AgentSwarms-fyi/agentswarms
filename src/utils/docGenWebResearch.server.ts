// Web research for a generated document: search, read the top pages, and say
// why when it came back empty.
//
// Server-only. It lived in docGen.functions.ts; exporting it there for its
// test put it in the browser's bundle, with the search tools it imports
// (registry.server), and the production build refused the import. Here it is
// a server module, called by gatherDocContext's handler and tested directly
// (tests/unit/docGenResearchNote.test.ts).
import { webToolFailureForLog, webToolFailureText } from "@/lib/chatFailure";
import { failureForLog } from "@/lib/failureForLog";
import { userErrorMessage } from "@/lib/userError";
import type { DocContext } from "@/utils/docGen.functions";
import {
  runWebBrowse,
  runWebSearch,
  type AgentToolContext,
  type ToolConfigs,
} from "@/utils/tools/registry.server";
import { relevantExcerpt, searchQueryFromPrompt } from "@/utils/webResearch";

const WEB_RESULTS = 6;
const WEB_PAGES = 2; // top results scraped in full (Firecrawl only)
// Per scraped page. Only WEB_PAGES of them are ever this long — the rest are
// ~150-char search snippets — so the planner's 18k CONTEXT budget is not at
// risk, and contextBlock must not re-truncate below this or the excerpt chosen
// here is discarded again.
const WEB_PAGE_CHARS = 3500;

/**
 * Best-effort web research for the planner. Never throws.
 *
 * `cfg` is the AGENT's saved tool configuration and is not optional in
 * practice: without it runWebSearch defaults provider to "firecrawl_builtin",
 * which makes its `provider === "firecrawl_custom"` test false, so an agent's
 * own Firecrawl key is never passed and resolution falls through to the
 * workspace env var and the user's Firecrawl integration. An agent configured
 * with nothing but a custom key therefore searched via the DuckDuckGo fallback
 * and found nothing — see the note handling below.
 */
export async function gatherWebResearch(
  ctx: AgentToolContext,
  prompt: string,
  cfg?: { search?: ToolConfigs["web_search"]; browse?: ToolConfigs["web_browse"] },
): Promise<{ items: DocContext["web"]; note?: string }> {
  try {
    // The SUBJECT, not the whole instruction. Searching the full request —
    // "…pricing for AMD E5 compute instances, then build a bill of quantities
    // for an example on-prem to OCI sizing exercise: line items with…" —
    // returned a YouTube video and a GPU-pricing blog; the same search for just
    // the subject returns Oracle's own E5 announcement.
    const query = searchQueryFromPrompt(prompt);
    const raw = await runWebSearch(ctx, { query, limit: WEB_RESULTS }, cfg?.search);
    const parsed = JSON.parse(raw) as {
      provider?: string;
      results?: { title?: string | null; url?: string | null; snippet?: string | null }[];
      // DuckDuckGo fallback shape:
      heading?: string | null;
      abstract?: string | null;
      abstract_url?: string | null;
      related?: { text?: string; url?: string }[];
      // Why it came back empty. Both were previously parsed away and lost —
      // the one honest signal the stack produced never left this function.
      note?: string | null;
      error?: string | null;
    };
    const out: NonNullable<DocContext["web"]> = [];
    for (const r of parsed.results ?? []) {
      if (r.snippet || r.title)
        out.push({ title: r.title ?? null, url: r.url ?? null, content: r.snippet ?? "" });
    }
    if (out.length === 0 && parsed.abstract) {
      out.push({
        title: parsed.heading ?? null,
        url: parsed.abstract_url ?? null,
        content: parsed.abstract,
      });
      for (const t of parsed.related ?? []) {
        if (t.text) out.push({ title: null, url: t.url ?? null, content: t.text });
      }
    }

    // Scrape the top results for real substance (search snippets rarely carry
    // the actual figures a BoQ/pricing document needs). Firecrawl-only; the
    // browse tool degrades to a JSON error we simply skip.
    const toScrape = out.filter((r) => r.url).slice(0, WEB_PAGES);
    let scrapeError: string | undefined;
    let scrapeProvider: string | undefined;
    for (const r of toScrape) {
      try {
        const page = JSON.parse(await runWebBrowse(ctx, { url: r.url! }, cfg?.browse)) as {
          markdown?: string;
          text?: string;
          error?: string;
          provider?: string;
        };
        const body = (page.markdown || page.text || "").trim();
        // Keep the passage that answers the question, not the first N
        // characters. A vendor page opens with navigation and marketing and
        // puts the rate table near the end, so head-truncation delivered the
        // Oracle blog post to the planner with no currency figure in it at all.
        if (body) r.content = relevantExcerpt(body, query, WEB_PAGE_CHARS);
        // Keep the FIRST scrape failure. Search snippets rarely carry the
        // figures a priced document needs, so falling back to them silently is
        // how a BoQ ends up sourced from a page nobody actually read.
        else if (page.error && !scrapeError) {
          scrapeError = page.error;
          scrapeProvider = page.provider ?? cfg?.browse?.provider;
        }
      } catch {
        /* keep the snippet */
      }
    }
    const items = out.slice(0, WEB_RESULTS);
    // Carry the reason out. An empty result and a result nobody could explain
    // are different problems, and the caller has to be able to say which.
    // The note, shown to the person who asked, says a failure in words; the
    // server log keeps the service and its status, not its response
    // (webToolFailureForLog, in chatFailure.ts).
    if (parsed.error)
      console.warn(
        "gatherDocContext: the web search failed:",
        webToolFailureForLog(parsed.error, parsed.provider),
      );
    if (scrapeError)
      console.warn(
        "gatherDocContext: a page scrape failed:",
        webToolFailureForLog(scrapeError, scrapeProvider),
      );
    const note =
      items.length === 0
        ? // A service's refusal by its status, never its response (webToolFailureText).
          (parsed.error
            ? webToolFailureText(parsed.error, parsed.provider, "The search failed.")
            : null) ||
          parsed.note ||
          `No results from ${parsed.provider ?? "the search provider"}.`
        : scrapeError
          ? `Search returned ${items.length} result(s) but the pages could not be read. ${webToolFailureText(scrapeError, scrapeProvider, "The scrape failed.")}`
          : undefined;
    return { items, note: note ?? undefined };
  } catch (e) {
    // The search's own text was shown as the note; it goes to the server log.
    console.warn("gatherDocContext: web research failed:", failureForLog(e));
    return {
      items: undefined,
      note: `Web research failed. ${userErrorMessage(e, "The search could not be run.")}`,
    };
  }
}
