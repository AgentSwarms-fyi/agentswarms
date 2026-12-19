// The built-in schema registry's rules, on real schemas: reading a
// definition, and whether one version may follow another under each mode.
// Avro by its specification's resolution rules, JSON Schema by what each
// accepts, Protobuf by the wire. Pure: no database.
import { describe, expect, it } from "vitest";

import {
  canonicalDefinition,
  checkCompatibility,
  parseSchema,
  SchemaDefinitionError,
  topFields,
  type CompatibilityMode,
  type ParsedSchema,
  type ResolvedReference,
  type SchemaFormat,
} from "@/utils/schemaRegistry/compat";
import { diffLines, diffSummary } from "@/utils/schemaRegistry/lineDiff";

const avro = (fields: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "record", name: "Order", namespace: "shop", fields, ...extra });

function follows(
  format: SchemaFormat,
  mode: CompatibilityMode,
  next: string,
  ...before: string[]
): { compatible: boolean; messages: string[] } {
  const previous = before
    .map((d, i) => ({ version: i + 1, parsed: parseSchema(format, d) }))
    .reverse();
  return checkCompatibility(mode, parseSchema(format, next), previous);
}

describe("Avro", () => {
  const v1 = avro([
    { name: "id", type: "string" },
    { name: "qty", type: "int" },
  ]);

  it("an optional field with a default may be added under every mode", () => {
    const v2 = avro([
      { name: "id", type: "string" },
      { name: "qty", type: "int" },
      { name: "coupon", type: ["null", "string"], default: null },
    ]);
    for (const m of ["BACKWARD", "FORWARD", "FULL"] as const) {
      expect(follows("AVRO", m, v2, v1)).toEqual({ compatible: true, messages: [] });
    }
  });

  it("a field without a default breaks backward: new readers cannot fill it from old data", () => {
    const v2 = avro([
      { name: "id", type: "string" },
      { name: "qty", type: "int" },
      { name: "region", type: "string" },
    ]);
    const r = follows("AVRO", "BACKWARD", v2, v1);
    expect(r.compatible).toBe(false);
    expect(r.messages[0]).toBe(
      "It cannot read data written with version 1: Order.region: the reader needs this field, it has no default, and the writer does not write it",
    );
    expect(follows("AVRO", "FORWARD", v2, v1).compatible).toBe(true);
  });

  it("removing a field breaks forward when old readers have no default for it", () => {
    const v2 = avro([{ name: "id", type: "string" }]);
    expect(follows("AVRO", "BACKWARD", v2, v1).compatible).toBe(true);
    const f = follows("AVRO", "FORWARD", v2, v1);
    expect(f.messages[0]).toBe(
      "Version 1 cannot read data written with it: Order.qty: the reader needs this field, it has no default, and the writer does not write it",
    );
  });

  it("promotes as the specification does: int to long, never back", () => {
    const wide = avro([
      { name: "id", type: "string" },
      { name: "qty", type: "long" },
    ]);
    expect(follows("AVRO", "BACKWARD", wide, v1).compatible).toBe(true);
    expect(follows("AVRO", "FORWARD", wide, v1).messages[0]).toContain(
      "Order.qty: a long cannot be read as a int",
    );
  });

  it("a reader's union takes a writer's branch; a writer's union needs every branch readable", () => {
    const opt = avro([
      { name: "id", type: ["null", "string"], default: null },
      { name: "qty", type: "int" },
    ]);
    expect(follows("AVRO", "BACKWARD", opt, v1).compatible).toBe(true);
    const back = follows("AVRO", "FORWARD", opt, v1);
    expect(back.messages[0]).toContain("Order.id: the writer may write null");
  });

  it("an enum's new symbol needs a default for old readers", () => {
    const e = (symbols: string[], def?: string) =>
      avro([
        {
          name: "state",
          type: { type: "enum", name: "State", symbols, ...(def ? { default: def } : {}) },
        },
      ]);
    expect(
      follows("AVRO", "BACKWARD", e(["NEW", "PAID", "SHIPPED"]), e(["NEW", "PAID"])).compatible,
    ).toBe(true);
    expect(
      follows("AVRO", "FORWARD", e(["NEW", "PAID", "SHIPPED"]), e(["NEW", "PAID"])).messages[0],
    ).toContain(
      "the writer's symbol SHIPPED is not in the reader's enum shop.State, which has no default",
    );
    expect(
      follows("AVRO", "FORWARD", e(["NEW", "PAID", "SHIPPED"]), e(["NEW", "PAID"], "NEW"))
        .compatible,
    ).toBe(true);
  });

  it("all versions since the checkpoint, not just the newest, under a transitive mode", () => {
    const v2 = avro([
      { name: "id", type: "string" },
      { name: "qty", type: "int" },
      { name: "b", type: "string", default: "" },
    ]);
    const v3 = avro([
      { name: "id", type: "string" },
      { name: "qty", type: "int" },
      { name: "b", type: "string" },
    ]);
    expect(follows("AVRO", "BACKWARD", v3, v1, v2).compatible).toBe(true);
    const t = follows("AVRO", "BACKWARD_TRANSITIVE", v3, v1, v2);
    expect(t.compatible).toBe(false);
    expect(t.messages).toEqual([
      "It cannot read data written with version 1: Order.b: the reader needs this field, it has no default, and the writer does not write it",
    ]);
  });

  it("reads a named type from a reference, and a recursive record ends", () => {
    const money: ResolvedReference = {
      name: "shop.Money",
      subject: "shop-money",
      version: 1,
      format: "AVRO",
      definition: JSON.stringify({
        type: "record",
        name: "Money",
        namespace: "shop",
        fields: [
          { name: "currency", type: "string" },
          { name: "cents", type: "long" },
        ],
      }),
      references: [],
    };
    const p = parseSchema("AVRO", avro([{ name: "total", type: "shop.Money" }]), [money]);
    expect(topFields(p)).toEqual({ total: "shop.Money" });
    expect(() => parseSchema("AVRO", avro([{ name: "total", type: "shop.Money" }]))).toThrow(
      'Order.total: the type "shop.Money" is not defined here or in a reference',
    );
    const list = JSON.stringify({
      type: "record",
      name: "Node",
      fields: [
        { name: "v", type: "int" },
        { name: "next", type: ["null", "Node"], default: null },
      ],
    });
    expect(follows("AVRO", "FULL", list, list).compatible).toBe(true);
  });

  it("refuses what is not a schema, and says where", () => {
    const bad = (text: string) => {
      try {
        parseSchema("AVRO", text);
        return "parsed";
      } catch (e) {
        expect(e).toBeInstanceOf(SchemaDefinitionError);
        return (e as Error).message;
      }
    };
    expect(bad("{not json")).toMatch(/^not JSON/);
    expect(bad(avro([{ name: "a", type: "strin" }]))).toBe(
      'Order.a: the type "strin" is not defined here or in a reference',
    );
    expect(bad(avro([{ name: "a", type: "int", default: "x" }]))).toBe(
      'record shop.Order: the default of "a" does not match its type (in a union, the first branch decides)',
    );
    expect(bad(avro([{ name: "a", type: ["string", "null"], default: null }]))).toContain(
      "first branch decides",
    );
    expect(
      bad(
        avro([
          { name: "a", type: "int" },
          { name: "a", type: "int" },
        ]),
      ),
    ).toBe('record shop.Order: the field "a" appears twice');
  });
});

