import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Steps,
  Table,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/schema-registry")({
  head: () => ({
    meta: [
      { title: "Schema Registry — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Keep the schemas your streams' messages are written with: registries, schemas and versions, the eight compatibility modes and the checkpoint, comparing versions, metadata, the registry API for Kafka clients, pipelines, sharing and deleting.",
      },
      { property: "og:title", content: "Schema Registry — AgentSwarms Documentation" },
      { property: "og:description", content: "Schemas for your streams, checked on every change." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/schema-registry" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/schema-registry" }],
  }),
  component: SchemaRegistryDocs,
});

function SchemaRegistryDocs() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Schema Registry"
        description="Keep the shape of your streams' messages in one place, check every change before producers use it, and read topics in pipelines by schema id."
      />
      <P>
        A <strong>registry</strong> holds <strong>schemas</strong>; each schema holds its{" "}
        <strong>versions</strong>. A message on a Kafka topic carries the id of the version it was
        written with, so a consumer reads it with exactly that version. A new version is kept only
        when it is compatible with the versions before it under the schema&apos;s mode, so a change
        that would break the readers is refused before any producer writes with it. Find it under{" "}
        <strong>Data engineering → Schema Registry</strong>.
      </P>

      <H2 id="before">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Nothing to install: the registry is part of the app, and its data lives in its database.
          </>,
          <>
            For producers and consumers outside the app, a gateway key with the{" "}
            <strong>schemas</strong> scope (read) or <strong>schemas_write</strong> (also register),
            made under <strong>Integrations → LLM gateway → API access</strong> (
            <DocLink to="/docs/gateway">AI Gateway</DocLink>).
          </>,
          <>
            For a pipeline that reads a topic, a Kafka source in{" "}
            <DocLink to="/docs/etl/building#streams">an ETL pipeline</DocLink>.
          </>,
        ]}
      />

      <H2 id="registries">Registries</H2>
      <P>
        A registry is a home for the schemas of one team, product or environment:
        <C>orders-prod</C>, <C>orders-test</C>. <strong>New registry</strong> asks for a name, an
        optional description, and the mode new schemas start with. Its page shows its schemas and
        its <strong>address</strong>, the base URL producers and consumers are given; the address
        carries the registry&apos;s id, so renaming it changes nothing for them.
      </P>
      <Shot
        src="/docs-shots/schema-registry/registry.png"
        alt="The shop-dev registry: Edit, Share, Delete and New schema; the Connect producers and consumers card with Make a key, the registry's address and Copy address; and its schemas with their format, latest version and id, and how many versions and refused attempts each has"
        width={694}
        height={744}
        caption="A registry's page: the address its clients are given, and its schemas."
      />
      <Table
        headers={["On the registry's page", "What it does"]}
        rows={[
          [
            "Connect producers and consumers",
            "The address, with Copy, and the client settings to paste (below).",
          ],
          ["New schema", "A schema and its first version (owner only)."],
          ["Edit", "Its name, description and the mode new schemas start with."],
          [
            "Share",
            "People (by email) and groups who may read it, on the page and through the API with their own keys.",
          ],
          [
            "Delete",
            "The registry and every schema and version in it. You type its name to confirm; nothing can bring it back.",
          ],
        ]}
      />

      <H2 id="schemas">Schemas and their first version</H2>
      <P>
        A schema is named as its producers name it. The Kafka convention, which serializers follow
        by default, is <C>&lt;topic&gt;-value</C> for a topic&apos;s message values and{" "}
        <C>&lt;topic&gt;-key</C> for its keys: <C>shop-orders-value</C>.
      </P>
      <FieldList
        items={[
          { name: "Name", body: "1 to 255 characters. Unique in the registry." },
          {
            name: "Format",
            body: "Avro, Protobuf (proto2 and proto3) or JSON Schema (drafts 4 to 2020-12). Fixed once the schema exists.",
          },
          { name: "Compatibility", body: "One of eight modes (next section). Changeable later." },
          {
            name: "First version",
            body: 'The definition: Avro\'s JSON, the .proto file, or the JSON Schema document. It is read before anything is kept, and a mistake is named with where it is: Order.total: the type "Money" is not defined here or in a reference.',
          },
          {
            name: "References",
            body: 'Other schemas in the same registry this one uses, each a name, a schema and a version (or latest, pinned to its number when kept). The name is an Avro type\'s full name (shop.Money), a Protobuf import path ("money.proto") or a JSON Schema $ref (money.json). The google/protobuf well-known types need no reference.',
          },
          { name: "Metadata", body: "Up to 10 key and value pairs on the version (below)." },
        ]}
      />

      <H2 id="compatibility">Compatibility modes</H2>
      <P>
        The mode says what a new version must keep working. <strong>Backward</strong> is the default
        and the safe choice when consumers upgrade first; <strong>Forward</strong> when producers
        do.
      </P>
      <Table
        headers={["Mode", "A new version is kept when", "So you may"]}
        rows={[
          [
            "Backward (recommended)",
            "readers on it can read data written with the version before",
            "delete fields, add optional ones (with a default)",
          ],
          [
            "Backward, all versions",
            "the same, for every version since the checkpoint",
            "the same, with no old version left behind",
          ],
          [
            "Forward",
            "readers on the version before can read data written with it",
            "add fields, delete optional ones",
          ],
          ["Forward, all versions", "the same, for every version since the checkpoint", "the same"],
          ["Full", "both, against the version before", "add or delete optional fields only"],
          ["Full, all versions", "both, against every version since the checkpoint", "the same"],
          ["None", "always: nothing is checked", "anything; readers may break"],
          ["Disabled", "never: no new versions", "nothing; the ones there are stay readable"],
        ]}
      />
      <P>
        The checks are each format&apos;s own rules, so a change is judged by what it does to the
        bytes:
      </P>
      <Table
        headers={["Format", "How a reader reads a writer's data"]}
        rows={[
          [
            "Avro",
            "The specification's schema resolution: fields by name (or alias), a field the reader needs and the writer lacks must have a default, int widens to long, float and double, string and bytes read each other, an enum symbol the reader lacks needs the reader's default, union branches by type.",
          ],
          [
            "Protobuf",
            "The wire: fields by number, so a rename is fine; a field may change within its wire type (int32 to int64, string to bytes) but not across; a message type may not disappear; a required field (proto2) may not appear or vanish; fields may not move together into a oneof.",
          ],
          [
            "JSON Schema",
            "What each accepts: every document the writer's schema accepts, the reader's must too. A property the reader requires must be required by the writer; integer widens to number; bounds may only widen. An object is open unless it says additionalProperties: false, and adding a property to an open object breaks backward, because old data may already hold that property in another shape: close the object to add properties freely.",
          ],
        ]}
      />
      <H3 id="checkpoint">The checkpoint</H3>
      <P>
        The &ldquo;all versions&rdquo; modes compare with every version from the{" "}
        <strong>checkpoint</strong> on, version 1 to begin with. Changing a schema&apos;s mode moves
        the checkpoint to the newest version, so the new rule is judged from there and the versions
        kept under the old one are not checked again; <strong>Settings</strong> can set it to any
        version. Deleting the checkpoint version moves it to the next one.
      </P>

      <H2 id="new-version">Registering a new version</H2>
      <Steps
        items={[
          {
            title: "Open the schema, then New version",
            body: "The editor starts from the newest version, with its references.",
          },
          {
            title: "Check compatibility",
            body: "Reads the definition and checks it under the schema's mode without keeping anything. It says compatible, or each reason it is not, the field changes against the newest version (added coupon (null|string)), or that this definition already is a version.",
          },
          {
            title: "Compare with the newest version",
            body: "The two side by side: changed lines tinted, added and removed marked.",
          },
          {
            title: "Register version",
            body: "Checks again and keeps it as the next number, with the id its messages will carry. A definition that is the same as a version, apart from spacing, key order or comments, is that version: nothing new is kept.",
          },
        ]}
      />
      <Shot
        src="/docs-shots/schema-registry/check.png"
        alt="New version of shop-orders-value after Check compatibility: the reference to shop-money version 1, the mode Full, all versions, checked from version 2, and a Not compatible note: added region (string); it cannot read data written with version 2 because Order.region has no default; registering it would be refused and the attempt kept"
        width={694}
        height={484}
        caption="A check that changes nothing: the field changes, each reason, and what registering would do."
      />
      <P>
        A version that is refused is <strong>kept as a refused attempt</strong>, with its reasons
        and how many times it was tried, whether it came from the page or from a producer. It has no
        number and no id; it shows on the Versions tab, so a producer&apos;s refused change can be
        read, compared and fixed. Up to 50 are kept a schema, the oldest going first.
      </P>
      <Shot
        src="/docs-shots/schema-registry/versions.png"
        alt="The shop-orders-value schema: tiles for latest version 2, id 3, compatibility Full, all versions, checkpoint version 2 and read by 0 pipeline nodes; the Versions tab lists two refused attempts with their reasons, version 2 (the checkpoint, id 3, added coupon, source: checkout) and version 1 (id 2, owner: payments)"
        width={704}
        height={594}
        caption="A schema's versions, newest first. Refused attempts carry their reason and how often they were tried; versions carry their id and metadata."
      />

      <H2 id="compare">Comparing versions</H2>
      <P>
        The <strong>Compare</strong> tab puts any two versions side by side, refused attempts
        included; <strong>Compare with the one before</strong> on a version opens it there. Avro and
        JSON Schema are laid out indented so key order does not show as a change.
      </P>
      <Shot
        src="/docs-shots/schema-registry/compare.png"
        alt="Compare, version 1 to version 2 of shop-orders-value: the two definitions side by side with line numbers, the lines adding the optional coupon field marked with a plus and tinted green on the version 2 side"
        width={694}
        height={716}
        caption="Version 1 against version 2: the coupon field's eight lines added, the rest the same."
      />

      <H2 id="metadata">Metadata</H2>
      <P>
        Each version carries up to 10 key and value pairs (key up to 128 characters, value up to
        256), such as <C>owner: payments</C> or <C>source: checkout-service</C>: notes for people
        and tools that never change the schema. Set them when registering, or later with{" "}
        <strong>Metadata</strong> on the version. A producer registering through the API can send
        them as <C>metadata.properties</C>.
      </P>

      <H2 id="connect">Connecting producers and consumers</H2>
      <P>
        A registry&apos;s address speaks the Confluent schema registry protocol, so Kafka
        serializers and deserializers, Kafka Connect converters and the tools built on them use it
        as they are, with the address as <C>schema.registry.url</C>. They sign in with a gateway
        key, sent as the password of basic auth or as a Bearer token:
      </P>
      <Code lang="properties">{`schema.registry.url=https://<your app>/api/schema-registry/<registry id>
basic.auth.credentials.source=USER_INFO
basic.auth.user.info=key:<gateway key with the schemas scope>`}</Code>
      <Table
        headers={["Key scope", "What it may do"]}
        rows={[
          [
            "schemas",
            "Read every registry its owner may read: subjects, versions, ids, look a definition up, check compatibility.",
          ],
          [
            "schemas_write",
            "Also register versions (checked like the page's), change a schema's mode, and delete, in its owner's own registries.",
          ],
        ]}
      />
      <P>
        A registry shared with someone is read with their own keys, never changed. Every call is
        limited per key like the rest of the gateway, and every registration, refusal, change and
        delete is in the audit log as <C>schema_registry.*</C> with who did it and from where.
      </P>
      <Table
        headers={["Path under the address", "What it answers"]}
        rows={[
          ["GET /subjects", "The schemas that have a version."],
          ["GET /subjects/{name}/versions", "Its version numbers."],
          [
            "GET /subjects/{name}/versions/{n or latest}",
            "One version: subject, version, id, schema, schemaType, references.",
          ],
          [
            "POST /subjects/{name}/versions",
            "Register (the schema is made if it is new); answers its id, or 409 with the reasons.",
          ],
          ["POST /subjects/{name}", "Which version a definition is."],
          ["GET /schemas/ids/{id}", "The definition behind an id (what a deserializer asks)."],
          ["GET /schemas/ids/{id}/versions", "The schemas and versions that carry an id."],
          [
            "POST /compatibility/subjects/{name}/versions/{n or latest}",
            "Whether a definition may follow that version (verbose=true for reasons).",
          ],
          [
            "GET, PUT, DELETE /config/{name}",
            "A schema's mode; /config is the registry's default for new schemas.",
          ],
          ["GET, PUT /mode/{name}", "READONLY is the page's Disabled; READWRITE takes versions."],
          [
            "DELETE /subjects/{name}[/versions/{n}]",
            "Soft delete; again with permanent=true to remove for good.",
          ],
        ]}
      />
      <Callout kind="info" title="The wire format">
        Messages carry the Confluent framing: a zero byte, the four-byte id, then the payload (for
        Protobuf, the message indexes first). Ids are numbers unique to the app; one definition
        registered under two schemas of a registry has one id. Protobuf is served as its .proto text
        only.
      </Callout>

      <H2 id="pipelines">Reading a topic in a pipeline</H2>
      <P>
        On a Kafka source, set <strong>Payload</strong> to <strong>Schema registry</strong> and pick
        the registry under <strong>Registry</strong>: one of yours, one shared with you, or another
        registry by its address. A built-in registry needs no egress allow-list entry and no
        secrets: the run reads it through the app as the pipeline&apos;s owner, who must still be
        able to read it when the run starts. <strong>Check the registry</strong> reads the
        topic&apos;s value schema and its newest versions there and then. Unreadable messages go
        where the node says (<DocLink to="/docs/etl/building#streams">Streams</DocLink>), and the
        schema page&apos;s <strong>Read by</strong> tab lists your pipelines that read it.
      </P>

      <H2 id="deleting">Deleting</H2>
      <Table
        headers={["What", "From the page", "Through the API"]}
        rows={[
          [
            "A version",
            "Deleted for good, after asking. A schema's only version is not: delete the schema.",
            "Soft first (hidden, ?deleted=true shows it), then permanent=true removes it.",
          ],
          [
            "A schema",
            "Every version, after you type its name.",
            "DELETE /subjects/{name}: soft, then permanent.",
          ],
          ["A refused attempt", "Deleted, after asking.", "—"],
        ]}
      />
      <P>
        A version another schema&apos;s version references stays until that one goes: the refusal
        names how many reference it. Messages written with a deleted version&apos;s id can no longer
        be read through the registry.
      </P>

      <H2 id="limits">Limits</H2>
      <Table
        headers={["Limit", "Value"]}
        rows={[
          ["A definition", "200 KB"],
          ["References a version", "50, nested up to 16 deep"],
          ["Metadata a version", "10 pairs; key 128 characters, value 256"],
          ["Refused attempts kept a schema", "50, the oldest going first"],
          ["Registry name", "80 characters: letters, digits, spaces, dots, dashes, underscores"],
          ["Schema name", "255 characters"],
        ]}
      />

      <NextPrev current="/docs/schema-registry" />
    </>
  );
}
