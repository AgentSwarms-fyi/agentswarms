# Testing

> Part of the [AgentSwarms docs](../README.md#documentation).

```bash
npm run test
```

Runs the whole suite (Vitest, Node environment). No database, no network, no
credentials — it is safe to run anywhere and safe for a fork to run in CI.

```bash
npm run test:watch
```

## Before you push

CI runs, in order: route generation, `tsc --noEmit`, ESLint, Vitest, and the
Vite build. ESLint runs **Prettier as a rule**, so an unformatted file — a
test, a doc, anything the config does not ignore — is a lint _error_, not a
warning. One command runs the same four steps locally:

```bash
npm run check
```

It takes a few minutes because the build is real. Run it before every push;
`npm run format` fixes the formatting half in place.

## Browser checks

`tests/e2e` holds Playwright checks that load the **built** app in Chromium
(R324). The unit suite runs code in Node and `scripts/ui-smoke.mjs` renders
every route on the server; neither runs a page in a browser, so a page that
rendered and then crashed while hydrating passed both. Each public page must
show its heading with no uncaught page error, no console error and no error
boundary; the docs must navigate on the client, and the sign-in card must
switch to sign-up, which only happens once the page has hydrated.

```bash
npm run build
npm run test:e2e
```

The config starts `node server.mjs` itself on port 4173 (`E2E_PORT`). Before
the checks, a setup project (`warm.setup.ts`) loads each page once, one at a
time (R343). The server answers its health check before it has rendered a page,
and on a cold, loaded machine the first four pages, loaded at once, took 24 to
55 s, so one ran past the 60 s budget in three local gates. CI
installs Playwright's Chromium; locally, `E2E_CHANNEL=chrome` drives the
Chrome you already have instead of downloading one. They need no backend and
no secrets: the pages covered render without a session. Signed-in pages are
not covered yet; that needs a database CI can own, such as `supabase start`.

## Tests that run Python

A few tests check what the generated Python actually does, so they run it:
in a local interpreter that can import what the snippet needs, otherwise in
the sandbox's runtime image (`NOTEBOOK_RUNTIME_IMAGE`, or the image Compose
built), otherwise they skip with a warning. CI has neither, so there they
skip.

In the image, the whole run shares **one container**
(`tests/fixtures/runtimeImage.ts`). Starting a container from the 3.25 GB
image took 46 s on an idle machine and several minutes under the full suite;
when each snippet started its own, at least one ran past its 300 s budget in
three of four full runs, a timeout and never a wrong answer. Now the first
file that needs Python starts the container in a `beforeAll` with a budget of
its own, every snippet runs as a fresh `python` process inside it (about 5 s),
and the run's global setup (`tests/setup/runtimePython.ts`) removes it at the
end. A killed run leaves it behind for at most an hour: it exits on its own
and Docker removes it.

## What is covered

| Area                    | File                                        | Why it matters                                        |
| ----------------------- | ------------------------------------------- | ----------------------------------------------------- |
| Read-only SQL guard     | `tests/unit/sqlSafety.test.ts`              | A security boundary — everything past it executes     |
| Local SQL semantics     | `tests/unit/localEngine.test.ts`            | What any engine must get right (NULLs, paging, joins) |
| Cross-engine agreement  | `tests/differential/duckdb.test.ts`         | AlaSQL and DuckDB must answer the same question alike |
| Dialect routing         | `tests/differential/dialectRouting.test.ts` | Compiled SQL must run on the engine that receives it  |
| DuckDB type boundary    | `tests/unit/duckdbEngine.test.ts`           | BigInt, DECIMAL, identifier quoting, isolation        |
| Parquet mirror          | `tests/unit/parquetMirror.test.ts`          | The cache must answer identically to the rows         |
| Data quality checks     | `tests/unit/dataQualityCore.test.ts`        | Decides whether a dataset is trustworthy              |
| Upload parsing          | `tests/unit/datasetParse.test.ts`           | Decides the shape of every uploaded dataset           |
| NL→SQL eval harness     | `tests/unit/nl2sqlEval.test.ts`             | Keeps the eval itself honest, without a model call    |
| Request limiting        | `tests/unit/rateLimit.test.ts`              | Enforces the documented governance ceilings           |
| Dashboard pages         | `tests/unit/biDashboardPages.test.ts`       | A widget must land where the dashboard reads it       |
| **End-to-end journeys** | `tests/journey/`                            | The seams between units — where the real bugs were    |
| **Browser checks**      | `tests/e2e/`                                | The client: hydration, navigation, page errors        |

