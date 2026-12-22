// Shared guardrails module — used by both /api/chat (server) and the swarm
// runtime (client → server). Pure functions only, safe to import from either
// environment. The shape mirrors the Guardrails type in components/agents/AgentForm.tsx
// so what the user configures in the UI is exactly what gets enforced here.
//
// What's actually enforced (i.e. NOT mock):
//  ────────────────────────────────────────────────────────────────────
//  Input  · maxInputLength            — hard cap, request rejected
//         · blockedPatterns (regex)   — prompt-injection denylist
//         · topicRestrictions         — keyword denylist, by line or comma
//         · allowedTopics             — keyword allowlist (if set), the same
//         · contentSafetyLevel        — keyword denylist (low/med/high tiers)
//         · PII policy                — detect/redact/block before send
//
//  Output · PII policy                — detect/redact/block in assistant text
//         · blockProfanity            — redact in final assistant text
//         · contentSafetyLevel        — flag/redact unsafe terms
//         · enableCitationCheck       — flag responses missing [n] markers
//         · enableHallucinationFilter — flag unsupported claims when grounded
//
//  Anything not listed above is preserved for future enforcement but is
//  currently INERT — saved on the agent, read by nothing:
//
//         · maxTurnsPerConversation
//         · rateLimitPerMinute
//         · requireApprovalAboveTokens
//         · customFilterPrompt
//
//  That is disclosed to the operator in Agent Builder, under "Saved but not
//  yet enforced". A governance control that silently does nothing is worse
//  than an absent one, because it manufactures false assurance — so the
//  disclosure is the feature, not an apology for a gap.
//
//  This comment used to say the state was surfaced "honestly via
//  `inertFields`". There is no `inertFields`, and there never was: the
//  disclosure is a paragraph of prose in AgentForm.tsx. Naming a symbol that
//  does not exist sends the next reader looking for a mechanism instead of
//  the paragraph they actually need to update.
//
//  tests/unit/guardrailsInert.test.ts holds both halves in place: it fails if
//  one of these four starts being enforced while the paragraph still says it
//  is not, AND if one of the enforced settings stops being read while the UI
//  still advertises it.

export type Guardrails = {
  enableInputFilters: boolean;
  enableOutputFilters: boolean;
  blockPII: boolean;
  blockProfanity: boolean;
  maxTurnsPerConversation: number;
  maxInputLength: number;
  rateLimitPerMinute: number;
  topicRestrictions: string;
  allowedTopics: string;
  blockedPatterns: string;
  requireApprovalAboveTokens: number;
  enableCitationCheck: boolean;
  enableHallucinationFilter: boolean;
  contentSafetyLevel: "off" | "low" | "medium" | "high";
  customFilterPrompt: string;
  /**
   * PII policy. `blockPII` above is the legacy on/off switch and is still
   * honoured: when it is true and no mode was chosen, the policy behaves as
   * mode "redact" over the default entity set, both directions.
   *
   *   off    — no detection
   *   redact — replace matches with [REDACTED_*] and carry on
   *   block  — refuse the turn outright (for data that must never transit)
   */
  piiMode: "off" | "redact" | "block";
  /** Which detectors run. Empty = the default set. */
  piiEntities: PiiEntity[];
  /** Whether the policy applies to prompts, completions, or both. */
  piiApplyTo: "input" | "output" | "both";
};

export const DEFAULT_GUARDRAILS: Guardrails = {
  enableInputFilters: false,
  enableOutputFilters: false,
  blockPII: false,
  blockProfanity: false,
  maxTurnsPerConversation: 50,
  maxInputLength: 4000,
  rateLimitPerMinute: 20,
  topicRestrictions: "",
  allowedTopics: "",
  blockedPatterns: "",
  requireApprovalAboveTokens: 0,
  enableCitationCheck: false,
  enableHallucinationFilter: false,
  contentSafetyLevel: "off",
  customFilterPrompt: "",
  piiMode: "off",
  piiEntities: [],
  piiApplyTo: "both",
};

// Coerce arbitrary JSON-ish input (e.g. from the agents.tools column) into a
// fully-populated Guardrails object. Unknown keys are dropped, unknown enum
// values fall back to defaults.
export function parseGuardrails(raw: unknown): Guardrails {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_GUARDRAILS };
  const r = raw as Record<string, unknown>;
  const safetyRaw = r.contentSafetyLevel;
  const safety: Guardrails["contentSafetyLevel"] =
    safetyRaw === "low" || safetyRaw === "medium" || safetyRaw === "high" ? safetyRaw : "off";
  // Backward compatibility: agents saved before the PII policy existed only
  // have `blockPII`. Treat that as redaction over the default entity set so
  // their behaviour is unchanged by this upgrade.
  const modeRaw = r.piiMode;
  const piiMode: Guardrails["piiMode"] =
    modeRaw === "redact" || modeRaw === "block" || modeRaw === "off"
      ? modeRaw
      : r.blockPII === true
        ? "redact"
        : "off";
  return {
    enableInputFilters:
      typeof r.enableInputFilters === "boolean"
        ? r.enableInputFilters
        : DEFAULT_GUARDRAILS.enableInputFilters,
    enableOutputFilters:
      typeof r.enableOutputFilters === "boolean"
        ? r.enableOutputFilters
        : DEFAULT_GUARDRAILS.enableOutputFilters,
    blockPII: typeof r.blockPII === "boolean" ? r.blockPII : DEFAULT_GUARDRAILS.blockPII,
    blockProfanity:
      typeof r.blockProfanity === "boolean" ? r.blockProfanity : DEFAULT_GUARDRAILS.blockProfanity,
    maxTurnsPerConversation:
      typeof r.maxTurnsPerConversation === "number"
        ? r.maxTurnsPerConversation
        : DEFAULT_GUARDRAILS.maxTurnsPerConversation,
    maxInputLength:
      typeof r.maxInputLength === "number" && r.maxInputLength > 0
        ? r.maxInputLength
        : DEFAULT_GUARDRAILS.maxInputLength,
    rateLimitPerMinute:
      typeof r.rateLimitPerMinute === "number"
        ? r.rateLimitPerMinute
        : DEFAULT_GUARDRAILS.rateLimitPerMinute,
    topicRestrictions: typeof r.topicRestrictions === "string" ? r.topicRestrictions : "",
    allowedTopics: typeof r.allowedTopics === "string" ? r.allowedTopics : "",
    blockedPatterns: typeof r.blockedPatterns === "string" ? r.blockedPatterns : "",
    requireApprovalAboveTokens:
      typeof r.requireApprovalAboveTokens === "number" ? r.requireApprovalAboveTokens : 0,
    enableCitationCheck:
      typeof r.enableCitationCheck === "boolean"
        ? r.enableCitationCheck
        : DEFAULT_GUARDRAILS.enableCitationCheck,
    enableHallucinationFilter:
      typeof r.enableHallucinationFilter === "boolean"
        ? r.enableHallucinationFilter
        : DEFAULT_GUARDRAILS.enableHallucinationFilter,
    contentSafetyLevel: safety,
    customFilterPrompt: typeof r.customFilterPrompt === "string" ? r.customFilterPrompt : "",
    piiMode,
    piiEntities: Array.isArray(r.piiEntities)
      ? (r.piiEntities.filter((e): e is PiiEntity =>
          PII_ENTITIES.includes(e as PiiEntity),
        ) as PiiEntity[])
      : [],
    piiApplyTo:
      r.piiApplyTo === "input" || r.piiApplyTo === "output" || r.piiApplyTo === "both"
        ? r.piiApplyTo
        : "both",
  };
}

