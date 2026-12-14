// Turn a pipeline's Python traceback into something a person can act on.
//
// A failing ETL node reports whatever the runtime printed, and the runtime is
// pandas/boto/fsspec — so the operator gets forty frames of library internals
// ending in a sentence like `PermissionError: Forbidden`. That is the truth and
// it is nearly useless: it does not say which source failed, what "Forbidden"
// means for an object store, or what to change.
//
// These are the failures that actually happen, each phrased as the thing to go
// and fix. The raw text is never discarded — the explanation is prepended and
// the traceback stays underneath, because the traceback is what you need once
// the obvious cause is ruled out.
//
// Returns null for anything unrecognised, so an unfamiliar error passes through
// untouched rather than being mislabelled with a confident guess.

export type EtlErrorExplanation = {
  /** One or two sentences naming the cause and the fix. */
  summary: string;
  /** Short slug, for tests and telemetry. */
  kind: string;
};

/**
 * The sandbox has no route to the host's loopback, and `localhost` inside a
 * container is the container. This is the single most common object-store
 * misconfiguration in this app, and it is already called out in
 * docs/ETL_PIPELINES.md — but only where someone reads it *before* hitting it.
 */
function looksLoopback(text: string): boolean {
  return /127\.0\.0\.1|\blocalhost\b|::1\b/.test(text);
}

