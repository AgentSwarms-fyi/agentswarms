# Security assessments

This directory is where a vulnerability assessment of AgentSwarms is **recorded**
so the next one can be run the same way and compared against the last. It holds:

- `README.md` — this file: the repeatable process, the tools, and what each
  scan covers.
- `scripts/scan.sh` — one script that runs the automated half (dependency and
  image scanning) and writes timestamped output under `reports/` (git-ignored).
- `scripts/schema-audit.sql` — a read-only audit of what the migrated database
  actually ended up with. See [The schema audit](#the-schema-audit).
- `assessments/<YYYY-MM-DD>.md` — one dated report per assessment: what was
  scanned, what was found, each finding's severity and status, and the commit
  that fixed it.

The point of keeping this in the repo is that "we scanned it once" is not a
security posture. An assessment is a snapshot; threats and dependencies move, so
the assessment is repeated on a cadence and every run leaves a dated record next
to the last one. SECURITY.md describes the controls the application _has_; this
directory is the evidence they were _checked_, and when.

- [When to run one](#when-to-run-one)
- [Scope](#scope)
- [The tools](#the-tools)
- [Running the automated scans](#running-the-automated-scans)
- [The schema audit](#the-schema-audit)
- [The manual review](#the-manual-review)
- [Writing the report](#writing-the-report)
- [Fixing findings](#fixing-findings)

---

## When to run one

- On a schedule — quarterly is the floor for a project that ships weekly.
- Before a tagged release.
- When a dependency with a large attack surface is added or a major is taken.
- After any change to an authentication, authorization, SSRF, SQL-safety, or
  credential-handling path — the code that, if wrong, is wrong in a way that
  matters.

`npm audit` and Dependabot already run continuously (see SECURITY.md →
Dependencies); this assessment is the wider, periodic sweep that also covers the
container images, the configuration, and the code paths a package advisory
cannot see.

## Scope

Every assessment covers these five areas. The dated report has a section for
each so a gap in coverage is visible rather than silent.

1. **Dependencies** — `package-lock.json` (production and dev), the Python
   service requirements, and the GitHub Actions. Known-vulnerable versions.
2. **Container images** — the images `docker-compose.yml` builds and pulls, and
   their base images. OS and language-package CVEs.
3. **Secrets** — the working tree and, where feasible, history, for committed
   credentials. `.env` is git-ignored by design; the check is that it stays
   that way and that no key, token, or password is hard-coded in source.
4. **Code and configuration** — the classes a scanner misses: authentication
   and authorization on every server entry point, Row-Level-Security and
   `SECURITY DEFINER` RPC exposure, SSRF, SQL-injection and the read-only
   guard, command/path injection, XSS, CSRF, and the HTTP security headers.
5. **Container hardening** — image pinning, dropped capabilities, read-only
   root filesystems, non-root users, and network isolation in
   `docker-compose.yml`.

## The tools

All are standard, open-source, and run as pinned container images so nothing new
is installed on the host and the version is recorded. Pull them by the digest a
previous run recorded, or by the tag below and record the digest you got.

| Tool                   | Image                            | Covers                                                                           |
| ---------------------- | -------------------------------- | -------------------------------------------------------------------------------- |
| **npm audit**          | (the toolchain already present)  | npm dependencies                                                                 |
| **osv-scanner**        | `ghcr.io/google/osv-scanner`     | lockfiles across ecosystems (npm, PyPI, GitHub Actions)                          |
| **Trivy** or **Grype** | `aquasec/trivy`, `anchore/grype` | image OS + language CVEs                                                         |
| **gitleaks**           | `zricethezav/gitleaks`           | committed secrets                                                                |
| **hadolint**           | `hadolint/hadolint`              | Dockerfile hardening lint                                                        |
| **Semgrep**            | `semgrep/semgrep`                | code-pattern SAST (optional, high-signal rulesets)                               |
| **OWASP ZAP**          | `zaproxy/zap-stable`             | DAST: the running app's headers, framing, CORS, disclosure (against a throwaway) |
| **Nuclei**             | `projectdiscovery/nuclei`        | DAST: ~10,500 web/CVE templates against the running app (throwaway, no OAST)     |

The code and RLS review is done by reading the code, not only by a scanner — the
findings that have mattered here (a read-only SQL guard bypassed by a comment
inside a string literal; a `SECURITY DEFINER` RPC that trusted a caller-supplied
user id) are not ones a generic ruleset flags.

The dynamic scan (ZAP, Nuclei) runs only against a **throwaway copy** of the
stack, never the hosted project: the production image is rebuilt with throwaway
Supabase keys, the served bundle is checked to hold zero references to the real
project, and every scanner is scoped to that one origin, with no out-of-band
interaction and no DoS/fuzz/intrusive templates. Each match is then triaged
against the source, because the High a DAST tool reports is as often a test card
on a documentation page as it is a hole. The 2026-11-07 assessment is the worked
example.

## Running the automated scans

```bash
bash docs/security/scripts/scan.sh
```

It writes to `docs/security/reports/<YYYY-MM-DD-HHMMSS>/` (git-ignored): the npm
audit JSON, the osv-scanner results, a Grype report per built image, a gitleaks
report, and a hadolint report per Dockerfile. The script pulls each scanner
image by a pinned tag and prints the digest it resolved, so the dated report can
record exactly which scanner version produced the numbers.

The script never fails the shell on findings — it is a report generator, not a
gate. Read the output, then write it up.

Grype's vulnerability database is fetched on the host with `curl`, checked
against the listing's sha256 and imported into the `agentswarms-grype-db`
volume, only when the listing is newer than the cached copy. Inside Docker
Desktop grype's own download stalls (25 minutes without finishing, against 6
seconds on the host), which is why the October assessment could not scan
images at all. The import unpacks about 1 GB, so the first run takes a while
on a slow disk.

### In CI

`.github/workflows/image-scan.yml` builds the five first-party images and scans
them, and every third-party image `docker-compose.yml` runs, with the same
pinned grype. It runs every Monday, on demand, and when an image's inputs
change. It fails on a critical finding that has a fixed version, and the run
summary shows each image's findings by severity. The exceptions are in
`.github/grype-baseline.yaml`: fixes that are not ours to apply yet, in a
third-party image. Each rule names the exact package version, its reason and
the finding that tracks it. Delete a rule when its fix lands, and add one only
with a finding to point at. The Dockerfiles' bases are
pinned by digest, and Dependabot proposes the next digest weekly (R406). A
digest bump on the same tag is the base image's security rebuild, and that pull
request is how the OS layer gets refreshed.

## The schema audit

Reading the migrations tells you what was written. This reads Postgres's own
catalog, so it sees the sum of all of them, and Supabase's default grants, which
no migration here mentions. It runs in a read-only transaction and changes nothing:

```bash
docker exec -i supabase-db psql -U postgres -d postgres < docs/security/scripts/schema-audit.sql
```

Or `psql "$DATABASE_URL" -f docs/security/scripts/schema-audit.sql` against a hosted
database. Run it after any migration that touches access, and before a release.

No `psql` on your machine? It doesn't come with Windows. The Supabase CLI can still
ask a linked project the question that matters most after applying `20261110000000`.
Run this from the repository folder, in any shell. It reads and changes nothing, and it
should list no tables. Before that migration it lists ten:

```bash
supabase db query --linked "select c.table_name from information_schema.columns c where c.table_schema = 'public' and c.column_name = 'is_sample' and not exists (select 1 from pg_trigger t where t.tgrelid = format('public.%I', c.table_name)::regclass and t.tgname = 'refuse_client_sample_flag') order by 1"
```

This is section 11 of the audit, not all of it, so it doesn't replace a full run before
a release.

After `20261214000000` (R560), section 16 asks whether a browser role can still read or
write a sealed value: a secret's, or a shared catalog or knowledge base source's
credentials. It should list nothing. Before that migration it listed twelve rows on the
project this was measured on: signed-in users could read, insert and update each of the
three columns, and signed-out users could read them.

```bash
supabase db query --linked "select t.tbl || '.' || t.col as sealed_column, r.rolname, p.priv from (values ('user_secrets', 'value'), ('catalog_sources', 'credentials'), ('kb_sources', 'credentials')) as t(tbl, col) cross join (select rolname from pg_roles where rolname in ('anon', 'authenticated')) as r cross join (values ('SELECT'), ('INSERT'), ('UPDATE')) as p(priv) where has_column_privilege(r.rolname, format('public.%I', t.tbl), t.col, p.priv) order by 1, 2, 3"
```

Each section says what healthy looks like. Sections marked "Healthy: none" should print
nothing. The others are lists to read, and what matters there is a new entry:
[the last run](./assessments/2026-11-06-schema.md) says why each one that is there is
allowed to be.

Treat its output as somewhere to start. A function that mentions `auth.uid()` has
not been shown to check it, so read the body. Then prove a suspicion by attacking it as
the real role, in a transaction you roll back:

```sql
begin;
set local role anon;
select public.some_function('00000000-0000-4000-8000-000000000001');
rollback;
```

The bug to look for first is a guard that comes out NULL. `IF NOT (auth.uid() = x)`
does not refuse a signed-out caller: the comparison is NULL, `NOT NULL` is NULL, and
`IF NULL` skips the branch. Write `IF NOT COALESCE(..., false)`.

## The manual review

For each of the five scope areas, the code review looks for:

- **Auth** — every `src/routes/api/*.ts` handler and every `createServerFn`:
  how is the caller authenticated, and does any admin action skip
  `requireSuperadmin`? Does any handler trust an owner/user id from the request
  body instead of the session?
- **RLS / RPC** — is RLS enabled on every table in `public`? Is every
  `SECURITY DEFINER` function either keyed on `auth.uid()` or revoked from
  `anon`/`authenticated`? (A new function signature re-grants EXECUTE to PUBLIC
  by default, so a superseding migration must re-`REVOKE`.)
- **SSRF** — does every outbound fetch of a user- or model-supplied URL go
  through `safeFetch`/`assertPublicUrl` (`src/utils/ssrfGuard.server.ts`), which
  resolves the name and re-checks every redirect hop — not a bare
  literal-hostname check?
- **SQL** — does untrusted SQL reach an engine only through the shared
  read-only guard (`src/lib/sqlSafety.ts`), and is that guard literal-aware?
- **Headers** — does the production server set a Content-Security-Policy,
  `X-Content-Type-Options`, `X-Frame-Options`/`frame-ancestors`,
  `Referrer-Policy`, and HSTS?

## Writing the report

Copy the previous `assessments/<date>.md`, update the date, and fill in:

- the scanner versions (digests) and the raw counts from this run;
- every finding, with a stable id (`VA-<date>-NN`), severity
  (critical/high/medium/low), confidence, the file and line, a one-line impact,
  and the fix;
- a status column that moves from `open` to `fixed (<commit>)` or
  `accepted (<reason>)` as the fixes land.

An **accepted** finding is one left unfixed on purpose — the reason goes in the
report and, if a reader would hit it, in SECURITY.md's "What this project does
not claim" section. Nothing is closed silently.

## Fixing findings

Fixes follow the project's normal change routine, one finding (or one coherent
group) per commit: reproduce it, fix it, add the test that would have caught it,
run the full gate (`npm run check`), and reference the finding id in the commit
message. The report's status column is updated in the same commit. A finding
that cannot be fixed without a breaking change is written down as accepted with
the reason, not quietly dropped.