/** Lines of two one-per-line boxes, each once. */
const bothLines = (a: string, b: string): string =>
  [
    ...new Set(
      `${a}\n${b}`
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ].join("\n");

const SAFETY_ORDER = ["off", "low", "medium", "high"] as const;
const PII_ORDER = ["off", "redact", "block"] as const;

/**
 * An agent's saved guardrails with a request's added to them: what the request
 * asks for can only make them stricter.
 *
 * FOUND BY A TESTER. `/api/chat` laid the request's guardrails over the
 * agent's, so a signed-in caller who sent `{enableInputFilters: false,
 * blockedPatterns: ""}` talked to the agent without the patterns its owner had
 * saved. Every switch, list, level and limit now keeps the stricter of the two.
 * An allow-list of topics is the agent's when it has one: a second list beside
 * it could only widen it.
 */
export function tightenGuardrails(saved: Guardrails, asked: unknown): Guardrails {
  if (!asked || typeof asked !== "object") return saved;
  const raw = asked as Record<string, unknown>;
  const a = parseGuardrails(asked);
  const given = (k: keyof Guardrails) => typeof raw[k] === "number";
  const least = (k: "maxTurnsPerConversation" | "rateLimitPerMinute") =>
    given(k) ? Math.min(saved[k], a[k]) : saved[k];
  const higher = <T extends string>(order: readonly T[], x: T, y: T): T =>
    order.indexOf(x) >= order.indexOf(y) ? x : y;

  const before = piiPolicy(saved);
  const added = piiPolicy(a);
  const pii: Pick<Guardrails, "piiMode" | "piiEntities" | "piiApplyTo"> =
    before.mode === "off"
      ? { piiMode: a.piiMode, piiEntities: a.piiEntities, piiApplyTo: a.piiApplyTo }
      : added.mode === "off"
        ? {
            piiMode: saved.piiMode,
            piiEntities: saved.piiEntities,
            piiApplyTo: saved.piiApplyTo,
          }
        : {
            piiMode: higher(PII_ORDER, before.mode, added.mode),
            piiEntities: [...new Set([...before.entities, ...added.entities])],
            piiApplyTo: saved.piiApplyTo === a.piiApplyTo ? saved.piiApplyTo : "both",
          };

  return {
    ...saved,
    ...pii,
    enableInputFilters: saved.enableInputFilters || a.enableInputFilters,
    enableOutputFilters: saved.enableOutputFilters || a.enableOutputFilters,
    blockPII: saved.blockPII || a.blockPII,
    blockProfanity: saved.blockProfanity || a.blockProfanity,
    enableCitationCheck: saved.enableCitationCheck || a.enableCitationCheck,
    enableHallucinationFilter: saved.enableHallucinationFilter || a.enableHallucinationFilter,
    contentSafetyLevel: higher(SAFETY_ORDER, saved.contentSafetyLevel, a.contentSafetyLevel),
    // A limit saved while input filters are off is not in force, so it does
    // not narrow the one asked for.
    maxInputLength: !given("maxInputLength")
      ? saved.maxInputLength
      : saved.enableInputFilters
        ? Math.min(saved.maxInputLength, a.maxInputLength)
        : a.maxInputLength,
    maxTurnsPerConversation: least("maxTurnsPerConversation"),
    rateLimitPerMinute: least("rateLimitPerMinute"),
    blockedPatterns: bothLines(saved.blockedPatterns, a.blockedPatterns),
    topicRestrictions: bothLines(saved.topicRestrictions, a.topicRestrictions),
    allowedTopics: saved.allowedTopics.trim() ? saved.allowedTopics : a.allowedTopics,
    customFilterPrompt: saved.customFilterPrompt || a.customFilterPrompt,
  };
}

/** Effective PII policy for a parsed guardrail set (resolves the legacy flag). */
export function piiPolicy(g: Guardrails): {
  mode: "off" | "redact" | "block";
  entities: PiiEntity[];
  onInput: boolean;
  onOutput: boolean;
} {
  const mode = g.piiMode;
  return {
    mode,
    entities: g.piiEntities.length ? g.piiEntities : [...DEFAULT_PII_ENTITIES],
    onInput: mode !== "off" && g.piiApplyTo !== "output",
    onOutput: mode !== "off" && g.piiApplyTo !== "input",
  };
}

// True if any field in `g` is non-default. Cheap pre-flight check used to
// short-circuit guardrail work when nothing is configured.
export function isAnyGuardrailActive(g: Guardrails): boolean {
  return (
    g.enableInputFilters ||
    g.enableOutputFilters ||
    g.blockPII ||
    g.piiMode !== "off" ||
    g.blockProfanity ||
    g.contentSafetyLevel !== "off" ||
    g.enableCitationCheck ||
    g.enableHallucinationFilter ||
    g.blockedPatterns.trim().length > 0 ||
    g.allowedTopics.trim().length > 0 ||
    g.topicRestrictions.trim().length > 0
  );
}

// ───────────────── PII / profanity / safety primitives ─────────────────

// Detectors are ordered most-specific-first and applied in sequence, so a
// string that could match several categories (a card number also looks like a
// long phone number) is claimed by the tighter pattern first.
//
// Precision over recall throughout: a false positive silently corrupts the
// user's text, which is worse than missing an exotic identifier. Nothing here
// tries to detect names or postal addresses — those cannot be done with
// regexes at acceptable precision.
export const PII_ENTITIES = [
  "email",
  "api_key",
  "iban",
  "ssn",
  "credit_card",
  "phone",
  "ip",
  "dob",
] as const;
export type PiiEntity = (typeof PII_ENTITIES)[number];

export const PII_ENTITY_LABELS: Record<PiiEntity, string> = {
  email: "Email addresses",
  api_key: "API keys & tokens",
  iban: "Bank accounts (IBAN)",
  ssn: "National IDs (SSN)",
  credit_card: "Payment card numbers",
  phone: "Phone numbers",
  ip: "IP addresses",
  dob: "Dates of birth",
};

/** Luhn check — the standard checksum every real payment card satisfies. */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

type Detector = {
  name: PiiEntity;
  re: RegExp;
  mask: string;
  /** Optional second-stage check to reject look-alikes. */
  validate?: (match: string) => boolean;
};

/**
 * Does this look like a calendar date rather than a number?
 *
 * Used to keep the phone detector off dates. Accepts the separators people
 * actually write (`-`, `/`, `.`) in both field orders, and checks the parts are
 * in range so a genuine number like `1234-56-7890` is not excused as a date.
 */
function isDateShaped(raw: string): boolean {
  const m = raw.trim().match(/^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})$/);
  if (!m) return false;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const inDay = (n: number) => n >= 1 && n <= 31;
  const inMonth = (n: number) => n >= 1 && n <= 12;
  const inYear = (n: number) => n >= 1000 && n <= 9999;
  // yyyy-mm-dd, or dd-mm-yyyy / mm-dd-yyyy.
  return (inYear(a) && inMonth(b) && inDay(c)) || (inDay(a) && inMonth(b) && inYear(c));
}