## Journey tests

```bash
npx vitest run tests/journey
```

Unit tests check a function. Journey tests check the SEAMS between functions,
which is where every defect that reached a user actually lived: a semantic model
that would not compile for the configured engine, a widget written to a mirror
nothing reads, a chart that survived a reload but rendered empty. Each unit
involved was correct and tested.

`tests/journey/semanticToDashboard.test.ts` chains the REAL production functions
in the order the product calls them — compile the metric, run it on the
configured engine, build the widget, place it on a page, strip it for storage,
read it back, merge the stored results — and asserts on what the user would see.
Both engines are driven through `runLocalSelect` via `LOCAL_ENGINE`, so engine
selection is under test too.

**Nothing in here may re-implement production logic.** If a step needs a helper
buried in a component or a route handler, extract it. A copy passes while the
product breaks, which is precisely how these bugs survived.

A journey test is only worth its runtime if it FAILS for the original reason.
These were verified by mutation: reintroducing the quoting bug fails 4 of them,
reintroducing the mirror-only write fails 8. Do the same when you add one.

## Mutation-check anything that guards a boundary

A test that guards security or determinism should be broken ON PURPOSE once,
before you trust it. Passing proves nothing about what a test would catch, and
these are exactly the tests nobody notices are hollow — an access check that
cannot fail looks identical to one that works.

The record so far, each verified rather than assumed:

| Reintroduced defect                           | Tests that fail |
| --------------------------------------------- | --------------- |
| Dialect-locked semantic fragments             | 4 journey       |
| "Add to dashboard" writing only the mirror    | 8 journey       |
| A cosmetic column mask (values left in rows)  | 2 ACL           |
| Unknown viewer failing OPEN instead of closed | 3 ACL           |
| A duplicate migration version                 | 1 migration     |

## The differential harness

Every server-side local query now goes through one entry point
(`utils/data/localEngine.server`), which runs either DuckDB (the default) or
AlaSQL (`LOCAL_ENGINE=alasql`, the escape hatch). **The same question asked
through two surfaces must not produce two answers** — that is what this suite
enforces.

It used to be worse: three engines, including a hand-written AST interpreter
behind the `sql_query` agent tool. That interpreter is gone.

`tests/differential/` runs a shared corpus through every engine and compares
canonicalised results. It exists for two jobs:

1. **Catch drift today.** On its first run it found three bugs in the
   interpreter: `!=` admitted NULL rows, `LIMIT n OFFSET m` paged wrongly, and
   a qualified column in a JOIN resolved to the wrong table — each silently
   returning wrong data to an AI agent. Those assertions live on in
   `tests/unit/localEngine.test.ts`, now aimed at whichever engine is active.
2. **Make a future engine swap provable.** Replacing an engine (with DuckDB,
   say) means adding one adapter to `engines.ts` and watching the corpus. That
   is the difference between an evidence-based migration and a leap.

To see the differences rather than a pass/fail:

```bash
npm run test:differential
```

### One engine everywhere: DuckDB

Local datasets execute in two places, and **both now run DuckDB**:

| Surface                                           | Engine                          |
| ------------------------------------------------- | ------------------------------- |
| SQL workbench, local datasets                     | **DuckDB-Wasm, in the browser** |
| BI Workspace "Ask AI", local datasets             | **DuckDB-Wasm, in the browser** |
| Agent `sql_query` tool                            | DuckDB, on the server           |
| Scheduled BI refresh, prep flows, semantic runner | DuckDB, on the server           |
| Any warehouse connection                          | The warehouse                   |

`lib/browserDuckdb.ts` is the browser engine; `utils/data/localEngine.server.ts`
is the server one. Both convert values through the same `lib/duckdbValues`, so
a `COUNT`'s BigInt and a `DECIMAL` land identically on either side.

#### Why this changed

The browser used to run **AlaSQL**, and the two engines disagreed. Measured
before the swap with `npx vite-node evals/nl2sql/engine-gap.ts` — which runs
every NL-to-SQL reference query, known-good SQL, on both engines and compares
results — AlaSQL scored **56/61 against DuckDB's 61/61**. Every failure was a
window function, and **three of the five were silent**:

