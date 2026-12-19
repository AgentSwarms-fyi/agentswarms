# Schema Registry

> Part of the [AgentSwarms docs](../README.md#documentation).

The app's own schema registry: registries hold schemas, schemas hold
versions, and a new version is kept only when it is compatible with the ones
before it under the schema's mode. People use it under **Data engineering →
Schema Registry**; Kafka serializers, deserializers, Kafka Connect converters
and tools use it through an API that speaks the Confluent schema registry
protocol; ETL pipelines read it to decode Kafka topics. The in-app handbook
page is `/docs/schema-registry`.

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

## Audit

`schema_registry.version.create`, `.version.refused`, `.version.delete`,
`.version.metadata`, `schema_registry.schema.create`, `.schema.update`,
`.schema.delete`, `schema_registry.share` and `.unshare`, each with the
registry, the schema, and `via` (page or api). A registry's own settings are
audited by the row trigger (`schema_registry.create`, `.update`, `.delete`).

## Limits

| Limit                          | Value                                   |
| ------------------------------ | --------------------------------------- |
| A definition                   | 200 KB                                  |
| References a version           | 50, nested up to 16 deep                |
| Metadata a version             | 10 pairs; key 128 characters, value 256 |
| Refused attempts kept a schema | 50                                      |
| Registry name                  | 80 characters                           |
| Schema name                    | 255 characters                          |