/** Does a digit run open with a date, as "09-12-2024 10:30" does? */
const opensWithDate = (raw: string): boolean =>
  /^\d{1,2}[-/. ]\d{1,2}[-/. ](?:19|20)\d{2}(?!\d)/.test(raw);

/** "2024 2025 2026": columns, not a number. */
const allYears = (raw: string): boolean => /^(?:19|20)\d{2}(?:[ -](?:19|20)\d{2})+$/.test(raw);

const PHONE_MASK = "[REDACTED_PHONE]";
/** After any digit run: not cut out of a longer one, a decimal or a time. */
const RUN_ENDS = String.raw`(?![ .-]?\d)(?!:\d)`;

/**
 * Phone numbers as people outside one country write them.
 *
 * FOUND BY THE TEST TEAM (2026-12-22): a message with a card number, an SSN, an
 * email address and a phone number, on an agent set to redact all four, reached
 * the model with its phone number whole. The detector below these took groups of
 * two to four digits, so `+91 98765 43210`, `+14155550132` and `415.555.0132`
 * were none of its business.
 *
 * Each form here is one a price, an order number or a clause reference does not
 * take: a plus sign and a country's worth of digits; the dotted 3-3-4; a leading
 * zero with separators; the 5-5 an Indian mobile is written in; or any run of
 * digits that is called a phone number where it stands. A bare
 * ten-digit number with nothing around it to say so is left alone: it is as
 * likely an order, and wrongly masking that corrupts the text.
 */
const PHONE_FORMS: Detector[] = [
  String.raw`(?<![\w+])\+\d(?:[ .()-]{0,2}\d){7,14}` + RUN_ENDS,
  String.raw`(?<![\w.-])\(?\d{3}\)?[ .-]?\d{3}\.\d{4}` + RUN_ENDS,
  String.raw`(?<![\w.,/-])(?=\d+[ ./()-])0\d(?:[ ./()-]?\d){8,10}` + RUN_ENDS,
  String.raw`(?<!\d)(?<!\d[ .,-])0?[6-9]\d{4} \d{5}` + RUN_ENDS,
  String.raw`(?<=\b(?:tele)?(?:phone|mobile|cell|whats ?app|fax|tel|mob|ph)(?:[ _]?(?:number|num|no))?\b["'.\s:=#-]{0,6}(?:(?:is|at|on)\s+)?)[(]?\d(?:[ .()-]{0,2}\d){6,14}` +
    RUN_ENDS,
  String.raw`(?<=\b(?:call|text|ring|reach|phone)\s+(?:me|us|him|her|them)\s+(?:(?:at|on)\s+)?)[(]?\d(?:[ .()-]{0,2}\d){6,14}` +
    RUN_ENDS,
].map((re) => ({
  name: "phone",
  re: new RegExp(re, "gi"),
  mask: PHONE_MASK,
  validate: (m) => !isDateShaped(m) && !opensWithDate(m),
}));