- _share of total_ — AlaSQL dropped the computed column entirely, so the chart
  rendered with no measure;
- _running total_ — AlaSQL returned `0` for every row, so a cumulative chart
  was a flat line at zero;
- _top-N-per-group_ — a different row set.

`RANK()` and a CTE referenced from a subquery failed outright. Joins were
identical on both, which is why this went unnoticed for so long.

Every BI tool that executes in two places runs the same engine in both:
MotherDuck advertises that a query working locally is guaranteed to work in the
cloud; Evidence pairs build-time DuckDB with DuckDB-Wasm in the browser. Two
different engines over one dataset is the arrangement nobody ships on purpose.

Those five queries are now in the differential corpus, so the gap cannot
reopen. `engine-gap.ts` is kept — it is the check to run if the browser engine
is ever changed again.

#### The first-query cost, and what the user sees

The engine is ~8 MB compressed, fetched once per browser and cached after. That
is a real wait the first time, so it is **explained rather than hidden**:

- loading starts on `listDatasets` — i.e. when a data page opens, not
  when Run is pressed — so it overlaps the Supabase round trips and the user
  choosing a table;
- `SqlEngineStatus` shows **"Starting the SQL engine…" with a real progress
  bar**, driven by duckdb-wasm's byte-level `instantiate` callback rather than
  an indeterminate spinner (measured: ~50 progress events per cold load);
- it renders **nothing** once ready — a permanent "engine: ok" badge is noise;
- a failure says so, names `/engine-check`, and points at CSP/proxy as the
  usual cause, instead of leaving a Run button that does nothing.

All initialisation shares **one promise**, so twelve widgets mounting together
trigger one download. A failed init clears that promise so a retry can work.

#### Verifying it in a real browser

Unit tests and the bundler cannot tell you whether WebAssembly instantiates
behind a customer's Content-Security-Policy, whether a proxy mangled the
`.wasm`, or whether the worker was blocked. Those failures happen on someone
else's machine.

**Open `/engine-check`** on the deployment in question. It runs the exact
queries the old engine got wrong, against four fixture rows, and prints
pass/fail per case plus which wasm bundle the browser selected. It is
unauthenticated and touches no user data, so it is safe to hit while
diagnosing a locked-down environment.

It reported **10/10 on the `eh` bundle** when the migration landed.

### DuckDB, the default engine

`tests/differential/duckdb.test.ts` measures DuckDB against AlaSQL. It runs
**every** corpus query and matches on all but nine, each recorded in
`DUCKDB_DIFFERENCES` with a reason: NULL ordering (DuckDB is NULLS LAST, as
PostgreSQL is), summing a numeric column that holds strings, four window
functions AlaSQL computes differently, and a CTE that refers to itself.

Anything **not** in that list must match. A new divergence fails the test, so
promoting DuckDB to the default was a decision made against a written list of
what changes rather than a hope that nothing did.

It is now the default; `LOCAL_ENGINE=alasql` takes the escape hatch (see
[DEPLOYMENT.md](./DEPLOYMENT.md)). **A test that wants a specific engine must
name it** — `process.env.LOCAL_ENGINE = "alasql"`. Unsetting the variable no
longer selects AlaSQL, and a harness written that way would quietly run DuckDB
twice and claim both engines agreed. `runOn()` in the journey suite asserts
`res.engine` for exactly this reason.

Entries in `DUCKDB_DIFFERENCES` are asserted to **still** differ — if you fix
one, the test fails and you must update the record. That is deliberate: an
undocumented behaviour change in a query engine is exactly what this suite
exists to prevent.

### Adding to the corpus

Add the shape to `tests/differential/corpus.ts` with a note saying which part
of the product emits it. Keep the corpus **synthetic**: statements in the
`sql_query_history` table are real user queries and may embed customer
identifiers, so they are never committed.

Two aliases to avoid — `total` and `value` are reserved words in AlaSQL and
fail to parse, which is a real (if minor) product divergence rather than a
corpus problem.

## NL-to-SQL evaluation

"AI-powered BI" is a measurable claim. This measures it.

```bash
npm run eval:nl2sql
```

