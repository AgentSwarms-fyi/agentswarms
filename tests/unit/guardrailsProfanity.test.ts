// "Block profanity" acts whenever it is on.
//
// FOUND WHILE DOCUMENTING THE AGENT FORM. The switch sits in the Content
// safety card, beside the safety level, and the form's own panel lists
// profanity under "Active enforcement". The engine applied it only inside the
// output-filtering block, so it did nothing unless "Enable output filtering",
// in a different card, was also on. A swarm node's guardrails show the same
// switch, described as "Mask matched terms in the assistant's reply".
import { describe, expect, it } from "vitest";

import { DEFAULT_GUARDRAILS, applyOutputGuardrails, type Guardrails } from "@/utils/guardrails";

const g = (over: Partial<Guardrails>): Guardrails => ({ ...DEFAULT_GUARDRAILS, ...over });
const REPLY = "That shipment is a shit show, frankly.";

describe("Block profanity", () => {
  it("masks profanity with output filtering off", () => {
    const out = applyOutputGuardrails(REPLY, g({ blockProfanity: true }), { hadCitations: false });
    expect(out.text).toBe("That shipment is a **** show, frankly.");
    expect(out.warnings).toEqual(["Profanity redacted (1 term)."]);
    expect(out.blocked).toBe(false);
  });

  it("masks it with output filtering on, as before", () => {
    const out = applyOutputGuardrails(
      REPLY,
      g({ blockProfanity: true, enableOutputFilters: true }),
      { hadCitations: false },
    );
    expect(out.text).toBe("That shipment is a **** show, frankly.");
  });

  it("leaves the reply alone when it is off, whatever else is on", () => {
    const out = applyOutputGuardrails(REPLY, g({ enableOutputFilters: true }), {
      hadCitations: false,
    });
    expect(out.text).toBe(REPLY);
    expect(out.warnings).toEqual([]);
  });
});

describe("the output checks that still belong to Enable output filtering", () => {
  const grounded = { hadCitations: true };
  const unsourced = "Revenue grew 40% in 2025.";

  it("the citation check and the hallucination heuristic need it on", () => {
    const off = applyOutputGuardrails(
      unsourced,
      g({ enableCitationCheck: true, enableHallucinationFilter: true }),
      grounded,
    );
    expect(off.warnings).toEqual([]);
    const on = applyOutputGuardrails(
      unsourced,
      g({ enableOutputFilters: true, enableCitationCheck: true, enableHallucinationFilter: true }),
      grounded,
    );
    expect(on.warnings).toEqual([
      "Output is missing inline citations from the knowledge base.",
      "Numeric/date claims were made without citing a knowledge-base source.",
    ]);
    // They warn; they never change or withhold the answer.
    expect(on.text).toBe(unsourced);
    expect(on.blocked).toBe(false);
  });

  it("and act only on a turn that was grounded in a knowledge base", () => {
    const out = applyOutputGuardrails(
      unsourced,
      g({ enableOutputFilters: true, enableCitationCheck: true, enableHallucinationFilter: true }),
      { hadCitations: false },
    );
    expect(out.warnings).toEqual([]);
  });
});