describe("JSON Schema", () => {
  const obj = (props: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type: "object", properties: props, ...extra });

  it("a closed object may gain an optional property", () => {
    const v1 = obj({ id: { type: "string" } }, { additionalProperties: false });
    const v2 = obj(
      { id: { type: "string" }, coupon: { type: "string" } },
      { additionalProperties: false },
    );
    expect(follows("JSON", "BACKWARD", v2, v1).compatible).toBe(true);
    // An old reader's closed object refuses the new property.
    expect(follows("JSON", "FORWARD", v2, v1).messages[0]).toContain(
      'the writer may write "coupon", and the reader\'s object is closed',
    );
  });

  it("an open object may not: old data may already hold the property in another shape", () => {
    const v1 = obj({ id: { type: "string" } });
    const v2 = obj({ id: { type: "string" }, coupon: { type: "string" } });
    const r = follows("JSON", "BACKWARD", v2, v1);
    expect(r.compatible).toBe(false);
    expect(r.messages[0]).toContain("close the writer with additionalProperties: false");
  });

  it("a new required property breaks backward; widening integer to number does not", () => {
    const v1 = obj(
      { id: { type: "string" }, qty: { type: "integer" } },
      { additionalProperties: false },
    );
    const req = obj(
      { id: { type: "string" }, qty: { type: "integer" } },
      { additionalProperties: false, required: ["qty"] },
    );
    expect(follows("JSON", "BACKWARD", req, v1).messages[0]).toContain(
      'the reader requires "qty", and the writer may leave it out',
    );
    const wide = obj(
      { id: { type: "string" }, qty: { type: "number" } },
      { additionalProperties: false },
    );
    expect(follows("JSON", "BACKWARD", wide, v1).compatible).toBe(true);
    expect(follows("JSON", "FORWARD", wide, v1).messages[0]).toContain(
      "the writer may write number, which the reader (integer) does not take",
    );
  });

  it("bounds: a tighter maximum breaks backward", () => {
    const v1 = obj({ qty: { type: "integer", maximum: 100 } }, { additionalProperties: false });
    const v2 = obj({ qty: { type: "integer", maximum: 10 } }, { additionalProperties: false });
    expect(follows("JSON", "BACKWARD", v2, v1).messages[0]).toContain(
      "the reader's maximum is 10, and the writer allows more",
    );
    expect(follows("JSON", "FORWARD", v2, v1).compatible).toBe(true);
  });

  it("follows $ref, local and to a reference", () => {
    const addr: ResolvedReference = {
      name: "address.json",
      subject: "address",
      version: 1,
      format: "JSON",
      definition: obj({ city: { type: "string" } }, { additionalProperties: false }),
      references: [],
    };
    const local = JSON.stringify({
      type: "object",
      additionalProperties: false,
      properties: { ship: { $ref: "#/definitions/a" } },
      definitions: { a: { type: "string" } },
    });
    expect(follows("JSON", "FULL", local, local).compatible).toBe(true);
    const p = parseSchema(
      "JSON",
      obj({ ship: { $ref: "address.json" } }, { additionalProperties: false }),
      [addr],
    ) as ParsedSchema;
    expect(topFields(p)).toEqual({ ship: "ref" });
    expect(() => parseSchema("JSON", obj({ ship: { $ref: "address.json" } }))).toThrow(
      "names a schema that is not a reference here",
    );
  });
});

