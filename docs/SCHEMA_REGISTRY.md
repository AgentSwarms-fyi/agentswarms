# Schema Registry

> Part of the [AgentSwarms docs](../README.md#documentation).

The app's own schema registry: registries hold schemas, schemas hold
versions, and a new version is kept only when it is compatible with the ones
before it under the schema's mode. People use it under **Data engineering →
Schema Registry**; Kafka serializers, deserializers, Kafka Connect converters
and tools use it through an API that speaks the Confluent schema registry
protocol; ETL pipelines read it to decode Kafka topics. A registry can also
be **connected**: one the team already runs elsewhere, shown on the same
pages (below). The in-app handbook page is `/docs/schema-registry`.

## Model

| Table                      | One row is                                                                                                                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema_registries`        | A registry: owner, name (unique per owner), description, the mode new schemas start with.                                                                                                                   |
| `schema_registry_schemas`  | A schema (the protocol's "subject"): name, format (Avro, Protobuf, JSON Schema; fixed), mode, read-only ("Disabled"), checkpoint, description.                                                              |
| `schema_registry_versions` | A version: number, id (`global_id`), definition, references, fingerprint, metadata, who and from where. A refused attempt is a row too: status `failed`, no number or id, its reasons and an attempt count. |

- **Ids.** `global_id` is the number a message's Confluent framing carries
  (a zero byte, four bytes of id). It comes from one sequence for the whole
  install; one definition registered under two schemas of a registry shares
  one id, as protocol clients expect.
- **Identity.** A definition's fingerprint is a hash of its format, its text
  with spacing, key order (JSON) and comments (Protobuf) taken out, and its
  references. Registering a definition a live version already has returns
  that version.
- **Numbers.** `schema_registry_add_version()` takes the next number under the
  schema row's lock and refuses (`schema_registry_conflict`) when another
  writer kept a version since the caller checked; the server checks again.
  Numbers are never reused, soft-deleted versions included.
- **Refused attempts.** `schema_registry_record_failure()` keeps one row per
  distinct refused definition, counting repeats, at most 50 a schema. A
  later version with the same text replaces its refused row.

Row-level security lets an owner, and anyone the registry is shared with
(`iam_resource_grants`, resource type `schema_registry`), read; every write
goes through the server, because a version is kept only after its check
(`src/utils/schemaRegistry/core.server.ts`). The migration is
`supabase/migrations/20261231040000_schema_registry.sql`.

## Compatibility

Seven modes by the protocol's names (BACKWARD, BACKWARD_TRANSITIVE, FORWARD,
FORWARD_TRANSITIVE, FULL, FULL_TRANSITIVE, NONE) and an eighth on the page,
**Disabled**, which is the schema's read-only flag (the protocol's READONLY
mode). A plain mode checks the new version against the newest one; a
transitive ("all versions") mode against every version from the checkpoint
on. Changing the mode moves the checkpoint to the newest version.

The rules live in `src/utils/schemaRegistry/` and are pure:

- `avro.ts`: the Avro specification's schema resolution (fields by name or
  alias, defaults, promotions, unions, enums with defaults, fixed sizes,
  named types from references, recursion).
- `protobuf.ts`: a `.proto` reader (proto2 and proto3: packages, imports,
  nested messages and enums, oneofs, maps, labels; the google.protobuf
  well-known types) and the wire's rules (fields by number, kinds within one
  wire type, messages that disappear, required fields, fields moved together
  into a oneof).
- `jsonSchema.ts`: whether every document the writer's schema accepts, the
  reader's does too, keyword by keyword; open and closed objects
  (additionalProperties) as Confluent's rules treat them; a keyword it does not
  model that differs is reported as not provable, never passed.
- `compat.ts`: the modes, reading a definition with its references, and the
  check. `tests/unit/schemaRegistryCompat.test.ts` holds the cases.

## The API

Base URL: `/api/schema-registry/<registry id>` (the registry page shows it).
Requests and answers are the protocol's, with content type
`application/vnd.schemaregistry.v1+json`.

**Who.** A gateway key (`gw_…`, Integrations → LLM gateway → API access) sent as `Bearer`, or
as the password of `Basic` auth (what `basic.auth.user.info` sends). Scope
`schemas` reads every registry the key's owner may read; `schemas_write` also
registers, changes modes and deletes, in the owner's own registries only. A
pipeline run reads with its session token. Keys are checked by
`authenticateGatewayKey`, so revocation, expiry, seat licensing and the key's
rate limit apply as on the gateway.

| Method and path                                                 | Answers                                                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| GET `/subjects`                                                 | Schemas with a live version (`?deleted=true` adds soft-deleted ones).                       |
| GET `/subjects/{s}/versions`                                    | Version numbers.                                                                            |
| GET `/subjects/{s}/versions/{v}` and `/schema`, `/referencedby` | A version (`latest` or `-1` for the newest); its raw definition; ids that reference it.     |
| POST `/subjects/{s}/versions`                                   | Register. Makes the schema with the registry's default mode when it is new. Answers `{id}`. |
| POST `/subjects/{s}`                                            | Which version a definition is.                                                              |
| GET `/schemas/ids/{id}` and `/schema`, `/versions`, `/subjects` | The definition behind an id, and where it is used.                                          |
| GET `/schemas/types`                                            | The formats.                                                                                |
| POST `/compatibility/subjects/{s}/versions[/{v}]`               | `{is_compatible}`, with `messages` when `verbose=true`.                                     |
| GET, PUT `/config`; GET, PUT, DELETE `/config/{s}`              | The registry's default mode; a schema's mode (DELETE returns it to the default).            |
| GET `/mode`; GET, PUT `/mode/{s}`                               | READWRITE or READONLY.                                                                      |
| DELETE `/subjects/{s}`, `/subjects/{s}/versions/{v}`            | Soft delete; `permanent=true` afterwards removes for good.                                  |

Error bodies are `{error_code, message}` with the protocol's codes: 40101
credentials, 40301 scope or a shared registry, 40401 subject, 40402 version,
40403 schema, 40404 and 40406 soft-deleted, 40405 permanent delete before
soft, 409 incompatible (the reasons follow), 42201 invalid definition, 42202
version, 42203 mode, 42205 read-only, 42206 referenced by another version,
50001 internal. Protobuf is served as `.proto` text only; `format=serialized`
is refused (42201) so a client falls back to the text.

## Pipelines

A Kafka source with **Payload: Schema registry** may pick a built-in registry
(`registry_builtin`, the registry's id) instead of a URL. The run gets
`ETL_<NODE>_REGISTRY_URL` pointing at the app's internal address and reads
with its own session token: no secrets and no egress allow-list entry. The
pipeline's owner must be able to read the registry when the run starts, or
the run fails before it starts, naming why. **Check the registry** on the node
reads a built-in registry from the database (`checkBuiltinRegistry`).

## Connected registries

`schema_registries.kind` is `builtin` (kept here) or `connected`. A connected
registry's schemas stay in the registry it names; how to reach it is in
`schema_registry_connections` (migration
`20261231050000_schema_registry_connections.sql`): the address, the sign-in
(`none`, `basic` or `bearer`, by the NAMES of the owner's secrets), whether
its owner allows changes from here (`allow_writes`, off by default), and what
the app found the last time it reached it. Row level security is on with no
policies and no grants to signed-in users: the server alone reads it.

The server side is `src/utils/schemaRegistry/remote.server.ts` (the client),
`connected.server.ts` (the page's views, in the same shapes as a registry
kept here) and `remoteRules.ts` (the pure rules).

- **Reaching it.** The app calls it as the registry's owner, only when its
  host is one a pipeline run could reach (the sandbox egress allow-list, the
  platform's own hosts, or a host that bypasses the proxy); metadata and
  link-local addresses are refused whatever the list says, and every redirect
  hop is checked. The secrets are resolved when a call is made, for that host;
  their values never reach a page, a share or a run. Answers are capped at
  4 MB and 15 seconds.
- **The page.** Subjects listed by name; for the first 200, format, newest
  version and id, how many versions and compatibility, kept a minute per
  registry (Refresh asks again). A schema's newest 50 versions, with field
  changes read here. Check compatibility is the registry's own verdict
  (`POST /compatibility/subjects/{name}/versions`, falling back to
  `/versions/latest` on a registry without the first); when it refuses, the
  reasons are also read here with the built-in rules under the subject's
  mode, beside the registry's own words ("The registry says: ..."). With `allow_writes`,
  its owner registers versions, adds schemas and sets a schema's
  compatibility there; deleting is left to the registry. A schema's page key
  is `<registry id>:<subject>` (`keys.ts`).
- **The app's address.** `/api/schema-registry/<registry id>` passes reads and
  the two lookups that keep nothing (`POST /subjects/{name}`,
  `POST /compatibility/...`) on to the registry, with only the protocol's own
  query keys; registering, configuring and deleting are refused (40301). A
  definition by id is kept in memory, so a run decoding many messages asks
  once.
- **Pipelines.** A Kafka node picks a connected registry like a built-in one
  (`registry_builtin`); the run reads through the app's address with its own
  session token. **Check the registry** asks it through its connection.
- **Sharing.** People it is shared with read it through the owner's
  connection; they never see the secrets' names.

## Audit

`schema_registry.version.create`, `.version.refused`, `.version.delete`,
`.version.metadata`, `schema_registry.schema.create`, `.schema.update`,
`.schema.delete`, `schema_registry.share` and `.unshare`, each with the
registry, the schema, and `via` (page or api). A registry's own settings are
audited by the row trigger (`schema_registry.create`, `.update`, `.delete`).
A connection's are audited by the server: `schema_registry.connection.create`
and `.update`, naming the host, the sign-in kind, whether changes are allowed
and whether the secrets changed, never the secrets; changes made in a
connected registry from here are `.version.create` and `.schema.update` with
`connected: true`.

## Limits

| Limit                            | Value                                   |
| -------------------------------- | --------------------------------------- |
| A definition                     | 200 KB                                  |
| References a version             | 50, nested up to 16 deep                |
| Metadata a version               | 10 pairs; key 128 characters, value 256 |
| Refused attempts kept a schema   | 50                                      |
| Registry name                    | 80 characters                           |
| Schema name                      | 255 characters                          |
| Connected schemas read in detail | 200; the rest by name                   |
| Connected versions read          | The newest 50                           |
| A connected registry's answer    | 4 MB, within 15 seconds                 |