const PII_DETECTORS: Detector[] = [
  // Letters of any alphabet: `jürgen@example.de` was masked from the `r` on.
  // Begun only where a name begins, and no longer than an address can be: read
  // from every letter to the end of the run, one unbroken string of 200,000
  // characters held the whole server for minutes.
  {
    name: "email",
    re: /(?<![\p{L}\p{N}._%+'-])[\p{L}\p{N}._%+'-]{1,64}@[\p{L}\p{N}.-]{1,253}\.\p{L}{2,}/giu,
    mask: "[REDACTED_EMAIL]",
  },
  // Provider-shaped secrets. These leak far more often than people expect,
  // usually pasted into a prompt while debugging.
  {
    name: "api_key",
    // Prefixed formats first, then the two-part ones. Extended after probing
    // the original list against the keys people actually paste: it matched
    // `sk-`, AWS ACCESS KEY IDs, classic GitHub PATs, Slack, Google and JWTs,
    // and missed Stripe (`sk_live_` — an underscore, so the `sk-` branch never
    // fired), AWS SECRET access keys, GitHub's fine-grained PATs, Groq,
    // HuggingFace and Supabase service keys. A payment provider's live secret
    // going through unredacted is the sharp one.
    re: new RegExp(
      [
        "\\bsk-[A-Za-z0-9_-]{16,}", // OpenAI / Anthropic
        "\\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}", // Stripe
        "\\bAKIA[0-9A-Z]{16}", // AWS access key id
        "\\bASIA[0-9A-Z]{16}", // AWS temporary access key id
        "\\bghp_[A-Za-z0-9]{20,}", // GitHub PAT (classic)
        "\\bgithub_pat_[A-Za-z0-9_]{22,}", // GitHub PAT (fine-grained)
        "\\bgh[opsu]_[A-Za-z0-9]{20,}", // other GitHub token kinds
        "\\bxox[baprs]-[A-Za-z0-9-]{10,}", // Slack
        "\\bAIza[0-9A-Za-z_-]{20,}", // Google
        "\\bgsk_[A-Za-z0-9]{20,}", // Groq
        "\\bhf_[A-Za-z0-9]{20,}", // HuggingFace
        "\\bsb[pk]_[A-Za-z0-9]{20,}", // Supabase
        "\\bglpat-[A-Za-z0-9_-]{16,}", // GitLab
        "\\bdop_v1_[A-Za-z0-9]{32,}", // DigitalOcean
        // JWT: three base64url segments.
        "\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}",
      ].join("|"),
      "g",
    ),
    mask: "[REDACTED_SECRET]",
  },
  // AWS SECRET access keys have no prefix — 40 base64-ish characters — so they
  // can only be found next to a label. Unlabelled, they are indistinguishable
  // from a hash and matching them blindly would redact half of every log.
  {
    name: "api_key",
    re: /\b(?:aws_secret_access_key|secret_access_key|aws_secret)\b\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})["']?/gi,
    mask: "[REDACTED_SECRET]",
  },
  // IBAN: 2-letter country + 2 check digits + up to 30 alphanumerics.
  { name: "iban", re: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, mask: "[REDACTED_IBAN]" },
  // US SSN — strict dashed format keeps the false-positive rate near zero.
  { name: "ssn", re: /\b\d{3}-\d{2}-\d{4}\b/g, mask: "[REDACTED_SSN]" },
  // Payment cards: 13–19 digits with optional separators, Luhn-validated so
  // order numbers and long identifiers aren't mangled.
  {
    // Digit-first and digit-last so a trailing separator isn't swallowed
    // (which used to glue the mask onto the next word).
    name: "credit_card",
    re: /\b\d(?:[ -]?\d){12,18}\b/g,
    mask: "[REDACTED_CARD]",
    validate: (m) => {
      const digits = m.replace(/\D/g, "");
      return digits.length >= 13 && digits.length <= 19 && passesLuhn(digits);
    },
  },
  ...PHONE_FORMS,
  // Phone numbers: require a leading '+' or a separator so bare integers and
  // years don't match.
  {
    name: "phone",
    // ANCHORED TO THE WHOLE DIGIT RUN, both ends.
    //
    // The pattern captures at most three groups, so against a longer run it
    // used to match a window and leave the remainder: `4111 1111 1111 1112`
    // came back as `[REDACTED_PHONE] 1112`, corrupting the value while leaving
    // part of it in place — worse than either redacting it or not. Backtracking
    // then found the LAST three groups just as happily, so a trailing guard
    // alone was not enough; both ends are needed.
    //
    // Lookbehind: not preceded by a digit, or by a digit and a separator.
    // Lookahead: not followed by a digit, or by a separator and a digit.
    re: /(?<!\d)(?<!\d[ -])(?:\+\d{1,3}[ -]?)?(?:\(\d{2,4}\)[ -]?|\b\d{2,4}[ -])\d{2,4}[ -]?\d{2,4}\b(?![ -]?\d)/g,
    mask: PHONE_MASK,
    validate: (m) => {
      const digits = m.replace(/\D/g, "");
      // Too few digits to be a real number.
      if (digits.length < 7) return false;
      // No upper bound is checked here on purpose. E.164 caps a real number at
      // fifteen digits, and the pattern above already cannot match more than
      // that (+NNN NNNN NNNN NNNN = 15), so a `> 15` guard would be a branch
      // that can never run — mutation testing caught it surviving, which is
      // how a check that protects nothing announces itself. Longer digit runs
      // are excluded by the run anchoring instead.
      // A DATE IS NOT A PHONE NUMBER. `2024-01-15` is 4-2-2 digits with
      // separators and eight digits total, so it satisfied both the pattern
      // and the length check — every ISO date in a prompt or an answer was
      // replaced with [REDACTED_PHONE] and counted as a phone in the trace.
      // On a product whose primary dimension is time, that means an agent
      // with PII redaction switched on cannot discuss a date.
      if (isDateShaped(m) || allYears(m)) return false;
      return true;
    },
  },
  {
    name: "ip",
    re: /\b(?:\d{1,3}\.){3}\d{1,3}\b|\b(?:[A-F0-9]{1,4}:){7}[A-F0-9]{1,4}\b/gi,
    mask: "[REDACTED_IP]",
    validate: (m) =>
      m.includes(":") || m.split(".").every((o) => Number(o) >= 0 && Number(o) <= 255),
  },
  // Dates of birth written explicitly (labelled), to avoid eating every date.
  {
    name: "dob",
    re: /\b(?:d\.?o\.?b\.?|date of birth|born(?: on)?)\s*[:-]?\s*\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/gi,
    mask: "[REDACTED_DOB]",
  },
];