describe("Protobuf", () => {
  const proto = (body: string, head = "") =>
    `syntax = "proto3";\npackage shop;\n${head}\nmessage Order {\n${body}\n}\n`;

  it("a field may be added, renamed, or widened within its wire type", () => {
    const v1 = proto("string id = 1;\nint32 qty = 2;");
    expect(
      follows("PROTOBUF", "FULL", proto("string id = 1;\nint32 qty = 2;\nstring coupon = 3;"), v1)
        .compatible,
    ).toBe(true);
    expect(
      follows("PROTOBUF", "FULL", proto("string order_id = 1;\nint32 qty = 2;"), v1).compatible,
    ).toBe(true);
    expect(
      follows("PROTOBUF", "FULL", proto("string id = 1;\nint64 qty = 2;"), v1).compatible,
    ).toBe(true);
    expect(follows("PROTOBUF", "FULL", proto("bytes id = 1;\nint32 qty = 2;"), v1).compatible).toBe(
      true,
    );
  });

  it("a field's kind may not change, and a message may not disappear", () => {
    const v1 = proto("string id = 1;\nint32 qty = 2;\nmessage Line { int32 n = 1; }");
    const r = follows(
      "PROTOBUF",
      "BACKWARD",
      proto("string id = 1;\nstring qty = 2;\nmessage Line { int32 n = 1; }"),
      v1,
    );
    expect(r.messages[0]).toBe(
      "It cannot read data written with version 1: Order.qty (field 2): a int32 cannot be read as a string",
    );
    const gone = follows("PROTOBUF", "BACKWARD", proto("string id = 1;\nint32 qty = 2;"), v1);
    expect(gone.messages[0]).toContain(
      "message shop.Order.Line: the writer has it, and the reader does not",
    );
  });

  it("fields that move together into a oneof break both ways", () => {
    const v1 = proto("string id = 1;\nstring email = 2;\nstring phone = 3;");
    const v2 = proto(
      "string id = 1;\noneof contact {\n  string email = 2;\n  string phone = 3;\n}",
    );
    expect(follows("PROTOBUF", "BACKWARD", v2, v1).messages[0]).toContain(
      "email, phone moved into the oneof contact",
    );
  });

  it("an import needs a reference, except the well-known types", () => {
    const withTs = proto(
      "google.protobuf.Timestamp at = 1;",
      'import "google/protobuf/timestamp.proto";',
    );
    expect(topFields(parseSchema("PROTOBUF", withTs))).toEqual({ at: "Timestamp" });
    const withMoney = proto("Money total = 1;", 'import "money.proto";');
    expect(() => parseSchema("PROTOBUF", withMoney)).toThrow(
      'the type "Money" is not defined here or in a reference',
    );
    const money: ResolvedReference = {
      name: "money.proto",
      subject: "shop-money",
      version: 1,
      format: "PROTOBUF",
      definition:
        'syntax = "proto3";\npackage shop;\nmessage Money { string currency = 1; int64 cents = 2; }',
      references: [],
    };
    expect(topFields(parseSchema("PROTOBUF", withMoney, [money]))).toEqual({ total: "Money" });
  });

  it("a required field (proto2) may not appear", () => {
    const v1 = 'syntax = "proto2";\nmessage Order { optional string id = 1; }';
    const v2 =
      'syntax = "proto2";\nmessage Order { optional string id = 1; required int32 qty = 2; }';
    expect(follows("PROTOBUF", "BACKWARD", v2, v1).messages[0]).toContain(
      "required by the reader, and the writer does not write it",
    );
  });

  it("refuses a broken file with its line", () => {
    expect(() =>
      parseSchema(
        "PROTOBUF",
        'syntax = "proto3";\nmessage A {\n  string a = 1;\n  string b = 1;\n}',
      ),
    ).toThrow("line 4: message A: the number 1 is used twice");
  });
});

