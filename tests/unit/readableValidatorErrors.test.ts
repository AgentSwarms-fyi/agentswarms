// A field the server refuses is said in words, in every dialog (R676).
//
// FOUND FROM THE UI. Lakehouse → Shares → Add a table you own, Shared as
// "Q3 revenue" → Add table: the toast read
// `[ { "origin": "string", "code": "invalid_format", "format": "regex", ... "path": [ "shared_as" ] ...`.
// A server function's validator throws a ZodError, whose message is its issue
// array as JSON, and the transport keeps only the message. R422 fixed this in
// one wizard (validatorErrorText); every other dialog that shows `e.message`
// still showed the JSON. A global client middleware now turns it into the
// issues' sentences once, for every server function, and keeps the issues on
// the error for a dialog that labels them.
//
// The Shares fields also say which field and what it takes, and the dialog's
// boxes stop at the length the server allows.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  AddShareTableInput,
  CreateShareInput,
  MintShareTokenInput,
  ROW_FILTER_MAX,
  SHARED_AS_MAX,
  SHARE_DESCRIPTION_MAX,
  TOKEN_LABEL_MAX,
} from "@/lib/lakehouseShareInput";
import { readableValidatorErrors, toReadableError } from "@/lib/readableValidatorErrors";
import { ValidatorRefusal, validatorErrorText, validatorIssues } from "@/lib/validatorError";

const read = (p: string) => readFileSync(p, "utf8");
const flat = (p: string) => read(p).replace(/\s+/g, " ");

/** What the browser receives: the server's error rebuilt from its message alone. */
function overTheWire(schema: z.ZodType, input: unknown): Error {
  const r = schema.safeParse(input);
  if (r.success) throw new Error("expected the input to be refused");
  return new Error(r.error.message);
}

const SHARE = "8b0f5a0e-2c39-4d8e-9b1a-0c6f7a2d4e51";
const TOKEN = "an-access-token";

describe("a validator's refusal, in words", () => {
  it("the reported case: Shared as with a space reads as the rule, not as JSON", () => {
    const wire = overTheWire(AddShareTableInput, {
      access_token: TOKEN,
      share_id: SHARE,
      schema: "analytics",
      table: "bi_demo_sales",
      shared_as: "Q3 revenue",
    });
    expect(wire.message).toContain('"code": "invalid_format"');
    const shown = toReadableError(wire);
    expect(shown).toBeInstanceOf(ValidatorRefusal);
    expect((shown as Error).message).toBe(
      `Shared as: letters, digits, _ and - only, up to ${SHARED_AS_MAX} characters, not starting with -`,
    );
  });

  it("keeps the issues, so a dialog that labels its fields still can", () => {
    const shown = toReadableError(
      overTheWire(z.object({ name: z.string().min(3, "Too short") }), { name: "a" }),
    );
    expect(validatorIssues(shown)?.[0]?.path).toEqual(["name"]);
    expect(validatorErrorText(shown, { name: "Source name" })).toBe("Source name: Too short");
    expect(validatorErrorText(shown)).toBe("Too short");
  });

  it("says each field once, in the order the validator reported them", () => {
    const shown = toReadableError(
      overTheWire(MintShareTokenInput, {
        access_token: TOKEN,
        share_id: SHARE,
        label: "x".repeat(TOKEN_LABEL_MAX + 1),
        recipient_email: "bob",
        expires_in_days: 0,
      }),
    ) as Error;
    expect(shown.message).toBe(
      [
        `Token label: 1 to ${TOKEN_LABEL_MAX} characters`,
        "Recipient email: not an email address",
        "Expires in days: a whole number from 1 to 3,650",
      ].join("; "),
    );
  });

  it("leaves every other error as it was, the same object", () => {
    const plain = new Error('A share named "finance-q3" already exists');
    expect(toReadableError(plain)).toBe(plain);
    const notIssues = new Error('[{"a": 1}]');
    expect(toReadableError(notIssues)).toBe(notIssues);
    const already = toReadableError(
      overTheWire(z.object({ n: z.number() }), { n: "x" }),
    ) as ValidatorRefusal;
    expect(toReadableError(already)).toBe(already);
  });
});