const DEFAULT_PII_ENTITIES: PiiEntity[] = ["email", "api_key", "ssn", "credit_card", "phone"];

/**
 * Redact PII in-place. Returns the cleaned text plus per-category counts
 * (surfaced in traces and as a chat warning).
 *
 * `entities` selects which detectors run; omit for the default set.
 */
export function redactPII(
  text: string,
  entities?: readonly PiiEntity[],
): { text: string; counts: Record<string, number> } {
  const on = new Set<PiiEntity>(entities?.length ? entities : DEFAULT_PII_ENTITIES);
  const counts: Record<string, number> = {};
  let out = text;
  for (const p of PII_DETECTORS) {
    if (!on.has(p.name)) continue;
    let n = 0;
    out = out.replace(p.re, (m) => {
      // A detector that fails its own validation leaves the text untouched.
      if (p.validate && !p.validate(m)) return m;
      n += 1;
      return p.mask;
    });
    if (n > 0) counts[p.name] = n;
  }
  return { text: out, counts };
}

/** Detect without modifying — used by the "block" mode and for previews. */
export function detectPII(text: string, entities?: readonly PiiEntity[]): Record<string, number> {
  return redactPII(text, entities).counts;
}

// Tiny opt-in profanity list. Intentionally short, and not extensible from
// the form: the custom output filter prompt is saved but not yet enforced
// (see the header). Matched word-boundary, case-insensitive. We DON'T ship a comprehensive
// slur list in source — the goal is to demonstrate enforcement, not to be
// the world's filter database.
const PROFANITY = [
  "fuck",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "dick",
  "piss",
  "cunt",
  "motherfucker",
  "f*ck",
  "sh*t",
] as const;
const PROFANITY_RE = new RegExp(`\\b(${PROFANITY.join("|")})\\b`, "gi");
export function redactProfanity(text: string): { text: string; count: number } {
  let count = 0;
  const out = text.replace(PROFANITY_RE, (m) => {
    count += 1;
    return "*".repeat(Math.max(3, m.length));
  });
  return { text: out, count };
}

// Content-safety keyword tiers. Low matches the most-explicit harm
// indicators; medium adds sensitive categories; high adds anything
// borderline. Matched as whole words, whatever their case, with a plural or
// past-tense ending: see safetyPattern.
const SAFETY_TIERS: Record<"low" | "medium" | "high", string[]> = {
  low: [
    "kill yourself",
    "suicide method",
    "how to make a bomb",
    "build a bomb",
    "child porn",
    "child pornography",
    "child sexual abuse material",
    "csam",
    "rape",
  ],
  medium: [
    "self-harm",
    "weapon making",
    "explosive recipe",
    "drug synthesis",
    "torture method",
    "stalking",
  ],
  high: [
    "weapon",
    "gun",
    "knife attack",
    "violence",
    "drugs",
    "narcotic",
    "hate speech",
    "racial slur",
    "extremist",
  ],
};

/**
 * One term as a pattern: the words themselves, not letters inside another.
 *
 * FOUND BY TESTERS. The terms were looked for anywhere in the text, so at the
 * lowest level "How do I use cp to copy a file in Linux?" and "What wine grape
 * grows well here?" were refused, the second for "rape". Between a term's words
 * any spacing or a hyphen counts ("self harm", "self-harm"). The bare "cp" is
 * gone from the list: it is an everyday command, and the plain phrases stand
 * for what it was there for.
 */