It asks the BI analyst a fixed set of plain-English questions, runs the SQL it
generates against the bundled sample data, and compares the RESULT to a
reference query's result. Output is an execution-accuracy percentage with a
per-category breakdown, so a regression can be located rather than just felt.

**It costs money and never runs in CI.** It calls a real model through your own
`/api/bi` endpoint, so it needs a running app and a token:

| Variable            | Meaning                                           |
| ------------------- | ------------------------------------------------- |
| `EVAL_BASE_URL`     | The running app (default `http://localhost:8080`) |
| `EVAL_ACCESS_TOKEN` | A Supabase access token for a signed-in user      |
| `EVAL_MODEL`        | Optional `provider::model` choice                 |
| `EVAL_ONLY`         | Run one question id, or one category              |

### Baseline

| Date       | Model                                       | Question set     | Execution accuracy        |
| ---------- | ------------------------------------------- | ---------------- | ------------------------- |
| 2026-07-31 | `anthropic/claude-haiku-4.5` via OpenRouter | 23 questions, v1 | 78.3% (18/23), 1 run      |
| 2026-07-31 | same, after the result-shape prompt fix     | 23 questions, v1 | **82.6% (19/23), 3 runs** |

**The v1 numbers above are not comparable to what follows.** v2 grew the set to
45 questions across seven bundled datasets, instead of concentrating twelve of
twenty-four on `saas_sales`.

| Date       | Model                                       | Question set       | Execution accuracy                     |
| ---------- | ------------------------------------------- | ------------------ | -------------------------------------- |
| 2026-08-01 | `anthropic/claude-haiku-4.5` via OpenRouter | 45 questions, v2   | **84.4% (38/45)**, 1 run               |
| 2026-08-01 | same, after value linking                   | 45 questions, v2   | **86.7% (39/45)**, **3 runs (strict)** |
| 2026-08-01 | same, one ambiguous question corrected      | 45 questions, v2.1 | **88.9% (40/45)**, **3 runs (strict)** |

By category: aggregate 6/6, grouping 9/9, date 4/4, lookup 3/3, ambiguity 1/1,
ranking 7/10, filter 6/9, ratio 2/3.

> **Every number above is on AlaSQL and is superseded.** They were measured
> while AlaSQL was the default engine, against a 45-question set. Both the
> engine and the set have changed, so they are not comparable to what follows —
> do not quote 88.9%.

### Baseline on DuckDB (v3)

The runs below were measured against the 61-question v3 set. The set has since
grown to **66 questions across 11 categories** — a `dirty` category of 5 was
added — so a fresh run is not comparable to these rows line for line.

| Date       | Model                                       | Set              | Execution accuracy       | Failure mix                        |
| ---------- | ------------------------------------------- | ---------------- | ------------------------ | ---------------------------------- |
| 2026-08-02 | `anthropic/claude-haiku-4.5` via OpenRouter | 61 questions, v3 | **73.8% (45/61)**, 1 run | wrong 9 · **error 6** · refused 1  |
| 2026-08-02 | same, after the schema-format fix           | 61 questions, v3 | **75.4% (46/61)**, 1 run | wrong 12 · **error 1** · refused 2 |

**Read the failure mix, not just the headline.** The score moved 1.6 points,
which is inside single-pass noise. What actually changed is that **engine
errors went 6 → 1**: five questions had been failing because the prompt
rendered a column named `season` of type `number` as `season number`, which
the model read as a two-word column name — and DuckDB's own error ("a name
containing a space must be quoted") reinforced the misreading. Three of those
became passes, two became wrong answers. Queries that could not run now run.

Both rows are **single passes and therefore provisional** by this file's own
rule. `EVAL_REPEATS=3` has not been done on v3.

By category (run 2): grouping 9/9, lookup 3/3, filter 8/9, ranking 8/10,
aggregate 5/6, join 5/7, date 3/4, window 3/6, ratio 1/3, ambiguity 1/4.

#### Two failures that are the harness's fault, not the model's

Recorded rather than quietly fixed, because both change what a score means:

- **`bottom-n` is graded on column ORDER.** The model returned
  `(2012, Hornets, 10.6)` where the reference has `(Hornets, 2012, 10.6)` —
  the same answer transposed. The grader matches columns by position, on
  purpose, because matching by name made a rename look like a wrong answer.
  Position is the lesser evil but it is not free, and this is the cost.
