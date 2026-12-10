import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Table,
  UL,
} from "@/components/docs/DocsShell";

// Every expression on this page is run on the sample by
// tests/unit/ontologyDocsExamples.test.ts, and must appear here as printed.

export const Route = createFileRoute("/docs/ontology_/modelling")({
  head: () => ({
    meta: [
      { title: "Enterprise Ontology · Modelling — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "How to model a business: choosing object types, derived properties, value types, links and their cardinality, metrics that cannot double count, rules, actions and the words AI reads — with worked examples, patterns, common mistakes and a glossary.",
      },
      {
        property: "og:title",
        content: "Enterprise Ontology · Modelling — AgentSwarms Documentation",
      },
      {
        property: "og:description",
        content: "Model a business, with worked examples and patterns.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/ontology/modelling" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/ontology/modelling" }],
  }),
  component: OntologyModellingPage,
});

function OntologyModellingPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="Modelling a business"
        description="How to choose object types, properties, links, metrics, rules and actions, with examples from the Northwind Outfitters sample. Every expression here has been run on the sample, so what you copy works."
      />

      <H2 id="modelling-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            The <strong>Northwind Outfitters</strong> sample, to try each example as you read: under{" "}
            <strong>Analysis → Enterprise Ontology</strong> it is created in one click, six tables
            and a full model, and it is yours to change. A second copy is called{" "}
            <em>Northwind Outfitters 2</em>.
          </>,
          <>
            For your own model, the tables in the lakehouse, in a schema you own or were given: a
            type binds to a lakehouse table, one row per object (
            <DocLink to="/docs/ontology" hash="binding">
              Binding to the lakehouse
            </DocLink>
            ).
          </>,
          <>
            For an action that writes, write access to that table&apos;s schema: an action changes
            data through the lakehouse as the person who runs it, or as the owner when it waited for
            the owner&apos;s approval.
          </>,
        ]}
      />

      <H2 id="types">Object types: the nouns</H2>
      <P>
        An object type is a kind of thing the business names, counts or acts on, with its own
        identity. Good candidates are the nouns in the questions people already ask.
      </P>

      <Shot
        src="/docs-shots/ontology/type-editor.png"
        alt="The What it is card of the Order object type in the Model tab: Name Order, Label, Description A customer's purchase: one checkout, one or more lines, Also called purchase, sale, transaction, Domain Sales, Status certified, A kind of Nothing (a type of its own), an icon and colour picker, and Implements Party"
        width={746}
        height={556}
        caption="The Order type in the sample, in Model. The description says what one object is, and Also called lists the words people use for it; Ask and agents read both, so a question about purchases can be matched to Order."
      />
      <UL>
        <li>
          <strong>One row is one object.</strong> Bind the type to the table whose rows are the
          things. The key must be unique; <strong>Draft from tables</strong> measures it and will
          not use a key that is not.
        </li>
        <li>
          <strong>The title is what people call it</strong>: a name, not an id. An order has no
          name, so its number is its title, and the app shows &ldquo;Order 1063&rdquo;.
        </li>
        <li>
          <strong>A subtype is a filter on the same table</strong>: VIP customer is a Customer where{" "}
          <C>{"segment = 'Enterprise'"}</C>. It inherits the properties and links.
        </li>
        <li>
          <strong>An attribute is not a type.</strong> Country is a property of a customer, until it
          has attributes of its own (a region, a tax rate); then it becomes a type with a link.
        </li>
        <li>
          <strong>Events can be objects.</strong> A shipment has its own key, dates and status, so
          it is a type linked to its order, not a column on it.
        </li>
      </UL>

      <H3 id="type-fields">The type&apos;s fields</H3>
      <P>
        <strong>Model</strong> → a type in the list opens its editor. The owner edits the draft;
        anyone else reads the same cards, or edits a copy with <strong>Propose a change</strong>.
        The draft saves itself a moment after each change, and a name is checked when you leave its
        field.
      </P>
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            limits:
              "PascalCase: a capital letter, then letters and digits, up to 64 characters; no other type, value type or interface may have it",
            example: "Order, OrderLine",
            body: "How links, rules, actions and exports refer to the type. A rename carries through to the links, rules, actions and subtypes that name it.",
          },
          {
            name: "Label",
            default: "The name",
            limits: "Up to 120 characters",
            body: "What people see in the graph, the object view and answers.",
          },
          {
            name: "Description",
            limits: "Up to 4,000 characters",
            body: "What one object is, in a sentence. Ask and agents read it to match a question to the type.",
          },
          {
            name: "Also called",
            limits: "Comma-separated; up to 50 words of up to 100 characters each",
            example: "purchase, sale, transaction",
            body: "The words people use for it, so a question about purchases finds Order.",
          },
          {
            name: "Domain",
            limits: "Up to 80 characters",
            example: "Sales",
            body: "Groups the type in the Model list; a type with none is under No domain.",
          },
          {
            name: "Status",
            default: "draft",
            body: "draft, certified or deprecated. Certified types are marked wherever they appear.",
          },
          {
            name: "A kind of",
            default: "Nothing (a type of its own)",
            body: "Another type whose properties and links this one inherits: VIP customer is a kind of Customer.",
          },
          {
            name: "Icon and colour",
            body: "How the type is drawn in the graph and on the canvas: 18 icons, 8 colours.",
          },
          {
            name: "Implements",
            body: "Shown when the model has interfaces: click one to say this type has its properties.",
          },
          {
            name: "Table",
            default: "Not bound (an abstract type)",
            body: (
              <>
                Under <strong>Where its objects come from</strong>: the lakehouse table whose rows
                are the objects. <strong>Preview rows</strong> shows the first rows and the count;{" "}
                <strong>Add a property per unmapped column</strong> adds the rest of its columns,
                and makes an <C>id</C> or <C>…_id</C> column the key when there is none.
              </>
            ),
          },
          {
            name: "Only rows where",
            limits: "Up to 2,000 characters; one row's columns only",
            example: "segment = 'Enterprise'",
            body: "Makes the type a subtype of the same table. Checked as you type.",
          },
          {
            name: "Told to AI",
            limits: "Up to 4,000 characters",
            example:
              "Revenue means the certified revenue metric; exclude test orders unless asked.",
            body: "How an assistant should treat the type: defaults, exclusions, the metric to prefer.",
          },
        ]}
      />
      <P>
        Each row of <strong>Properties</strong> has a <strong>Key</strong> toggle (at most eight
        properties make up the key), a <strong>Title</strong> star (the one property shown as the
        object&apos;s name), a snake_case <strong>Name</strong>, a <strong>Type</strong> (a base
        type or one of the model&apos;s value types), a <strong>Column</strong> or, after{" "}
        <em>Derive it with an expression</em>, an expression of up to 2,000 characters,{" "}
        <strong>Required</strong>, <strong>Sensitivity</strong> and a <strong>Description</strong>.
        Of the four sensitivities only <em>restricted</em> changes what people see;{" "}
        <em>internal</em> and <em>confidential</em> label the property for whoever reads the model.
      </P>

      <H2 id="properties">Properties: what is known about each object</H2>
      <P>
        A property is a column, or a value derived from the row&apos;s own columns with an
        expression:
      </P>
      <Table
        headers={["Property", "Expression"]}
        rows={[
          ["An order's month", <C key="m">{"date_trunc('month', ordered_on)"}</C>],
          [
            "An order's size band",
            <C key="b">
              {
                "CASE WHEN total_amount >= 1000 THEN 'large' WHEN total_amount >= 250 THEN 'medium' ELSE 'small' END"
              }
            </C>,
          ],
          ["An e-mail's domain", <C key="d">{"lower(regexp_extract(email, '@(.+)$', 1))"}</C>],
        ]}
      />
      <P>
        An expression reads one row&apos;s columns: arithmetic, comparisons, <C>CASE</C>, and
        functions for numbers, text, dates and patterns. It cannot read another table or another
        row; that is what links and metrics are for. Anything else (a sub-query, a comment, an
        unknown function) is refused when it is saved. Mark a property <strong>restricted</strong>{" "}
        and only the ontology&apos;s owner sees it.
      </P>

      <H2 id="value-types">Value types and interfaces</H2>
      <P>
        A <strong>value type</strong> gives a property meaning, and its checks become rules on every
        property that uses it: EmailAddress (a pattern), OrderStatus (allowed values: placed, paid,
        shipped, delivered, cancelled, returned), Money (a unit, USD), CountryCode (a pattern: two
        capital letters). An <strong>interface</strong> is a shape several types share: Party (a
        name and an e-mail) is implemented by Customer and Supplier, so &ldquo;every party without
        an e-mail&rdquo; has one answer.
      </P>
      <H3 id="value-type-fields">The value type&apos;s fields</H3>
      <P>
        <strong>Model</strong>, then <strong>+</strong> and <strong>Value type</strong>, adds one
        called <em>NewValueType</em> on <em>string</em> and opens it. A property uses it by choosing
        its name as the property&apos;s type. The editor lists the properties that do under{" "}
        <em>Used by</em>.
      </P>
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            limits:
              "PascalCase, up to 64 characters; no other type, value type or interface may have it",
            example: "EmailAddress, OrderStatus",
            body: "Checked when you leave the field. A rename carries through to every property that uses it.",
          },
          {
            name: "Based on",
            default: "string",
            body: "The type underneath: string, integer, decimal, float, boolean, date, datetime or timestamp. A minimum or maximum needs a number type.",
          },
          {
            name: "Description",
            limits: "Up to 4,000 characters",
            body: "What a value means, for people and for Ask.",
          },
          {
            name: "Allowed values",
            limits: "One per line; up to 500 values of up to 200 characters each",
            example: "placed, paid, shipped, each on its own line",
            body: "Leave it empty for any value. Each line is one value, compared as text; spaces at either end and empty lines are dropped when it is saved.",
          },
          {
            name: "Pattern",
            limits: "Up to 500 characters; must be a valid regular expression",
            example: "^[A-Z]{2}$",
            body: "A regular expression every value matches in full.",
          },
          {
            name: "Unit",
            limits: "Up to 40 characters",
            example: "USD, minutes, kg",
            body: "Shown next to values.",
          },
          {
            name: "Minimum, Maximum",
            body: "The smallest and largest value allowed. The minimum cannot be greater than the maximum.",
          },
        ]}
      />
      <P>
        <strong>Remove value type</strong> asks first and says how many properties use it; those go
        back to the base type.
      </P>

      <H2 id="links">Links: how things relate</H2>
      <P>A link has a name read from each end and a cardinality.</P>
      <Table
        headers={["Cardinality", "Read one way", "Read the other way", "Joined through"]}
        rows={[
          [
            "many to one",
            "an Order is placed by a Customer",
            "a Customer's orders",
            <>
              a key on the order (<C>customer_id</C>)
            </>,
          ],
          [
            "one to one",
            "a Shipment ships an Order",
            "an Order's shipment",
            <>
              a key on the shipment (<C>order_id</C>)
            </>,
          ],
          [
            "many to many",
            "an Order contains Products",
            "a Product is ordered in Orders",
            <>
              a join table (<C>order_lines</C>)
            </>,
          ],
          [
            "many to one, to itself",
            "an Employee reports to an Employee",
            "an Employee's direct reports",
            <>
              a key on the same table (<C>manager_id</C>)
            </>,
          ],
        ]}
      />
      <P>
        Name a link for the relationship, as a verb or a role, and give it a name for the other
        direction too: <C>placed_by</C> and <C>orders</C>, <C>reports_to</C> and{" "}
        <C>direct_reports</C>. Those names are what people see in the graph and the object view,
        what Search around offers, and what AI reads.
      </P>

      <H3 id="link-fields">The link&apos;s fields</H3>
      <FieldList
        items={[
          {
            name: "From, To",
            required: true,
            body: "The two types. The link is read from From: an Order is placed by a Customer.",
          },
          {
            name: "Name, read from the From side",
            required: true,
            limits:
              "snake_case: a lowercase letter, then lowercase letters, digits and _, up to 64 characters",
            example: "placed_by",
            body: "Checked when you leave the field; a name that does not fit is put back, and the message offers one that does.",
          },
          {
            name: "Label",
            limits: "Up to 120 characters",
            example: "placed by",
            body: "The words shown on the link in the graph.",
          },
          {
            name: "Name, read from the To side",
            limits: "As the From-side name; may be left empty",
            example: "orders",
            body: "How the other end reads it: a Customer's orders. Checked when you leave the field, like the From-side name.",
          },
          {
            name: "How many",
            body: "Many to one, One to one, One to many, or Many to many (which needs a join table).",
          },
          {
            name: "As a sentence",
            limits: "Up to 300 characters",
            example: "{Order} is placed by {Customer}",
            body: "The link in words, with types in braces; the hint under it shows how it reads.",
          },
          {
            name: "Description",
            limits: "Up to 4,000 characters",
            body: "What the relationship means, for people and AI.",
          },
          {
            name: "How objects are matched",
            required: true,
            body: "Through a key (a property on each side, up to eight pairs) or through a join table (its columns for each side).",
          },
        ]}
      />
      <Callout kind="info" title="When the draft will not save">
        Text fields stop at their limits, and names are checked when you leave them, so a draft
        rarely holds what its save refuses. When it does (an expression emptied to be retyped, a
        model imported from elsewhere), the save says which field, in words, and sends nothing until
        it is fixed: <em>Not saved. The metric Customer.customer_count: Expression is empty</em>.
        Click <strong>Not saved</strong> to try again; nothing you typed is dropped.
      </Callout>

      <H2 id="metrics">Metrics: what is measured</H2>
      <P>A metric is an aggregate over its type&apos;s properties, on the type it measures:</P>
      <Table
        headers={["Metric on Order", "Expression"]}
        rows={[
          ["Revenue", <C key="r">{"SUM(total_amount)"}</C>],
          ["Delivered orders", <C key="d">{"count_if(status = 'delivered')"}</C>],
          [
            "Share of orders delivered",
            <C key="s">{"count_if(status = 'delivered') / COUNT(*)"}</C>,
          ],
          ["Median order value", <C key="m">{"median(total_amount)"}</C>],
          [
            "Revenue from delivered orders",
            <C key="v">{"SUM(total_amount) FILTER (WHERE status = 'delivered')"}</C>,
          ],
        ]}
      />
      <P>
        <strong>Certify</strong> the ones the business has agreed on: they are marked in every
        answer, and AI prefers them.
      </P>

      <H3 id="double-count">A metric that would double count</H3>
      <P>
        Revenue is a metric on Order. Order 1271, $1,231.61, contains three products. Group revenue
        by product through <C>contains</C> and each of the three products would be credited the
        whole $1,231.61: $3,694.83 in total, three times what was sold. That is a{" "}
        <strong>fan-out</strong>: a link with many objects at the far end repeats the measured
        object once per match.
      </P>
      <P>
        So a metric can be grouped by its own type&apos;s properties, or by the properties of a type
        it reaches <strong>to one</strong> of (an order&apos;s one customer, that customer&apos;s
        segment), and nothing else. Revenue by product is refused with that reason, in the Metrics
        tab, in Ask and for agents.
      </P>
      <Callout kind="why" title="Measure at the grain you group by">
        Each order line has one product, so the line&apos;s revenue,{" "}
        <C>{"SUM(quantity * unit_price * (1 - discount))"}</C> on OrderLine, grouped through the
        line&apos;s <C>product</C> link, gives revenue by product correctly. Put a metric on the
        type that has one row per thing you will break it down by.
      </Callout>

      <H2 id="rules">Rules: what must hold true</H2>
      <P>
        A rule is written in words (what people read and agents are told) and, where it can be, as a
        check:
      </P>
      <Table
        headers={["Kind", "Example"]}
        rows={[
          ["Required", "Every customer has a name"],
          ["Unique", "Every customer has their own Customer ID (implied by the key)"],
          ["Matches a pattern", "An e-mail is an e-mail (implied by the EmailAddress value type)"],
          ["Within a range", "A supplier's rating is 1 to 5"],
          ["One of a list", "An order's status is one OrderStatus allows"],
          ["The link resolves", "An order's customer exists (implied by the link)"],
          [
            "A condition",
            <>
              <C>{"delivered_on >= shipped_on"}</C>; <C>{"discount BETWEEN 0 AND 0.5"}</C>
            </>,
          ],
        ]}
      />
      <P>
        A condition reads like a database CHECK: an object breaks it when it is false. When it
        cannot be decided because a value is missing, it is not counted as broken; a{" "}
        <strong>required</strong> rule catches the missing value itself. Use severity for what
        happens next: critical for what breaks reports, warning for what someone should look at,
        info for what is merely odd.
      </P>

      <H3 id="rule-fields">The rule&apos;s fields</H3>
      <P>
        <strong>Rules</strong> → <strong>Rule</strong> opens the dialog; the pencil on a rule edits
        it. <strong>Save rule</strong> stays off until the kind has what it needs, and the rule is
        stored with only the fields its kind reads.
      </P>
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            limits: "Up to 200 characters",
            example: "Order totals are not negative",
            body: "How the rule is listed in Rules and in a run's results.",
          },
          {
            name: "In words",
            required: true,
            limits: "Up to 1,000 characters",
            body: "What people read, and what agents are told.",
          },
          {
            name: "About",
            default: "The first type bound to a table",
            body: "The type whose objects are checked. Only types bound to a table are offered.",
          },
          {
            name: "Kind",
            default: "Condition must hold",
            body: "Must be filled in, Must be unique, Must match a pattern, Must be within a range, Must be one of, Link must point at something, or Condition must hold.",
          },
          {
            name: "Property, Link",
            body: "The property the first five kinds check, or the link (through a key) the sixth follows.",
          },
          {
            name: "Condition every object meets",
            limits: "Up to 2,000 characters; the type's properties only",
            example: "total_amount >= 0",
            body: "For Condition must hold. Checked as you type; the hint lists the properties it may use.",
          },
          {
            name: "Pattern (regular expression)",
            limits: "Up to 500 characters",
            body: "For Must match a pattern: every value matches it in full.",
          },
          {
            name: "At least, At most",
            body: "For Must be within a range; either may be left empty.",
          },
          {
            name: "Allowed values",
            limits: "One per line; up to 200 characters each",
            body: "For Must be one of.",
          },
          {
            name: "Severity",
            default: "warning",
            body: "info, warning or critical.",
          },
        ]}
      />

      <H2 id="actions">Actions: how data changes</H2>
      <P>
        Data changes only through action types, so every change has a reason, a check and a record.
      </P>
      <UL>
        <li>
          <strong>Update order status</strong> changes one property. Its criteria,{" "}
          <C>{"status <> 'cancelled'"}</C>, stop it being used on a cancelled order; it requires
          approval; agents may only propose it.
        </li>
        <li>
          <strong>Change customer segment</strong> needs no approval, and agents may not use it at
          all.
        </li>
        <li>
          <strong>Add customer</strong> creates an object; its key must be new.
        </li>
      </UL>
      <P>
        Every request is kept with who asked (a person or an agent), who decided, and each value
        before and after.
      </P>
      <H3 id="action-fields">The action type&apos;s fields</H3>
      <P>
        <strong>Actions</strong>, then <strong>Action type</strong>, opens <em>New action type</em>;
        the pencil on an action type opens it to edit. Only types bound to a table are offered,
        since an action writes to the table. <strong>Save</strong> stays off until the dialog has
        nothing to fix, and each field says what is wrong under it.
      </P>
      <FieldList
        items={[
          {
            name: "Name",
            required: true,
            limits:
              "snake_case: a lowercase letter, then lowercase letters, digits and _, up to 64 characters; no other action may have it",
            example: "update_status",
            body: "How agents and the API name the action.",
          },
          {
            name: "Label",
            limits: "Up to 120 characters",
            example: "Update order status",
            body: "What people see on the action's button.",
          },
          {
            name: "On",
            required: true,
            body: "The object type it acts on. Choosing another clears Sets these properties.",
          },
          {
            name: "Does",
            default: "Change an object",
            body: (
              <>
                <em>Change an object</em>, <em>Create an object</em> or <em>Delete an object</em>.
                Switching to a change drops the key from <em>Sets these properties</em>, since the
                key is what finds the object; switching to a delete drops them all; switching to a
                create makes the key required.
              </>
            ),
          },
          {
            name: "Sets these properties",
            body: (
              <>
                The properties a request fills in; derived properties are not offered. A change
                needs at least one and cannot set the key (its chip is off). A create needs the key:{" "}
                <em>Creating one needs its key: customer_id.</em> A delete sets none, so the field
                is hidden.
              </>
            ),
            limits: "Up to 50",
          },
          {
            name: "Only when",
            limits: "Up to 2,000 characters",
            example: <C>{"status <> 'cancelled'"}</C>,
            body: "A condition on the object as it is now, written like a rule's condition. A request on an object that does not meet it is refused, and the condition is checked again when a request is approved.",
          },
          {
            name: "Description",
            limits: "Up to 2,000 characters",
            body: "What the action is for. Agents read it to decide when to use it.",
          },
          {
            name: "A person approves each one",
            default: "On",
            body: "A request waits under the Actions tab until the ontology's owner approves or rejects it, and approving applies it as the owner. Off, a person's request runs at once.",
          },
          {
            name: "Agents",
            default: "Agents may request it; a person approves",
            body: "Agents may not use it, may request it for a person to approve, or may run it. With A person approves each one on, an agent's request waits as well.",
          },
        ]}
      />

      <H2 id="words">Writing for people and AI</H2>
      <P>
        The words in the model are what Ask and agents read. Describe each type in a sentence; add
        synonyms people use (&ldquo;client&rdquo; and &ldquo;account&rdquo; for Customer); say in
        the ontology&apos;s description what is <em>not</em> modelled (&ldquo;Shipping costs and
        returns are not modelled&rdquo;), so a question about it is refused rather than guessed.
        Verify good answers: verified questions answer without a model call and are re-run when you
        publish.
      </P>

      <H2 id="patterns">Patterns</H2>
      <Table
        headers={["Pattern", "How"]}
        rows={[
          [
            "Header and lines",
            "Order and OrderLine: measures that depend on the product live on the line.",
          ],
          [
            "Many to many through a bridge",
            "An order contains products through order_lines; declare the join table on the link and walk it like any other.",
          ],
          [
            "A hierarchy",
            "An employee reports to an employee: a link from a type to itself, read as reports_to one way and direct_reports the other. The graph walks it in both directions.",
          ],
          [
            "A lifecycle",
            "A status value type with its allowed values, an action that moves it with criteria and approval, and a rule for the states that must not happen.",
          ],
          [
            "A subtype by filter",
            "VIP customers are customers where the segment is Enterprise: no second table.",
          ],
          [
            "A shared shape",
            "Customer and Supplier implement Party, so a question about parties has one answer.",
          ],
          [
            "Per-team views",
            <>
              Share once with a row filter of <C>{"{{user.region}}"}</C>: each person sees their own
              region&apos;s objects everywhere, the graph and Ask included.
            </>,
          ],
        ]}
      />

      <H2 id="mistakes">Common mistakes</H2>
      <UL>
        <li>
          <strong>Grouping a header&apos;s metric by a line&apos;s property.</strong> It is refused;
          move the metric to the line.
        </li>
        <li>
          <strong>A key that is not unique.</strong> Every lookup and link from it is ambiguous. The
          Model tab lists it as a problem, and Draft from tables does not use it.
        </li>
        <li>
          <strong>A link that matches few rows.</strong> Draft from tables drops a guessed link
          below a 60% match and shows its rate. Most often the two keys have different types (a text
          id against a number).
        </li>
        <li>
          <strong>Sharing before publishing.</strong> People you share with read the published
          version; before the first publish there is nothing to see.
        </li>
        <li>
          <strong>Expecting the graph to show every link.</strong> It draws 8 per link and 150
          objects, and says where it stopped. Open the object for all of them, or use Search around
          for whole sets.
        </li>
      </UL>

      <H2 id="glossary">Glossary</H2>
      <Table
        headers={["Term", "Meaning"]}
        rows={[
          ["Object type", "A kind of thing, bound to a table; each row is an object"],
          ["Object set", "A type's objects, filtered and searched; the result of Search around"],
          ["Key, title", "What identifies an object; what people call it"],
          ["Derived property", "A value computed from the row's own columns"],
          ["Value type", "A type with meaning: allowed values, a pattern, a range, a unit"],
          ["Interface", "Properties several types share"],
          ["Link type", "How two types relate, named from each end, with a cardinality"],
          ["To one, fan-out", "Walking a link to at most one object; to possibly many"],
          ["Search around", "Walking links from a set to the objects at the end"],
          ["Metric, certified", "An aggregate on a type; one the business has agreed on"],
          [
            "Rule, implied rule",
            "What must hold true; one the model implies without anyone writing it",
          ],
          ["Action, criteria", "The governed way data changes; what must hold for it to apply"],
          ["Agent mode", "Whether agents may not use an action, may propose it, or may run it"],
          ["Draft, version", "What the owner edits; what everyone else reads, frozen at publish"],
          [
            "Trust envelope",
            "What an answer used and could not see: metric, types, tables, restrictions, open rules",
          ],
          [
            "Verified question",
            "A question and plan the owner has checked; re-run as an evaluation",
          ],
          ["Apache Ossie", "The open interchange format the ontology imports and exports"],
        ]}
      />

      <H3 id="related">Related</H3>
      <UL>
        <li>
          <DocLink to="/docs/ontology/guide">The guide</DocLink> — what an ontology is, a first hour
          with the sample, reading the graph.
        </li>
        <li>
          <DocLink to="/docs/ontology">Enterprise Ontology</DocLink> — the reference.
        </li>
      </UL>

      <NextPrev current="/docs/ontology/modelling" />
    </>
  );
}
