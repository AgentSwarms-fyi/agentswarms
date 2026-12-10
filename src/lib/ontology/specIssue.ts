// A model the schema refuses, said in words: which type, link or rule, which
// field by the label the editor shows, and what is wrong with it.
//
// FOUND FROM THE UI (R685). Model → the link Order.placed_by → "Name, read from
// the To side" typed as "Customer orders": every autosave failed with
// `Not saved: linkTypes.0.inverseName — snake_case, starting with a lowercase
// letter`. A person reads "the link", not "linkTypes.0", and the field's label,
// not its JSON key. The same paths reached the Problems list, a copy, a
// proposal and an import.

/** The parts of a zod issue this reads; any zod 4 issue fits. */
export type SpecIssue = {
  code: string;
  path: PropertyKey[];
  message: string;
  origin?: string;
  maximum?: number | bigint;
  minimum?: number | bigint;
  values?: unknown[];
  input?: unknown;
};

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

// Field labels, as each editor shows them.
const TYPE_FIELDS: Record<string, string> = {
  name: "Name",
  label: "Label",
  pluralLabel: "Plural label",
  description: "Description",
  synonyms: "Also called",
  aiInstructions: "Told to AI",
  icon: "Icon",
  color: "Colour",
  status: "Status",
  domain: "Domain",
  extends: "A kind of",
  interfaces: "Implements",
  source: "Where its objects come from",
  table: "Table",
  filter: "Only rows where",
  primaryKey: "Key",
  titleProperty: "Title",
  properties: "Properties",
  metrics: "Metrics",
  position: "its place on the canvas",
};
const PROPERTY_FIELDS: Record<string, string> = {
  name: "Name",
  label: "Label",
  description: "Description",
  type: "Type",
  column: "Column",
  expression: "Expression",
  required: "Required",
  sensitivity: "Sensitivity",
  synonyms: "Also called",
};
const METRIC_FIELDS: Record<string, string> = {
  name: "Name",
  label: "Label",
  description: "Description",
  expression: "Expression",
  format: "Format",
  certified: "Certified",
  synonyms: "Also called",
};
const LINK_FIELDS: Record<string, string> = {
  name: "Name, read from the From side",
  from: "From",
  to: "To",
  label: "Label",
  inverseName: "Name, read from the To side",
  inverseLabel: "Label, read from the To side",
  cardinality: "How many",
  description: "Description",
  verbalization: "As a sentence",
  join: "How objects are matched",
  table: "Join table",
  fromProperties: "the matched properties",
  toProperties: "the matched properties",
  fromColumns: "the join-table columns",
  toColumns: "the join-table columns",
};
const VALUE_TYPE_FIELDS: Record<string, string> = {
  name: "Name",
  base: "Based on",
  description: "Description",
  enum: "Allowed values",
  pattern: "Pattern",
  min: "Minimum",
  max: "Maximum",
  unit: "Unit",
};
const INTERFACE_FIELDS: Record<string, string> = {
  name: "Name",
  description: "Description",
  properties: "Properties",
  type: "Type",
};
const RULE_FIELDS: Record<string, string> = {
  id: "its id",
  name: "Name",
  statement: "In words",
  objectType: "About",
  kind: "Kind",
  property: "Property",
  link: "Link",
  predicate: "Condition every object meets",
  pattern: "Pattern (regular expression)",
  min: "At least",
  max: "At most",
  values: "Allowed values",
  severity: "Severity",
  enabled: "On or off",
};
const ACTION_FIELDS: Record<string, string> = {
  name: "Name",
  label: "Label",
  description: "Description",
  objectType: "On",
  kind: "Does",
  parameters: "Sets these properties",
  property: "Property",
  criteria: "Only when",
  requiresApproval: "A person approves each one",
  agentMode: "Agents",
};
const TOP_FIELDS: Record<string, string> = {
  name: "The ontology's name",
  description: "The ontology's description",
  prefixes: "The ontology's prefixes",
  specVersion: "The model's format version",
  extensions: "An imported extension",
};

const COLLECTIONS: Record<string, { noun: string; fields: Record<string, string> }> = {
  objectTypes: { noun: "the type", fields: TYPE_FIELDS },
  linkTypes: { noun: "the link", fields: LINK_FIELDS },
  valueTypes: { noun: "the value type", fields: VALUE_TYPE_FIELDS },
  interfaces: { noun: "the interface", fields: INTERFACE_FIELDS },
  rules: { noun: "the rule", fields: RULE_FIELDS },
  actionTypes: { noun: "the action", fields: ACTION_FIELDS },
};