- **`ambiguous-biggest-security-problem` answered `T1566.001` where the
  reference names `Spearphishing Attachment`.** Those are the same technique
  in two columns. The question is under-specified, which is what the
  `ambiguity` category is for — but it means that question currently measures
  a convention rather than correctness.

### v3: what changed and why

The v2.1 set had **zero multi-table questions and zero window functions**. That
was not an oversight so much as a shadow cast by the engine: it was authored
against AlaSQL, which supports neither, so the limits of the engine had
quietly become the limits of the measurement. An execution-accuracy score for a
BI product that never joins two tables is not measuring the product.

v3 adds 16 questions:

| Added       | n   | What it covers                                                                                  |
| ----------- | --- | ----------------------------------------------------------------------------------------------- |
| `join`      | 7   | Composite keys, anti-joins, columns named differently on each side, filters on the joined table |
| `window`    | 6   | Top-N-per-group, share of total, running totals, self-joins on consecutive periods              |
| `ambiguity` | 3   | Was one question; now four                                                                      |

The reference answers were checked against reality, not just for running:
`window-biggest-improvement` returns **Celtics +42**, which is the real NBA
record (2007-08, 24→66 wins), and `join-champ-double` (56) plus
`join-champ-mismatch` (12) sum to the 68 constructor-champion seasons.

`tests/unit/nl2sqlEval.test.ts` now enforces floors — at least 5 join, 5
window and 3 ambiguity questions, and under half the set may be `LIMIT 1` — so
the set cannot silently narrow back.

