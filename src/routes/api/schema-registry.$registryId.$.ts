// The built-in schema registry's API: /api/schema-registry/<registry id>/...
//
// A Kafka client's schema.registry.url is this base URL; every path under it
// is the Confluent registry protocol, answered by
// src/utils/schemaRegistry/api.server.ts with the caller's gateway key (or a
// pipeline run's session token) deciding what they may read and change.
import { createFileRoute } from "@tanstack/react-router";

import { handleRegistryRequest } from "@/utils/schemaRegistry/api.server";

const handle = ({
  request,
  params,
}: {
  request: Request;
  params: { registryId: string; _splat?: string };
}) => handleRegistryRequest(request, params.registryId, params._splat ?? "");

export const Route = createFileRoute("/api/schema-registry/$registryId/$")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      PUT: handle,
      DELETE: handle,
    },
  },
});