/** Where an issue sits: the thing it belongs to and the field's label. */
export function specIssuePlace(
  raw: unknown,
  path: readonly PropertyKey[],
): { where: string | null; field: string | null } {
  const root = rec(raw);
  const [head, index, ...rest] = path;
  if (typeof head !== "string") return { where: null, field: null };
  const coll = COLLECTIONS[head];
  if (!coll || typeof index !== "number") {
    return { where: null, field: TOP_FIELDS[head] ?? null };
  }
  const item = rec((root?.[head] as unknown[] | undefined)?.[index]);
  const name = str(item?.name);
  let where: string;
  if (head === "linkTypes") {
    const from = str(item?.from);
    where = name ? `the link ${from ? `${from}.` : ""}${name}` : `link ${index + 1}`;
  } else if (head === "rules") {
    where = name ? `the rule “${name}”` : `rule ${index + 1}`;
  } else {
    where = name ? `${coll.noun} ${name}` : `${coll.noun.replace(/^the /, "")} ${index + 1}`;
  }
  let fields = coll.fields;
  // Members of an item: a type's properties and metrics, an interface's
  // properties, an action's parameters.
  const [member, mIndex, ...mRest] = rest;
  if (
    typeof member === "string" &&
    typeof mIndex === "number" &&
    (member === "properties" || member === "metrics" || member === "parameters")
  ) {
    const owner = name ?? where;
    const m = rec((item?.[member] as unknown[] | undefined)?.[mIndex]);
    const mName = str(m?.name);
    if (member === "parameters") {
      where = `${mName ? `the parameter ${mName}` : `parameter ${mIndex + 1}`} of ${where}`;
      fields = ACTION_FIELDS;
    } else {
      const noun = member === "metrics" ? "metric" : "property";
      where = mName ? `the ${noun} ${owner}.${mName}` : `${noun} ${mIndex + 1} of ${where}`;
      fields =
        member === "metrics"
          ? METRIC_FIELDS
          : head === "interfaces"
            ? INTERFACE_FIELDS
            : PROPERTY_FIELDS;
    }
    return { where, field: fieldOf(mRest, fields) };
  }
  return { where, field: fieldOf(rest, fields) };
}

/** The label of the deepest named field on the path. */
function fieldOf(rest: readonly PropertyKey[], fields: Record<string, string>): string | null {
  let label: string | null = null;
  for (const seg of rest) {
    if (typeof seg === "string" && fields[seg]) label = fields[seg];
  }
  return label;
}

/** What is wrong, in words. */
function wrong(issue: SpecIssue, field: string | null): string {
  const max = issue.maximum !== undefined ? Number(issue.maximum) : null;
  const min = issue.minimum !== undefined ? Number(issue.minimum) : null;
  const isList = issue.origin === "array" || issue.origin === "set";
  switch (issue.code) {
    case "too_big":
      if (isList) {
        if (field === "Key") return `is at most ${max} properties`;
        if (field === "Also called") return `holds at most ${max} words`;
        return `holds at most ${max}`;
      }
      if (issue.origin === "string") return `is longer than ${max} characters`;
      return `is more than ${max}`;
    case "too_small":
      if (isList) return min === 1 ? "needs at least one" : `needs at least ${min}`;
      if (issue.origin === "string") return min === 1 ? "is empty" : `is shorter than ${min}`;
      return `is less than ${min}`;
    case "invalid_format":
      // The schema's own sentence for names ("snake_case: …"); else a shape.
      return /^(snake_case|PascalCase)/.test(issue.message)
        ? `must be ${issue.message}`
        : `is not in the right form (${issue.message})`;
    case "invalid_value":
      return Array.isArray(issue.values) && issue.values.length
        ? `must be one of ${issue.values.map(String).join(", ")}`
        : "is not one of the choices";
    case "invalid_type":
      return issue.input === undefined ? "is missing" : "has the wrong kind of value";
    default:
      return issue.message;
  }
}

/**
 * One schema issue as a sentence: "The link Order.placed_by: Name, read from
 * the To side must be snake_case: …". `raw` is the model as it was sent, so
 * the names come from it.
 */
export function specIssueInWords(raw: unknown, issue: SpecIssue): string {
  const { where, field } = specIssuePlace(raw, issue.path);
  const what = wrong(issue, field);
  const subject = field ?? (where ? "it" : "The model");
  const sentence = `${subject} ${what}`;
  if (!where) return capitalise(sentence);
  return `${capitalise(where)}: ${sentence}`;
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