export function explainEtlError(raw: string | null | undefined): EtlErrorExplanation | null {
  const text = String(raw ?? "");
  if (!text.trim()) return null;

  // ── The egress proxy's own refusal ───────────────────────────────────────
  // It answers 407 "Request rejected by proxy" and names the host in its body
  // and in X-Smokescreen-Error ("Egress proxying is denied to host '…'"), which
  // a library inside the sandbox may print as anything from a ProxyError to an
  // authentication failure. First, so an S3 or DuckDB rule does not send you
  // after credentials that are fine.
  //
  // Over plain HTTP, Python's urllib prints only the status's standard name,
  // "HTTP Error 407: Proxy Authentication Required" (seen live from a kernel).
  // The proxy asks no one for credentials, so here a 407 is always a refusal.
  {
    const named = /Egress proxying is denied to host '([^'\s]+)'/i.exec(text);
    if (
      named ||
      /Request rejected by proxy/i.test(text) ||
      /\b407\b[^\n]{0,40}Proxy Authentication Required/i.test(text)
    ) {
      // requests says which URL it was refused ("… for url: http://host/…").
      const fromUrl = /\bfor url: https?:\/\/(?:[^@\s/]*@)?(\[[^\]\s]+\]|[^:/\s]+)/i.exec(text);
      const host = (named?.[1] ?? fromUrl?.[1])?.replace(/:\d+$/, "");
      return {
        kind: "egress_blocked",
        summary:
          (host
            ? `The egress proxy refused ${host}: it is not on this install's allow-list. `
            : "The egress proxy refused a host this run tried to reach: it is not on this install's allow-list. ") +
          "A sandbox reaches only listed hosts; add it under Admin → Developer runtime → egress allow-list, then run again.",
      };
    }
  }

  // ── Object storage ───────────────────────────────────────────────────────
  // Order matters: a 403 mentioning ListObjectsV2 is a permissions problem,
  // while "NoSuchBucket" is a naming one, and both can carry a 40x.
  const isS3 = /s3fs|botocore|aiobotocore|ClientError|fsspec/.test(text);

  if (isS3 && /NoSuchBucket|Bucket does not exist/i.test(text)) {
    return {
      kind: "s3_no_such_bucket",
      summary:
        "The bucket named on this source does not exist at that endpoint. Check the " +
        "bucket name on the storage source, and that it points at the endpoint you " +
        "think it does.",
    };
  }

  if (isS3 && /InvalidAccessKeyId|does not exist in our records/i.test(text)) {
    return {
      kind: "s3_unknown_key",
      summary:
        "The object store does not recognise this source's access key. Re-enter the " +
        "access key and secret on the storage source — a key that was valid for a " +
        "previous object store stops working the moment that store is replaced.",
    };
  }

  if (isS3 && /NoCredentialsError|Unable to locate credentials/i.test(text)) {
    return {
      kind: "s3_no_credentials",
      summary:
        "No credentials reached the sandbox for this source. Open the storage source " +
        "and save its access key and secret again.",
    };
  }

  if (isS3 && /\b(403|Forbidden|SignatureDoesNotMatch|AccessDenied)\b/.test(text)) {
    const listing = /ListObjectsV2|_lsdir|_glob|_find/.test(text);
    return {
      kind: "s3_forbidden",
      summary:
        `The object store rejected this source's credentials${listing ? " when listing the path" : ""}. ` +
        "Either the access key and secret are wrong — most often because the store was " +
        "recreated since the source was set up, which invalidates the old key — or the " +
        "key is valid but not allowed to read this bucket. Re-enter the credentials on " +
        "the storage source and try again.",
    };
  }

  // ── Reachability ─────────────────────────────────────────────────────────
  if (
    /EndpointConnectionError|Could not connect to the endpoint|Connection refused|Name or service not known|Temporary failure in name resolution|Failed to establish a new connection/i.test(
      text,
    )
  ) {
    return {
      kind: "endpoint_unreachable",
      summary: looksLoopback(text)
        ? "The endpoint could not be reached because it points at loopback. Inside the " +
          "sandbox, 127.0.0.1 and localhost mean the sandbox itself, not your machine — " +
          "bind the service to 0.0.0.0 and use the host's LAN address instead."
        : "The endpoint could not be reached from the sandbox. Kernels reach the network " +
          "only through the egress proxy, so confirm the host is up and that its address " +
          "is on the allow-list under Admin → Developer runtime.",
    };
  }

  // A CRM host that nobody added to the allow-list. The proxy's 403 says
  // nothing about which host or why, and "add api.hubapi.com under Admin →
  // Developer runtime" is the whole fix — so name it rather than making
  // somebody correlate a bare 403 with a proxy they had forgotten exists.
  {
    // Either the proxy's own words, or the hint the SaaS target raises when
    // it sees a 403 with a non-JSON body — found live, where the old proxy's
    // deny page named neither the host nor the word Forbidden.
    const m =
      /looks like the egress proxy[^\n]*?add ([A-Za-z0-9._:-]+) to the allow-list/i.exec(text) ??
      /(?:ProxyError|Tunnel connection failed|403 Forbidden)[^\n]*?((?:api\.hubapi\.com)|(?:[a-z0-9-]+\.my\.salesforce\.com))/i.exec(
        text,
      );
    if (m) {
      return {
        kind: "egress_blocked_saas",
        summary:
          `The egress proxy blocked ${m[1]}. A sandbox may only reach hosts on the allow-list — ` +
          "add it under Admin → Developer runtime → egress allow-list, then run again.",
      };
    }
  }

  // A proxy denial with no body worth reading (the old proxy's 403), which
  // DuckDB in particular reports as an authentication failure — sending you
  // after credentials that are fine.
  if (/Failed to download extension|HTTP 403.*extension/i.test(text)) {
    return {
      kind: "egress_blocked_extension",
      summary:
        "The DuckDB extension registry was blocked by the egress proxy, not by DuckDB. " +
        "Add .duckdb.org to the allow-list under Admin → Developer runtime — or rebuild the " +
        "runtime image, which ships these extensions and downloads nothing.",
    };
  }

  // ── Python environment ───────────────────────────────────────────────────
  const missing = /ModuleNotFoundError: No module named ['"]([^'"]+)['"]/.exec(text);
  if (missing) {
    return {
      kind: "missing_module",
      summary:
        `The pipeline needs the Python package "${missing[1]}", which is not installed in ` +
        "the runtime. Add it to the pipeline's requirements, and make sure PyPI is " +
        "reachable through the egress allow-list.",
    };
  }

  // ── Data shape ───────────────────────────────────────────────────────────
  const badKey = /KeyError: ['"]([^'"]+)['"]/.exec(text);
  if (badKey) {
    return {
      kind: "missing_column",
      summary:
        `A step referenced the column "${badKey[1]}", which is not in the frame at that ` +
        "point. Preview the node before it to see the columns it actually produces — a " +
        "rename or a dropped column upstream is the usual cause.",
    };
  }

  if (/No files match|IndexError: list index out of range.*frames|frames\[0\]/.test(text)) {
    return {
      kind: "no_files_matched",
      summary:
        "The source path matched no objects, so there was nothing to read. Check the " +
        "path pattern against what is actually in the bucket — a leading slash or a " +
        "wrong prefix silently matches nothing.",
    };
  }

  return null;
}

/**
 * The message a preview or run shows: the explanation first, the raw text kept
 * underneath. Never drops detail — an explanation that turns out to be the
 * wrong guess would otherwise hide the evidence that proves it wrong.
 */
export function etlErrorMessage(raw: string | null | undefined): string {
  const text = String(raw ?? "").trim();
  const explained = explainEtlError(text);
  if (!explained) return text || "Preview failed";
  return `${explained.summary}\n\n${text}`;
}
