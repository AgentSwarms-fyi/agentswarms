// Are the OpenRouter models this app names still served?
//
//   npm run check:models
//
// The built-in default, the built-in examples and the pickers take their
// models from src/lib/openrouterModels.ts. When Google's 2.5 models were
// retired nothing here noticed: a new install's first chat failed, and so did
// the lakehouse's Draft SQL and an example swarm. This asks OpenRouter's public
// model list (no key, nothing is sent), and CI runs it every day.
//
// A list that cannot be read is said and is not a failure: a network fault is
// not a retired model.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Re-ranking models are listed apart from the ones that write text.
const LISTS = [
  "https://openrouter.ai/api/v1/models",
  "https://openrouter.ai/api/v1/models?output_modalities=rerank",
];
const SOURCE = "src/lib/openrouterModels.ts";

/** The vendor/model ids written in the app's one list. */
export function namedModels(source = readFileSync(SOURCE, "utf8")) {
  const code = source.replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
  return [...new Set([...code.matchAll(/"([a-z0-9-]+\/[a-z0-9.:_-]+)"/g)].map((m) => m[1]))];
}

/** What is wrong with the models named, given the ones served. */
export function modelProblems(named, served) {
  const byId = new Map(served.map((m) => [m.id, m]));
  return {
    gone: named.filter((id) => !byId.has(id)),
    ending: named.flatMap((id) => {
      const end = byId.get(id)?.expiration_date;
      return end ? [`${id} (until ${String(end).slice(0, 10)})`] : [];
    }),
  };
}

async function main() {
  const named = namedModels();
  if (named.length < 5) {
    console.log(
      `model check: only ${named.length} models found in ${SOURCE}; the check is broken.`,
    );
    return 1;
  }
  let served;
  try {
    served = (
      await Promise.all(
        LISTS.map(async (url) => {
          const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const { data } = await res.json();
          if (!Array.isArray(data) || data.length < 5) throw new Error("a list came back short");
          return data;
        }),
      )
    ).flat();
  } catch (e) {
    console.log(`model check: OpenRouter's list could not be read (${e.message}).`);
    return 0;
  }
  const { gone, ending } = modelProblems(named, served);
  for (const m of ending) console.log(`  ending  ${m}`);
  for (const m of gone) console.log(`  GONE    ${m}`);
  if (gone.length) {
    console.log(`Replace them in ${SOURCE}.`);
    return 1;
  }
  console.log(`model check: ${named.length} models, all served.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = await main();
