// Whether the chat's model reads images, asked where it can be: OpenRouter's
// catalogue and Bedrock's say what each model takes in; every other provider
// is judged by the model's name (lib/visionModels).
//
// The catalogue is read with the caller's own OpenRouter connection (its base
// URL may be a gateway) and kept an hour per address: it is asked only for a
// turn that carries an image, and a model's inputs do not change by the minute.
import { modelReadsImages, readsImagesFromModality, type ImageSupport } from "@/lib/visionModels";
import { listBedrockModels } from "@/utils/providers/adapters/bedrock.server";
import {
  resolveBedrockConnection,
  resolveOpenAICompatTransport,
} from "@/utils/providers/credentials.server";
import type { ProviderId } from "@/utils/providers/types";
import { providerFetch } from "@/utils/ssrfGuard.server";

const KEEP_MS = 60 * 60 * 1000;
/** A catalogue that could not be read is asked again after this, not on every turn. */
const RETRY_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 5_000;

type Catalogue = { at: number; ok: boolean; inputs: Map<string, ImageSupport> };
const catalogues = new Map<string, Catalogue>();

type RawModel = {
  id?: string;
  architecture?: { modality?: string; input_modalities?: string[] };
};

/** What each listed model takes in, from a /models answer. */
export function catalogueInputs(body: unknown): Map<string, ImageSupport> {
  const out = new Map<string, ImageSupport>();
  const data = (body as { data?: unknown })?.data;
  if (!Array.isArray(data)) return out;
  for (const m of data as RawModel[]) {
    if (!m?.id) continue;
    const listed = m.architecture?.input_modalities;
    out.set(
      m.id.toLowerCase(),
      Array.isArray(listed)
        ? listed.includes("image")
        : readsImagesFromModality(m.architecture?.modality),
    );
  }
  return out;
}

async function readCatalogue(
  url: string,
  headers: Record<string, string>,
  fetcher: typeof providerFetch,
): Promise<Catalogue> {
  try {
    const res = await fetcher(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { at: Date.now(), ok: false, inputs: new Map() };
    return { at: Date.now(), ok: true, inputs: catalogueInputs(await res.json()) };
  } catch {
    return { at: Date.now(), ok: false, inputs: new Map() };
  }
}

/** What OpenRouter's catalogue says of a model, or null when it does not say. */
async function openRouterSays(
  userId: string,
  model: string,
  fetcher: typeof providerFetch,
): Promise<ImageSupport> {
  const transport = await resolveOpenAICompatTransport({ userId, provider: "openrouter" });
  if (!transport) return null;
  const url = transport.endpointUrl.replace(/\/chat\/completions\/?$/, "/models");
  let cat = catalogues.get(url);
  if (!cat || Date.now() - cat.at > (cat.ok ? KEEP_MS : RETRY_MS)) {
    cat = await readCatalogue(
      url,
      {
        ...(transport.apiKey ? { Authorization: `Bearer ${transport.apiKey}` } : {}),
        ...(transport.extraHeaders ?? {}),
      },
      fetcher,
    );
    catalogues.set(url, cat);
  }
  return cat.inputs.get(model.toLowerCase()) ?? null;
}

/** What Bedrock says of a model in the caller's region, or null when it does not say. */
async function bedrockSays(userId: string, model: string): Promise<ImageSupport> {
  try {
    const connection = await resolveBedrockConnection(userId);
    if (!connection) return null;
    const m = (await listBedrockModels(connection)).find((x) => x.id === model);
    return m ? m.readsImages : null;
  } catch {
    return null; // no permission to list: the name decides
  }
}

/** Whether `model` on `provider` reads images, as best this app can tell. */
export async function imageSupport(args: {
  userId: string;
  provider: ProviderId;
  model: string;
  fetcher?: typeof providerFetch;
}): Promise<ImageSupport> {
  if (args.provider === "openrouter") {
    const said = await openRouterSays(args.userId, args.model, args.fetcher ?? providerFetch);
    if (said !== null) return said;
  }
  if (args.provider === "bedrock") {
    const said = await bedrockSays(args.userId, args.model);
    if (said !== null) return said;
  }
  return modelReadsImages(args.provider, args.model);
}