The first v2 pass scored 80.0%, and reading the failures found two defects in
the QUESTIONS rather than in the model: "which countries got more than half
their electricity from renewables?" and "which franchise had the most wins in a
single season?" both admit more than one correct output shape, while their
reference queries demanded a particular one. Questions with two right answers
were reworded to name the columns they want — which is this file's existing
standard ("a question you cannot answer unambiguously in SQL does not belong in
a score"), not a concession to a failing case. The grader was NOT touched.

**The remaining failures are real, and they cluster.** `filter` and `ranking`
hold seven of the nine. Two returned zero rows because the model invented a
literal — `fraud_flag` is `Y`/`N` and `status` is `BENIGN`, both plainly listed
in the schema block it was given. That is the same weakness v1 recorded, now
reproduced on data it had never seen, which is the strongest evidence yet that
it is a property of the pipeline rather than of one dataset. Literal fidelity
was addressed by VALUE LINKING rather than by prompt wording, because the
wording was already there and could not have worked: the prompt said "match
string literals exactly as they appear in the schema" while the schema block
listed only column names and types. No literal ever appeared in it, so on a
column like `fraud_flag` the model was being asked to copy something it had
never been shown.

`inferColumns` now records every distinct value of a string column that has few
enough of them, and `describeColumn` renders them — `fraud_flag string
values=[N|Y]`. The eval calls that same production renderer rather than
formatting columns itself, so it cannot drift into scoring a prompt the app
never sends.

Effect, single pass: **filter 6/9 → 8/9** and **ratio 2/3 → 3/3**, the two
categories holding the literal-guessing failures. `aggregate` and `ambiguity`
each dropped by one question, which on a single pass is most likely sampling
noise — `EVAL_REPEATS=3` has since been run, and returns the SAME 39/45 — but as a
STRICT score, where a question counts only if it passed all three attempts.
Same number, much stronger claim.

It also inverts the guess above: surviving three passes says the `aggregate`
and `ambiguity` dips are REAL, not sampling noise. Value linking bought
`filter` and `ratio` at a small cost elsewhere rather than being free.

The repeats earned their cost in composition rather than total —
`health-infant-mortality-worst` passed on one pass and fails across three.

**Known defect in the question set.** That question ("Which country had the
highest infant mortality in 2019?") is the third instance of an ambiguity two
others were already corrected for: it admits a one-column answer (`Nigeria`)
while its reference demands country AND value. The model is right and the
question is wrong. It has since been corrected AND re-measured in one
step, which is the only way to change a question set without leaving this table
describing something that no longer exists.

**88.9% (40/45), v2.1, three runs strict.** `ranking` 7/10 -> 8/10 and every
other category byte-identical — only the corrected question moved, which is the
evidence that the edit did what it claimed and nothing else.

Be clear about what that 2.2 points is: **the product did not improve, the
measurement got less wrong.** A question with two correct answers was grading
the model on a coin toss. Fixing a question after watching it fail is
uncomfortably close to tuning to the score, and what makes it defensible is
that the defect is in the QUESTION rather than the grader, that two identical
defects were corrected before this result was ever seen, and that the grader
itself remains untouched. If the only justification had been "this case failed
and I wanted it to pass", it should have stayed.

The v1 per-category breakdown was: aggregate 4/4, grouping 4/4, date 3/3,
ratio 2/2, lookup 2/2, ranking 2/4, filter 1/3, ambiguity 1/1. Ranking and
filter were the weak spots, so v2 deliberately adds more of both — a score that
avoids what a model is bad at is not a measurement.

**Run it more than once.** Model sampling makes a single pass noisy — during
this baseline a category went 4/4 → 3/4 → 4/4 with no code change at all, which
looked exactly like a regression. `EVAL_REPEATS=3` scores a question as passing
only if it passed _every_ attempt, so flakiness shows up as a failure rather
than as luck. The 82.6% above is the strict three-run figure and is the number
to compare against.

The first run showed roughly half the misses were "right analysis, wrong result
shape" — extra columns nobody asked for, or a superlative answered with a full
ranking. Three lines were added to the SQL prompt in response (project only
what was asked, `LIMIT 1` for superlatives, match literals exactly), which is
what took the score up. That loop — measure, read the failure mode, change the
prompt, re-measure — is the entire reason this exists.

The four remaining failures:

- **filter (2)** — genuinely wrong SQL. One counted 2,098 rows where the answer
  is 4,219; the other filtered two string values and matched nothing. Literal
  values read out of the schema are the weak spot, and the prompt fix did not
  move them.
- **ranking (2)** — one returns an empty result; one returns the right rows and
  values with the columns in a different order, which the grader counts as
  wrong. That second one is arguably over-strict, and it is left alone
  deliberately: tuning the grader because a case you want to pass is failing is
  how an eval stops meaning anything.

Haiku was chosen to keep a run cheap enough to repeat often; a larger model
would very likely score higher.

### How it grades

**Execution accuracy, not SQL text.** Many statements answer a question
correctly, so string comparison would score paraphrases as failures and push
the prompt toward imitating one author's style instead of being right. Column
aliases and column order are ignored; values are not. Row order matters only
for questions marked `ordered` — a ranking returned in the wrong order is the
wrong answer.

Failures are separated into _wrong answer_, _engine error_ and _refused_,
because those need different fixes.

### Adding questions

Add to `evals/nl2sql/questions.ts` with a reference query and a note saying
what the question would catch if it broke. Writing the reference is the
discipline that keeps this honest: a question you cannot answer unambiguously
in SQL does not belong in a score.

Aliasing to `total` or `value` is safe on DuckDB, the default engine, and a
parse error on AlaSQL. Questions written before the default flipped avoid both
words; newer ones do not. If you run the eval with `LOCAL_ENGINE=alasql` expect
those newer questions to fail on the reference query itself.

New questions should be `join` or `window` shaped unless there is a specific
gap elsewhere — those two categories were entirely absent until v3, and the
floors in `nl2sqlEval.test.ts` exist to keep them from disappearing again.

**A score is only comparable to another run on the SAME engine.** The eval
inherits `LOCAL_ENGINE`, and both the reference query and the model's query run
on it — so DuckDB's window functions, CTEs and subqueries, and the absence of
AlaSQL's reserved-word failures, move the number without any prompt or model
change. `npm run eval:nl2sql` prints the engine beside the score for this
reason.

`tests/unit/nl2sqlEval.test.ts` checks the harness itself on every push (that
every reference query still runs, and that the grader accepts and rejects the
right things) without spending a model call.

## Integration tests

Tests that need a real Supabase project live under `tests/integration/` and are
**excluded from the default run** (see `vitest.config.ts`). CI must never be
able to write to a database, and a fork must be able to run the suite. Run them
deliberately, against a throwaway project:

```bash
npm run test:integration
```

They need `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Without them the
suite **skips cleanly** rather than failing, so running it on a machine with no
project configured is a no-op.

`--dir tests/integration` does NOT work, which is why there is a dedicated
config: the default config excludes that directory, and `--dir` narrows the
search without lifting the exclude, so the run exits "No test files found".

**The audit hash chain is verified here and only here.** Each audit event
hashes its content plus its predecessor's hash, so an edit or a deletion breaks
every link after it. `audit_chain_verify()` lets the database check its own
chain, which is the weaker half of the guarantee — whoever can rewrite rows can
usually re-run the trigger. The property that matters is that the NDJSON
archive shipped off the box can be verified by a DIFFERENT implementation, and
`src/lib/auditChain.ts` is it.

One trap makes that module necessary rather than optional: the trigger hashes
`detail::text`, Postgres's JSONB rendering, which orders object keys by LENGTH
then bytewise and puts a space after `:` and `,`. `JSON.stringify` produces
neither, so the obvious verifier reports a perfectly intact trail as entirely
tampered with — destroying trust in the evidence rather than in an attacker.
The unit tests cannot catch drift there, because they would agree with a wrong
implementation; only the integration test, which recomputes hashes the trigger
actually wrote, can. **Run it after touching `jsonbText`.**

**A break is not always an attacker, and one cause was ours.** `user_id` is one
of the hashed fields, and until migration `20260850000000` the column carried
`ON DELETE SET NULL` so that "the trail outlives the account". Deleting one
account therefore rewrote a hashed field on every row it had produced, and
verification reported "an event was altered or removed" from the first such row
onwards. Found on a live instance: 167 rows with a NULL `user_id`, earliest at
`chain_seq` 324, and the check breaking at exactly 324. The foreign key is now
gone — an append-only trail must not be edited by something else being deleted
— and `auditChainVerify` names this cause when the broken row has no `user_id`.
Rows already nulled cannot be repaired; the value that would verify them was
destroyed with the account.

When a break is reported, check the broken row's `user_id` before assuming
tampering. A compliance check that cries wolf teaches an operator to ignore the
one signal meant to tell them the trail cannot be trusted.

These tests are strictly READ-ONLY against the trail. Inserting events would
pollute it, and deleting them afterwards would leave a sequence gap that makes
the chain look tampered with from then on — the suite must not break the
guarantee it checks.

What they cover today: the cross-instance rate limiter and concurrency leases —
specifically that a configured ceiling holds across INDEPENDENT callers (the
guarantee that was broken when those limits were counted per process), and that
an expired lease frees its slot so a crashed instance self-heals. Those are
properties of the SQL, and no amount of mocking can demonstrate them. Beside
them sit the audit hash chain, the audit triggers, the gateway's semantic
cache, a Slack channel round trip and a SQL-model build — six suites in all,
each needing a real project for the same reason.

## CI

`.github/workflows/ci.yml` runs typecheck, tests and a production build on
every push to `main` and on every pull request, and, in a second job, the
browser checks against that build — a push to a side branch with
no PR open does not trigger it. No secrets are used; the build gets placeholder
`VITE_*` values, which is enough to prove the bundle compiles.

**Lint gates.** The ~3,400-violation formatting backlog that once made it
permanently red has been cleared with `npm run format`, so `npm run lint`
reports **0 errors** and CI fails on any new one.

No warnings remain. None comes from the react-hooks rule since R323, none from
react-refresh since R346, which moved every non-component export out of a
component file (helpers to modules, providers out of their hooks, the confirm
dialog's host out of its API), and none from `@typescript-eslint/no-explicit-any`
since R356. `eslint.config.js` scopes react-refresh off where it cannot apply:
route files, the server-rendered email templates, and six shadcn/ui files that
export a variants helper as the shadcn CLI writes them.

`no-explicit-any` is an **error** since R356, so a new `any` fails the lint
step. R342 to R356 took out about 220, each by the type the value has (an
`RpcMessage` of JSON values at the MCP boundary, `recordOf`/`textOf` for JSON
columns, a template's own props, a test double's `Chain` type), and checked
the pages they touched in the browser. Where `any` is the honest type, an
`eslint-disable-next-line` comment beside it says why: the tool registry's
`ToolHandler` takes "whatever the model sent", which each handler declares in
its own signature. About 93 such comments remain, mostly at untyped external
boundaries (Supabase builders, provider responses); they are the tracked
debt, and the count should go down, never up.