describe("one version, however it is written", () => {
  it("ignores spacing, key order and comments", () => {
    expect(canonicalDefinition("AVRO", '{ "type": "string" }')).toBe(
      canonicalDefinition("AVRO", '{"type":"string"}'),
    );
    expect(canonicalDefinition("JSON", '{"b":1,"a":2}')).toBe(
      canonicalDefinition("JSON", '{"a":2, "b":1}'),
    );
    expect(canonicalDefinition("PROTOBUF", "message A { // x\n string a = 1; }")).toBe(
      canonicalDefinition("PROTOBUF", "message A{string a=1;}"),
    );
  });

  it("a format that cannot follow another says so", () => {
    const r = checkCompatibility("BACKWARD", parseSchema("JSON", '{"type":"string"}'), [
      { version: 1, parsed: parseSchema("AVRO", '"string"') },
    ]);
    expect(r.messages[0]).toContain("cannot follow");
  });
});

describe("side by side", () => {
  it("pairs a removed line with the line that replaced it", () => {
    const rows = diffLines("a\nb\nc\nd", "a\nB\nc\nd\ne");
    expect(rows).toEqual([
      { kind: "same", left: 1, right: 1, text: "a" },
      { kind: "changed", left: 2, right: 2, before: "b", after: "B" },
      { kind: "same", left: 3, right: 3, text: "c" },
      { kind: "same", left: 4, right: 4, text: "d" },
      { kind: "added", right: 5, text: "e" },
    ]);
    expect(diffSummary(rows)).toEqual({ added: 1, removed: 0, changed: 1 });
    expect(diffLines("x", "x")).toEqual([{ kind: "same", left: 1, right: 1, text: "x" }]);
    expect(diffSummary(diffLines("a\nb", ""))).toEqual({ added: 0, removed: 1, changed: 1 });
  });
});
