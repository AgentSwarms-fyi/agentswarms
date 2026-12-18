# Dependencies: what the app image ships, and the open alerts — 2026-12-18

**Scope:** the npm dependencies of the app (`package.json`,
`package-lock.json`) and the 21 Dependabot alerts open on 2026-12-18. The
container images, the Python services and the GitHub Actions are not part of
this pass. **Rule held:** no change to what the app does; every new version
was published at least two weeks before (on or before 2026-12-04).

## What the image shipped, and why

The app lists 118 packages it needs at run time and 21 it needs only to build
and test. The image's build stage installs both, builds, then drops the
development ones (`npm prune --omit=dev`). Those 118 brought 1,123 packages
into the image.

Ten of them were build tools filed as run-time packages, so the prune kept
them: `@tailwindcss/vite`, `tailwindcss`, `@tanstack/router-plugin`, `nitro`,
`react-email` (the email preview tool; the app's templates use
`@react-email/components`), `vite-tsconfig-paths`, and four type-definition
packages (`@types/d3-force`, `@types/js-yaml`, `@types/papaparse`,
`@types/pg`). Nothing the server runs imports any of them. 177 packages came
into the image only through them.

**Change:** the ten moved to `devDependencies`. The lockfile changed only in
which packages are marked development-only: none added or removed, no version
changed. The image now installs 946 packages, not 1,123.

**How it was shown to change nothing:**

- The server bundle, built before and after the move, loads the same 108
  packages by name.
- A production-only install of the new lockfile, in a scratch folder, passed
  `scripts/check-runtime-imports.mjs`: every package the built server imports
  is still there. The image's build stage runs the same check after its prune,
  so an image that lost one would fail to build.
- Before it ships: the full gate (types, lint, the documentation checks, the
  test suite twice, the build) on a clean install of the new lockfile, then the
  image built and run on a local install, with the app's pages driven by hand
  (recorded in `docs/UI_TEST_RESULTS.md`).

Why there are still hundreds: the server draws each page before sending it, so
the UI's libraries (React, the menus and dialogs, the code editor, charts) are
needed at run time; and the app carries a driver for each kind of database it
connects to (the SQL Server driver alone brings 74), the AI model libraries,
and the Word, Excel and PowerPoint writers.

**Still to do:** copy into the image only the files the server loads (a traced
bundle), not the whole `node_modules`. That is a larger change, to be measured
and tested on its own.

## The 21 open alerts

| Package     | Installed    | In the image                    | Alerts                                                               | Outcome                                                                                                                                                                                                                                                                                               |
| ----------- | ------------ | ------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| tedious     | 20.3.5       | yes                             | high: an infinite loop on a packet size the server sends             | **20.4.1**, the fix. Later 20.4 releases drop the date library tedious reads datetime values with, so 20.4.1 until that is tested against a real SQL Server                                                                                                                                           |
| dompurify   | 3.4.17       | yes (mermaid)                   | high and medium: template-expression bypasses                        | **3.5.1**, within mermaid's range                                                                                                                                                                                                                                                                     |
| semver      | 6.3.1, 7.8.5 | yes                             | medium: a slow regular expression on a range                         | **6.3.2, 7.8.6**, within their parents' ranges                                                                                                                                                                                                                                                        |
| engine.io   | 6.6.11       | no, after the move              | high: denial of service                                              | **6.6.13**; only `react-email`'s preview server uses it                                                                                                                                                                                                                                               |
| glob        | 14.0.3       | no, after the move              | medium                                                               | **14.0.7**; only `react-email`                                                                                                                                                                                                                                                                        |
| minimatch   | 11.0.3       | no                              | high and medium                                                      | **11.0.10**; ESLint's parser and `react-email`                                                                                                                                                                                                                                                        |
| vite        | 7.3.7        | no                              | critical: a dev server reachable on the network ran code it was sent | **7.3.8**. Development only (`npm run dev`), but on a developer's machine                                                                                                                                                                                                                             |
| cross-spawn | 7.0.6        | no                              | critical and high, on Windows                                        | **7.1.2**; development tools                                                                                                                                                                                                                                                                          |
| ws          | 8.21.3       | no                              | high: memory exhaustion                                              | One copy is **8.23.1**. A second, 8.21.3, is an optional peer of the AI libraries, marked development-only in the lockfile and not installed in the image; no update in range reaches it                                                                                                              |
| css-what    | 6.2.2        | yes (cheerio)                   | three medium: selector parsing and re-serializing                    | **Kept.** The fix is a new major line that cheerio's selector engine does not accept. Both flaws need an attacker's selector; the app gives cheerio only fixed selectors (`src/utils/kb/confluence.server.ts`, `src/utils/nativeScrape.server.ts`)                                                    |
| glob        | 7.2.3        | yes (exceljs, through archiver) | medium: an absolute `ignore` pattern bypassed                        | **Kept.** The fix is two major lines up, which archiver's helpers do not accept. glob there serves archiver's file-matching calls (`glob()`, `directory()`); exceljs only appends workbook parts from memory (`lib/stream/xlsx/workbook-writer.js`), so no pattern, `ignore` or otherwise, reaches it |

`tests/unit/dependencyFloors.test.ts` now holds the fixed versions: tedious,
dompurify and vite at or above their fixes, and no copy of semver or
cross-spawn inside an affected range.
