// Amazon Bedrock with the deployment's own AWS role.
//
// ASKED FOR BY TESTERS on ECS: a Bedrock connection took an IAM user's access
// keys and nothing else, so an install whose app already had a role had to mint
// a long-lived secret and paste it in. Where the operator allows it
// (BEDROCK_USE_APP_ROLE) the keys may be left out. Without that, nothing
// changes: the app's identity is never lent to a connection by accident.
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  bedrockAppRoleAllowed,
  bedrockSigningKeys,
} from "@/utils/providers/adapters/bedrock.server";

const role = () =>
  ({
    source: "container",
    get: async () => ({
      accessKeyId: "ASIAROLE",
      secretAccessKey: "role-secret",
      sessionToken: "role-token",
      source: "container",
      expiresAt: null,
      identity: "the task role",
    }),
  }) as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("what signs a Bedrock call", () => {
  it("is the connection's own pair when it has one, whatever is allowed", async () => {
    vi.stubEnv("BEDROCK_USE_APP_ROLE", "true");
    const asked = vi.fn(role);
    expect(
      await bedrockSigningKeys({ accessKeyId: "AKIA", secretAccessKey: "s" }, "us-east-1", asked),
    ).toEqual({ accessKeyId: "AKIA", secretAccessKey: "s", sessionToken: undefined });
    expect(asked).not.toHaveBeenCalled();
  });

  it("is the app's role for a connection without keys, where the operator allows it", async () => {
    vi.stubEnv("BEDROCK_USE_APP_ROLE", "true");
    const asked = vi.fn(role);
    expect(await bedrockSigningKeys({}, "ap-south-1", asked)).toEqual({
      accessKeyId: "ASIAROLE",
      secretAccessKey: "role-secret",
      sessionToken: "role-token",
    });
    expect(asked).toHaveBeenCalledWith("ap-south-1");
  });

  it("is nothing where it is not allowed, nor once it stops being", async () => {
    vi.stubEnv("BEDROCK_USE_APP_ROLE", "");
    const asked = vi.fn(role);
    await expect(bedrockSigningKeys({}, "us-east-1", asked)).rejects.toThrow(/Add keys/);
    // Half a pair is not a reason to fall back to another identity.
    vi.stubEnv("BEDROCK_USE_APP_ROLE", "false");
    await expect(bedrockSigningKeys({ accessKeyId: "AKIA" }, "us-east-1", asked)).rejects.toThrow(
      /Add keys/,
    );
    expect(asked).not.toHaveBeenCalled();
  });

  it("reads the setting as the others are read", () => {
    for (const v of ["1", "true", "TRUE", " yes "])
      expect(bedrockAppRoleAllowed({ BEDROCK_USE_APP_ROLE: v }), v).toBe(true);
    for (const v of [undefined, "", "0", "false", "no"])
      expect(bedrockAppRoleAllowed({ BEDROCK_USE_APP_ROLE: v }), String(v)).toBe(false);
  });
});

describe("saving one without keys", () => {
  const save = readFileSync("src/utils/providers/credentials.functions.ts", "utf8");
  it("is refused by the server, not only by the form, unless allowed", () => {
    expect(save).toMatch(
      /if \(keys\.length < 2\) \{[\s\S]{0,200}if \(keys\.length === 1 \|\| !bedrockAppRoleAllowed\(\)\)\s*throw new Error/,
    );
  });
});