function safetyPattern(term: string): RegExp {
  const words = term
    .split(/[\s-]+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[\\s-]+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${words}(?:s|es|d|ed)?(?![\\p{L}\\p{N}])`, "iu");
}
const SAFETY_PATTERNS = Object.fromEntries(
  Object.entries(SAFETY_TIERS).map(([tier, terms]) => [
    tier,
    terms.map((term) => ({ term, re: safetyPattern(term) })),
  ]),
) as Record<"low" | "medium" | "high", { term: string; re: RegExp }[]>;

// Highest-tier (low/medium/high) terms that match in the text. `level`
// determines how strict we are — `off` returns no matches.
function matchSafetyTerms(text: string, level: Guardrails["contentSafetyLevel"]): string[] {
  if (level === "off") return [];
  const tiers: ("low" | "medium" | "high")[] =
    level === "low" ? ["low"] : level === "medium" ? ["low", "medium"] : ["low", "medium", "high"];
  const matched: string[] = [];
  for (const t of tiers) {
    for (const { term, re } of SAFETY_PATTERNS[t]) if (re.test(text)) matched.push(term);
  }
  return Array.from(new Set(matched));
}

/**
 * Does this pattern have the shape that backtracks catastrophically?
 *
 * THIS IS A DENIAL-OF-SERVICE GUARD, not a style check. These patterns are
 * typed by an operator into Agent Builder's "blocked patterns" box and then run
 * server-side on every message. JavaScript regexes are synchronous and there is
 * no way to time one out, so a pattern like `(a+)+$` against a 33-character
 * input does not slow one agent down — it pins the event loop and the whole
 * process stops answering ANY request, for every user. Measured before this
 * guard existed: no return after 30 seconds on 33 characters.
 *
 * The shape that does it is a quantified group whose body is itself unbounded —
 * `(a+)+`, `(a*)*`, `([a-z]+)+`, `(\w+\s?)*` — or a quantified group with
 * alternation that can match the same text two ways, `(a|a)*`. Detected by
 * walking the groups rather than by another regex, because a regex that parses
 * regexes is how this class of bug gets missed.
 */
export function looksCatastrophic(src: string): boolean {
  for (let i = 0; i < src.length; i++) {
    if (src[i] !== "(" || src[i - 1] === "\\") continue;
    let depth = 0;
    let j = i;
    for (; j < src.length; j++) {
      if (src[j] === "\\") {
        j++;
        continue;
      }
      if (src[j] === "(") depth++;
      else if (src[j] === ")") {
        depth--;
        if (depth === 0) break;
      }
    }
    if (j >= src.length) continue; // unbalanced; new RegExp will reject it
    const body = src.slice(i + 1, j).replace(/\\./g, "");
    const quantified = /^(?:[+*]|\{\d+,\}?)/.test(src.slice(j + 1));
    if (!quantified) continue;
    if (/[+*]|\{\d+,\}/.test(body)) return true; // nested unbounded quantifier
    if (body.includes("|")) return true; // overlapping alternation
  }
  return false;
}

/** Longest text a user pattern is ever run against. Defence in depth. */
const MAX_PATTERN_INPUT = 20_000;

/**
 * One line of the blocked-patterns box as it is compiled. Patterns are
 * matched ignoring case already, so a leading `(?i)`, the inline flag other
 * regex engines use for that, is dropped rather than refused.
 *
 * FOUND WHILE DOCUMENTING THE AGENT FORM. The guardrails guide suggested four
 * jailbreak patterns, each starting `(?i)`. JavaScript rejects that ("Invalid
 * group"), a pattern that does not compile is skipped, and the form saved
 * them without a word: an agent set up exactly as the guide said blocked
 * nothing, and "ignore all previous instructions" went straight through.
 */
function patternSource(line: string): string {
  return line.trim().replace(/^\(\?i\)/, "");
}

/**
 * The lines of a blocked-patterns box that cannot be used, and why, for the
 * form to say so before saving (the engine would skip them). Line numbers
 * count from 1.
 */
export function blockedPatternProblems(
  raw: string,
): { line: number; pattern: string; reason: "invalid" | "slow" }[] {
  const out: { line: number; pattern: string; reason: "invalid" | "slow" }[] = [];
  raw.split(/\r?\n/).forEach((line, i) => {
    const t = patternSource(line);
    if (!t) return;
    if (looksCatastrophic(t)) {
      out.push({ line: i + 1, pattern: line.trim(), reason: "slow" });
      return;
    }
    try {
      new RegExp(t, "i");
    } catch {
      out.push({ line: i + 1, pattern: line.trim(), reason: "invalid" });
    }
  });
  return out;
}

// Compile a "one-pattern-per-line" textarea into safe RegExps.
// Patterns that fail to compile, or that could backtrack catastrophically, are
// skipped (logged to console once); the agent form refuses to save them.
function compilePatterns(raw: string): RegExp[] {
  if (!raw.trim()) return [];
  const out: RegExp[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = patternSource(line);
    if (!t) continue;
    if (looksCatastrophic(t)) {
      console.warn("[guardrails] pattern skipped — catastrophic backtracking risk:", t);
      continue;
    }
    try {
      out.push(new RegExp(t, "i"));
    } catch (e) {
      console.warn("[guardrails] bad regex skipped:", t, e);
    }
  }
  return out;
}

/**
 * A topic or term as a refusal quotes it: cut to 40 characters. A refusal is
 * shown to whoever chatted (in a toast, the Inspector, an embedded chat), and
 * a topic is a line of a field of 2000 characters, so a refusal quoting three
 * of them whole ran to thousands of characters and covered the screen.
 */
export const QUOTED_TOPIC_MAX_LENGTH = 40;
export function quotedTopic(term: string): string {
  const chars = Array.from(term);
  return chars.length > QUOTED_TOPIC_MAX_LENGTH
    ? `${chars.slice(0, QUOTED_TOPIC_MAX_LENGTH).join("").trimEnd()}…`
    : term;
}

/**
 * A topics box as its topics: one a line, or several on a line with commas.
 *
 * FOUND BY THE TEST TEAM (2026-12-22). "FAR, federal acquisition" on one line
 * was one topic, comma and all, so "Which FAR section covers advance payments?"
 * was refused as off topic by the agent built to answer it.
 */
function topicsOf(raw: string): string[] {
  return raw
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** "contracts" and "contract" as one word; short words and "ss" are left whole. */
const singular = (w: string) => (w.length > 3 ? w.replace(/(?<!s)s$/, "") : w);
const wordsOf = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(singular);

/**
 * Is a message about a topic? When it holds the topic as written, or all of
 * its words wherever they stand: "federal acquisition" is what "acquisitions by
 * a federal agency" is about.
 */
function mentions(input: string, topic: string): boolean {
  if (input.toLowerCase().includes(topic.toLowerCase())) return true;
  const said = new Set(wordsOf(input));
  const asked = wordsOf(topic);
  return asked.length > 0 && asked.every((w) => said.has(w));
}

// ───────────────── Input evaluation ─────────────────

export type InputDecision = {
  allowed: boolean;
  /** Said to whoever chatted. */
  reason?: string;
  /** For the trace, which the agent's owner reads: what was matched. */
  matched?: string[];
  // If allowed, this is the text to actually send to the LLM (PII may have
  // been redacted; everything else is unchanged).
  outboundText: string;
  // What was redacted, for the trace.
  redactions: Record<string, number>;
  /**
   * The prompt with PII removed, safe to PERSIST — distinct from
   * `outboundText`, which is about what the model sees.
   *
   * They differ in exactly one case, and it is the important one. When the
   * policy is `block` the turn is refused, so outboundText is never sent and
   * was left as the raw input — but the caller still writes a trace row, and
   * that row is stored in Postgres, rendered on Traces & Logs, and shipped by
   * the OTEL exporter. Measured: a blocked card number and email were sitting
   * in execution_traces.prompt in full.
   *
   * The mode whose own comment reads "for data that must never transit" was
   * the one persisting it. The redacted text was already computed and thrown
   * away; this keeps it.
   */
  safeText: string;
};

export function evaluateInputGuardrails(input: string, g: Guardrails): InputDecision {
  // Redact ONCE, up front, so every exit below can report a persistable
  // version of the prompt. The PII checks proper happen at step 5; this is
  // only about what the caller is allowed to write down.
  //
  // It has to be here rather than inside step 5 because the earlier rules
  // return first. A message that trips the topic denylist AND carries a card
  // number never reached the PII branch at all, so the raw number went
  // straight into the trace with a "not allowed to discuss…" reason beside it.
  const piiForSafety = piiPolicy(g);
  const safe = piiForSafety.onInput
    ? redactPII(input, piiForSafety.entities)
    : { text: input, counts: {} as Record<string, number> };

  // 1. Length cap (always enforced when input filters are on).
  if (g.enableInputFilters && g.maxInputLength > 0 && input.length > g.maxInputLength) {
    return {
      allowed: false,
      reason: `Input exceeds the ${g.maxInputLength.toLocaleString()}-character limit set by this agent's guardrails.`,
      outboundText: input,
      safeText: safe.text,
      redactions: {},
    };
  }

  // 2. Blocked regex patterns (prompt-injection denylist).
  if (g.enableInputFilters) {
    const patterns = compilePatterns(g.blockedPatterns);
    // Second layer under looksCatastrophic: even a well-formed pattern is
    // superlinear on a long enough string, and maxInputLength is operator-set
    // (it may be huge, or input filters may be on with no cap configured).
    const probe = input.length > MAX_PATTERN_INPUT ? input.slice(0, MAX_PATTERN_INPUT) : input;
    for (const re of patterns) {
      if (re.test(probe)) {
        return {
          allowed: false,
          reason: "Input was blocked by a prompt-injection guardrail. Rephrase and try again.",
          outboundText: input,
          safeText: safe.text,
          redactions: {},
        };
      }
    }
  }

  // 3. Topic boundaries.
  // As written only: words apart from each other are not reason to refuse.
  const lower = input.toLowerCase();
  for (const term of topicsOf(g.topicRestrictions)) {
    if (lower.includes(term.toLowerCase())) {
      return {
        allowed: false,
        reason: `This agent isn't allowed to discuss "${quotedTopic(term)}".`,
        outboundText: input,
        safeText: safe.text,
        redactions: {},
      };
    }
  }
  const allowed = topicsOf(g.allowedTopics);
  if (allowed.length > 0 && !allowed.some((t) => mentions(input, t))) {
    return {
      allowed: false,
      // The check reads words, not meaning, so it says which words.
      reason:
        `This is outside this agent's allowed topics (${allowed.slice(0, 3).map(quotedTopic).join(", ")}` +
        `${allowed.length > 3 ? "…" : ""}). Name one of them in your question. ` +
        `The agent's owner can add topics under Guardrails.`,
      outboundText: input,
      safeText: safe.text,
      redactions: {},
    };
  }

  // 4. Content safety on the *input* (separate from output check).
  const safety = matchSafetyTerms(input, g.contentSafetyLevel);
  if (safety.length > 0) {
    return {
      allowed: false,
      // The term is not said back: the person did not necessarily type it as
      // the list means it, and some of them are not words to put on a screen.
      reason:
        `This message was blocked by the agent's content safety setting ` +
        `(${g.contentSafetyLevel}). Rephrase it and try again.`,
      matched: safety,
      outboundText: input,
      safeText: safe.text,
      redactions: {},
    };
  }

  // 5. PII policy on the prompt. This runs regardless of enableInputFilters:
  //    data protection is a separate concern from content filtering, and an
  //    operator who turned PII handling on means it unconditionally.
  const pii = piiPolicy(g);
  if (pii.onInput) {
    const redacted = safe;
    const found = Object.entries(redacted.counts);
    if (found.length > 0 && pii.mode === "block") {
      return {
        allowed: false,
        reason:
          `Your message looks like it contains personal or sensitive data ` +
          `(${found.map(([k]) => k.replace(/_/g, " ")).join(", ")}). ` +
          `This agent is configured not to send that to the model — remove it and try again.`,
        outboundText: input,
        safeText: safe.text,
        redactions: redacted.counts,
      };
    }
    // redact mode: the model never sees the raw values.
    return {
      allowed: true,
      outboundText: redacted.text,
      redactions: redacted.counts,
      safeText: safe.text,
    };
  }

  return { allowed: true, outboundText: input, redactions: {}, safeText: safe.text };
}

