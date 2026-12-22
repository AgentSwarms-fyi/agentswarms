// One way to call a model over a resolved connection.
//
// Most providers take an OpenAI chat request at an address with a key. Amazon
// Bedrock takes its own request, signed with AWS credentials, so its
// connection carries a `send` of its own that takes the same request and
// answers in the same shape. Every surface calls a model through here, so a
// provider that works in one place works in all of them.
import { providerFetch } from "@/utils/ssrfGuard.server";

import type { OpenAICompatTransport } from "./credentials.server";

export function modelFetch(
  transport: Pick<OpenAICompatTransport, "endpointUrl" | "send">,
  init: RequestInit,
): Promise<Response> {
  return transport.send ? transport.send(init) : providerFetch(transport.endpointUrl, init);
}

/**
 * Whether a resolved connection can be called: it has a key, needs none
 * (a local Ollama), or signs its own requests. A connection saved without its
 * key is the same as none, and every surface says so the same way.
 */
export function canCallModel<T extends Pick<OpenAICompatTransport, "apiKey" | "send">>(
  transport: T | null | undefined,
  provider: string,
): transport is T {
  return !!transport && (!!transport.apiKey || !!transport.send || provider === "ollama");
}