describe("the middleware every server function passes through", () => {
  const client = (
    readableValidatorErrors as unknown as {
      options: { client: (ctx: { next: () => Promise<unknown> }) => Promise<unknown> };
    }
  ).options.client;

  it("turns a refusal from the server into its sentence on the way back", async () => {
    const wire = overTheWire(CreateShareInput, {
      access_token: TOKEN,
      name: "finance-q3",
      description: "x".repeat(SHARE_DESCRIPTION_MAX + 1),
    });
    const thrown = await client({ next: () => Promise.reject(wire) }).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(ValidatorRefusal);
    expect((thrown as Error).message).toBe(
      `Description: up to ${SHARE_DESCRIPTION_MAX} characters`,
    );
  });

  it("passes an answer, and any other error, through untouched", async () => {
    const answer = { result: { ok: true } };
    await expect(client({ next: () => Promise.resolve(answer) })).resolves.toBe(answer);
    const other = new Error("No such share");
    await expect(client({ next: () => Promise.reject(other) })).rejects.toBe(other);
  });

  it("is registered for every server function, after the one that signs the call", () => {
    const start = flat("src/start.ts");
    expect(start).toContain("functionMiddleware: [attachSupabaseAuth, readableValidatorErrors]");
  });
});

describe("the Shares fields", () => {
  const base = { access_token: TOKEN, share_id: SHARE, schema: "analytics", table: "t" };

  it("say what Rows they can see and Masked columns take", () => {
    expect(
      (
        toReadableError(
          overTheWire(AddShareTableInput, { ...base, row_filter: "x".repeat(ROW_FILTER_MAX + 1) }),
        ) as Error
      ).message,
    ).toBe("Rows they can see: up to 2,000 characters");
    expect(
      (
        toReadableError(
          overTheWire(AddShareTableInput, {
            ...base,
            masked_columns: Array.from({ length: 201 }, (_, i) => `c${i}`),
          }),
        ) as Error
      ).message,
    ).toBe("Masked columns: up to 200");
  });

  it("refuse more than ten years of expiry, and accept what the dialog sends", () => {
    expect(
      (
        toReadableError(
          overTheWire(MintShareTokenInput, {
            access_token: TOKEN,
            share_id: SHARE,
            label: "Auditors",
            expires_in_days: 3651,
          }),
        ) as Error
      ).message,
    ).toBe("Expires in days: a whole number from 1 to 3,650");
    expect(
      MintShareTokenInput.safeParse({
        access_token: TOKEN,
        share_id: SHARE,
        label: "Auditors",
        recipient_email: "auditor@example.com",
        expires_in_days: 30,
      }).success,
    ).toBe(true);
    expect(
      AddShareTableInput.safeParse({
        ...base,
        shared_as: "q3_revenue",
        row_filter: "region = 'EMEA'",
      }).success,
    ).toBe(true);
  });

  it("are the server's own inputs", () => {
    const fn = flat("src/utils/lakehouse/shares.functions.ts");
    expect(fn).toContain(".validator((input: unknown) => CreateShareInput.parse(input))");
    expect(fn).toContain(".validator((input: unknown) => AddShareTableInput.parse(input))");
    expect(fn).toContain(".validator((input: unknown) => MintShareTokenInput.parse(input))");
  });

  it("stop at the length the server takes", () => {
    const dialog = flat("src/components/lakehouse/SharesDialog.tsx");
    for (const max of [
      "SHARE_DESCRIPTION_MAX",
      "SHARED_AS_MAX",
      "ROW_FILTER_MAX",
      "TOKEN_LABEL_MAX",
    ]) {
      expect(dialog).toContain(`maxLength={${max}}`);
    }
  });
});