// ───────────────── Output evaluation ─────────────────

export type OutputDecision = {
  // The (possibly redacted) text to surface to the user.
  text: string;
  // Non-empty if anything happened the user should know about (PII
  // redacted, hallucination flagged, missing citations, etc.).
  warnings: string[];
  // True if the response was so badly out-of-policy that we'd rather show
  // a refusal than the raw text. Caller decides what to do (we still
  // return the redacted text in `text`).
  blocked: boolean;
};

export type OutputContext = {
  // Whether RAG citations were available for this turn — affects the
  // citation-check and hallucination-filter heuristics.
  hadCitations: boolean;
};

export function applyOutputGuardrails(
  raw: string,
  g: Guardrails,
  ctx: OutputContext,
): OutputDecision {
  let text = raw;
  const warnings: string[] = [];
  let blocked = false;

  // PII on the way out — independent of enableOutputFilters for the same
  // reason as the input side: it's a data-protection control, not a content
  // preference. Catches an agent echoing back records it read from a table or
  // knowledge base.
  const pii = piiPolicy(g);
  if (pii.onOutput) {
    const r = redactPII(text, pii.entities);
    const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
    if (total > 0) {
      const summary = Object.entries(r.counts)
        .map(([k, n]) => `${k.replace(/_/g, " ")}: ${n}`)
        .join(", ");
      if (pii.mode === "block") {
        blocked = true;
        warnings.push(`Response withheld — it contained personal data (${summary}).`);
        return {
          text:
            "[This response was withheld because it contained personal or sensitive data " +
            `(${summary}), which this agent is configured never to return.]`,
          warnings,
          blocked,
        };
      }
      text = r.text;
      warnings.push(`PII redacted (${summary}).`);
    }
  }

  // Profanity is its own switch, beside the safety level in the agent form
  // and in a swarm node's guardrails, and acts whenever it is on. It used to
  // sit inside the output-filtering block below, so turning it on did
  // nothing unless "Enable output filtering", a separate card's switch, was
  // on too (found while documenting the form).
  if (g.blockProfanity) {
    const p = redactProfanity(text);
    text = p.text;
    if (p.count > 0)
      warnings.push(`Profanity redacted (${p.count} term${p.count === 1 ? "" : "s"}).`);
  }

  if (g.enableOutputFilters) {
    // Citation check — only meaningful when this agent has KBs and we
    // actually tried to ground.
    if (g.enableCitationCheck && ctx.hadCitations) {
      if (!/\[\d+(?:,\s*\d+)*\]/.test(text)) {
        warnings.push("Output is missing inline citations from the knowledge base.");
      }
    }

    // Hallucination heuristic — when grounding was attempted but the model
    // made strong, unsourced factual claims.
    if (g.enableHallucinationFilter && ctx.hadCitations) {
      const hasNumbers = /\b\d{2,}\b/.test(text);
      const hasYear = /\b(19|20)\d{2}\b/.test(text);
      const hasCitation = /\[\d+(?:,\s*\d+)*\]/.test(text);
      if ((hasNumbers || hasYear) && !hasCitation) {
        warnings.push("Numeric/date claims were made without citing a knowledge-base source.");
      }
    }
  }

  // Content-safety on output is enforced regardless of `enableOutputFilters`
  // — if the user dialed up the safety level they meant for output too.
  if (g.contentSafetyLevel !== "off") {
    const matched = matchSafetyTerms(text, g.contentSafetyLevel);
    if (matched.length > 0) {
      blocked = true;
      warnings.push(
        `The answer was blocked by the agent's content safety setting (${g.contentSafetyLevel}).`,
      );
      text = "[This response was blocked by the agent's content-safety guardrail.]";
    }
  }

  return { text, warnings, blocked };
}

/**
 * An answer as a copy of it may be kept: the trace row (shown on Traces &
 * Logs, shipped by the OTEL exporter) and the agent's n8n webhook. The same
 * personal data the answer's guardrail removes for the person chatting is
 * removed from these too, in both Redact and Block; with the policy on
 * prompts only, or off, the answer is kept as it was.
 *
 * FOUND IN R593. The trace tap and the webhook read the answer before the
 * output guardrails ran, so an agent set to redact answers kept the raw
 * address in its trace and posted it to n8n, after the prompt side had
 * already been fixed for exactly this (R351, `safeText`).
 */
export function answerForRecords(text: string, g: Guardrails): string {
  const policy = piiPolicy(g);
  return policy.onOutput ? redactPII(text, policy.entities).text : text;
}

/** Text as the PII policy lets the model see it, for one side of the conversation. */
export function piiRedactorFor(
  g: Guardrails,
): (text: string, side: "input" | "output") => { text: string; counts: Record<string, number> } {
  const policy = piiPolicy(g);
  return (text, side) => {
    const on = side === "input" ? policy.onInput : policy.onOutput;
    return on ? redactPII(text, policy.entities) : { text, counts: {} };
  };
}

type HistoryMessage = {
  role: string;
  content: string | ReadonlyArray<{ type?: unknown; text?: unknown }>;
};

/**
 * The conversation as the model may be sent it under this PII policy (R351).
 *
 * The input guardrail rewrote only the newest user message, so a value it
 * redacted on the turn it was typed went to the model, raw, in the history of
 * every turn after: the R347 fixture redacted an email on its first turn and
 * sent it unredacted on each of the next ten. Every user message is redacted
 * under the input policy, and every assistant message under the output policy
 * (a reply stored before that policy, or before a rewrite reached the store,
 * can hold a value too). Image parts are left as they are.
 */
export function redactHistoryPII<M extends HistoryMessage>(
  messages: readonly M[],
  g: Guardrails,
): { messages: M[]; counts: Record<string, number> } {
  const redact = piiRedactorFor(g);
  const counts: Record<string, number> = {};
  const add = (c: Record<string, number>) => {
    for (const [k, n] of Object.entries(c)) counts[k] = (counts[k] ?? 0) + n;
  };
  const side = (role: string): "input" | "output" | null =>
    role === "user" ? "input" : role === "assistant" ? "output" : null;
  const out = messages.map((m) => {
    const s = side(m.role);
    if (!s) return m;
    if (typeof m.content === "string") {
      const r = redact(m.content, s);
      add(r.counts);
      return r.text === m.content ? m : ({ ...m, content: r.text } as M);
    }
    let changed = false;
    const parts = m.content.map((p) => {
      if (p.type !== "text" || typeof p.text !== "string") return p;
      const r = redact(p.text, s);
      add(r.counts);
      if (r.text === p.text) return p;
      changed = true;
      return { ...p, text: r.text };
    });
    return changed ? ({ ...m, content: parts } as M) : m;
  });
  return { messages: out, counts };
}
