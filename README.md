<div align="center">
  <img src="public/banner.png" alt="AgentSwarms — self-hosted agentic AI and data platform: AI agents, multi-agent swarms, RAG, ETL pipelines, a lakehouse, BI dashboards and no-code machine learning on your own infrastructure" width="100%" />

  <p><strong>The self-hosted agentic AI and data platform.</strong><br />
  Build AI agents and multi-agent swarms, land your data in a lakehouse you own,
  and put dashboards, an AI analyst and no-code machine learning on top —
  on your infrastructure, with your model keys, under one set of rules.</p>

  <p>
    <img alt="License: Elastic License 2.0" src="https://img.shields.io/badge/license-Elastic%20License%202.0-0B64A0.svg" />
    <img alt="PRs Welcome" src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" />
    <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A522.13-339933?logo=node.js&logoColor=white" />
    <img alt="TanStack Start" src="https://img.shields.io/badge/TanStack%20Start-React%2019-FF4154?logo=react&logoColor=white" />
    <img alt="Supabase" src="https://img.shields.io/badge/backend-Supabase-3ECF8E?logo=supabase&logoColor=white" />
    <img alt="Deploy" src="https://img.shields.io/badge/deploy-Docker%20%7C%20Kubernetes-2496ED?logo=docker&logoColor=white" />
  </p>

  <p>
    <a href="#a-look-at-it">Screenshots</a> ·
    <a href="#features">Features</a> ·
    <a href="#quickstart">Quickstart</a> ·
    <a href="#documentation">Documentation</a> ·
    <a href="#self-hosted-vs-hosted">Self-hosted vs. hosted</a> ·
    <a href="./CONTRIBUTING.md">Contributing</a>
  </p>
</div>

---

# AgentSwarms: agents that can act, and a data platform worth pointing them at

Most agent platforms stop at the agent and leave the data to you. **AgentSwarms**
ships both halves, source-available and self-hosted: agent chat, a canvas for
multi-agent swarms, RAG knowledge bases and MCP on one side; ETL pipelines, a
DuckDB-and-Parquet lakehouse you own, BI dashboards, an AI analyst that shows
its SQL, and no-code machine learning on the other. One semantic layer, one
catalog with lineage, one IAM and one hash-chained audit trail govern all of it,
so an agent asked about revenue uses the definition your finance team does, a
row filter on a table binds the dashboard and the agent alike, and every answer
traces back to the snapshot it came from. It runs from one Supabase project and
one Docker command, on your model keys.

## Why teams pick it

- **One platform instead of five subscriptions** — agents, RAG, ETL, a lakehouse,
  BI and ML share one login, one permission model and one audit log.
- **Data you keep** — tables are zstd Parquet in your own bucket with a
  transactional catalog; snapshots give time travel; nothing is locked in.
- **Governance that runs before the call** — model rules, spend budgets, row
  filters and column masks are enforced server-side, not reported afterwards.
- **Answers you can check** — the analyst cites its SQL, a forecast says what a
  period is, a trained model says when its score could mislead.
- **Any model, any warehouse** — OpenRouter, OpenAI, Anthropic, Gemini, Bedrock,
  Azure, OCI, Qwen, Grok, Groq, Ollama and vLLM for models; Snowflake, BigQuery,
  Databricks, Redshift, Trino, ClickHouse, Oracle, SQL Server, Postgres and MySQL
  connect directly, alongside file uploads and SaaS sources like Stripe, Shopify
  and HubSpot.
- **Runs where you run** — Docker on a laptop or a VM, or Kubernetes with
  autoscaling; Supabase hosted or self-hosted, so nothing has to leave your network.

## A look at it

**Swarm canvas** — design a multi-agent workflow as a graph and run it end to
end. Each node is a step (agent, router, condition, loop, approval, tool call);
the inspector sets its provider, model, prompt, tools and knowledge. The same
graph runs from the canvas, from the API and on a schedule — the canvas edits a
draft, and API keys and schedules keep serving the last **published** snapshot
until you promote it.

![The swarm canvas: a nine-node "Earnings Call Analyst Desk" workflow, with the node palette on the left and the selected agent node's configuration on the right](docs/screenshots/swarm-canvas.png)

**AI Analyst** — a dedicated conversational-analysis surface: create
analysts (a reasoning model pinned to your data, nothing else to configure)
that plan each question into steps, write and run the SQL, check their own
work, and write up findings where every number cites its step. Every step
gets its own chart, can be pinned to a dashboard or edited and re-run, and
the whole trace exports as a branded PDF. Contribution analysis, trends,
outliers and projections are computed in code rather than narrated — and it
asks a clarifying question instead of guessing when one is genuinely needed.

![Part of an "AI Analyst" analysis steps and result](docs/screenshots/analyst-step2.png)

**ETL pipelines** — move data between systems on a canvas or write ETL code in Python: sources
into joins, aggregates, quality gates and targets, with the compiled Python one
toggle away and AI generate/refine on your own model. Runs execute on a
sandboxed kernel — credentials reach process memory only, never the code or the
container environment — on a schedule or a webhook, with retries, overlap guards
and incremental watermarks. Every successful load re-crawls its destination, so
new tables show up in the catalog for BI, the analyst and agents.

![The ETL visual editor: a reconciliation pipeline as a graph — orders and payments through dedupe, aggregate and a full outer join into matched and exception targets — with the selected join node's configuration open on the right](docs/screenshots/etl-visual-editor.png)

**Lakehouse** — a columnar warehouse of your own, under **Data engineering**. Browse
schemas, tables, columns and snapshots; query them with governed SQL or plain
language, on the built-in engine or on the Spark cluster; and see what a query
actually scanned. Tables are zstd Parquet in your own bucket with a Postgres
catalog, so compute stays stateless and nothing is locked in.

![The Lakehouse: the object explorer listing analytics and raw_lake schemas beside a SQL editor with Run, Explain and Save-as-view, and the query's results below](docs/screenshots/lakehouse-query.png)

**ML Models** — no-code machine learning on your lakehouse tables, under
**Data science → ML Models**. Pick a table and a goal — predict a column, forecast
a series, find groups, find anomalies, recommend items — and a sandboxed
trainer profiles the data, prepares it (filters, imputation, encoding, text as
features), tries several algorithms under a time budget with optional
hyperparameter search, and keeps the best with its metrics, leaderboard,
permutation importance and a passport (lakehouse snapshot, decision id,
artifact digest). Every model is a registry entry with versions and stages,
scores rows back into the lakehouse — by hand, on a schedule, or through a
scoped public API — is an agent tool, reports drift against its training data,
compares versions side by side, and writes its own model card. Governed like
everything else: IAM shares, trigger audit, decision ids.

![An ML model page: a clustering model trained on the sample revenue table, showing its silhouette score, the groups it found with their typical rows, the leaderboard of every k tried, and the lineage with snapshot, decision id and artifact digest](docs/screenshots/ml-model-training.png)

**Workflows** — one graph over the pipelines, model builds, retrains,
notebooks, SQL statements, prep flows, swarms, dashboards and monitors you
already have, plus HTTP calls, notifications, conditions, waits, approvals and
sub-workflows: fifteen kinds of step. A step starts when its trigger rule is
satisfied (`all_success`, `all_done` or `one_success`), independent steps run at
once, a condition takes the true or the false branch, and a step whose
dependency failed is marked skipped rather than left pending forever. Retries
reuse the same row so a step stays one line however many times it was tried.
Parameters are pinned onto the run; schedules are the coarse four or a cron
expression with a timezone; and `POST /api/workflows/run` starts one from
outside with a per-workflow bearer token. Nothing in the editor asks you to
learn a notation — a condition is assembled from pickers, headers are rows, and
a secret is chosen by name.

**BI Workspace** — multi-page dashboards over your connected tables and
warehouses, with KPIs, cross-filtering, scheduled refresh, PDF export and
publish-and-share links. Alongside them, **paginated reports**: a fixed page,
a running header and footer, and tables that continue onto the next page with
their header redrawn — generated from a table by AI, exported as vector-text
PDF.

![A published "Formula 1 Analytics" dashboard showing KPI cards and bar and doughnut charts across multiple pages](docs/screenshots/bi-dashboard.png)

**Agent Chat, with Visual BI** — ask a question in plain language and get a
chart computed from your own data beside the answer. The SQL that produced it is
shown as the source, so the number is checkable rather than asserted.

![Agent Chat answering "give me profit region wise" with a bar chart and the generated SQL listed as the source](docs/screenshots/agent-chat-visual-bi.png)

**Agent Chat, generating documents** — turn the conversation and your data into
a real, editable PowerPoint, Word document or Excel workbook. The Excel can pull
every row with live formulas rather than a pasted snapshot.

![Agent Chat showing a generated Word document and PowerPoint deck, each with a preview thumbnail and a download button](docs/screenshots/agent-chat-document-generation.png)

**Developer workspace** — Python notebooks on sandboxed server kernels with real
`langchain`, `langgraph` and `llama_index` installed. Model and knowledge-base
calls are brokered by the platform, so no provider key ever exists inside the
sandbox. Notebooks can call your deployed agents, and can themselves be
published as callable APIs.

![The Developer workspace showing the read-only "LangChain fundamentals" sample notebook with runnable Python cells](docs/screenshots/developer-workspace-notebook.png)

## Features

|                                      |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🤖 **Agent Chat**                    | Build an agent, wire up tools, chat with full request and response traces. **Visual BI** draws a chart from your data beside the answer; a prompt turns into an editable **PowerPoint, Word or Excel**, the Excel with live formulas over every row. [Agent Chat & documents](./docs/AGENT_CHAT.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 🐝 **Swarm canvas**                  | Multi-agent workflows as a graph, run from the canvas, the API or a schedule. Deployed runs checkpoint as they go and survive a restart; a human-approval step parks the run until someone decides.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 📚 **Knowledge Base / RAG**          | Uploads, crawled sites, repos, and **Google Drive, Notion, SharePoint, Dropbox and Confluence** synced on a schedule with two-level dedup. Hybrid search, parent-child and Q&A indexing on pgvector or Qdrant per collection, citations, and per-source access scopes down to the provider's own sharing. [Knowledge bases](./docs/KNOWLEDGE_BASES.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 🏢 **Data Sources**                  | **40 connectors**: 22 databases and warehouses (PostgreSQL, MySQL, SQL Server, Oracle, Snowflake, Databricks, BigQuery, Redshift, Synapse, Trino, Athena, ClickHouse, CockroachDB, TimescaleDB and more) queried in place, read-only, with encrypted credentials; 18 apps (Google Sheets, Stripe, Shopify, HubSpot, Salesforce, Jira, Zendesk, ServiceNow, Intercom, GitHub, Linear, Asana, Freshdesk, Klaviyo, Notion, Airtable, Google Analytics 4, and any REST API you describe) synced into datasets, following changes rather than re-reading where the API allows; and the built-in lakehouse. [Connectors](./docs/DATA_SOURCES.md)                                                                                                                                                                                                                                                                                                                       |
| 🗂️ **Data Catalog**                  | Crawls warehouses, S3-compatible buckets and Iceberg REST catalogs: schema inference, column profiles, likely-PII flags, row estimates, usage, a business glossary, AI-written documentation, certification and deprecation, scheduled re-crawls with drift alerts. Lineage at table **and column** level, recorded by every pipeline run and SQL model build from what actually ran, so a revenue figure traces to the file columns it came from. Tags on tables and columns drive security rules. [Lakehouse](./docs/LAKEHOUSE.md#policies-by-tag)                                                                                                                                                                                                                                                                                                                                                                                                             |
| 📊 **Business Intelligence**         | Drag-and-drop multi-page dashboards with 38 visual types, cross-filter and drill-through, incremental refresh, SQL aggregation pushdown, data alerts, row and column security on shares, workspaces and folders, dev-to-prod promotion and Git export. Plus the **AI Analyst**: plan, query, self-check, write up, every number cited. [Business intelligence](./docs/BUSINESS_INTELLIGENCE.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 🧭 **Semantic Layer**                | Metrics and dimensions defined once and used by dashboards and agents alike, with joins declared across a star schema so the AI picks a metric name instead of writing SQL. [Semantic layer](./docs/SEMANTIC_LAYER.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 🕸️ **Enterprise Ontology**           | The business as object types, links, certified metrics, rules and governed actions on lakehouse tables: explore and search around objects, metrics that cannot double count, rules checked against the data, actions with approval and an edit log, grounded Q&A with a trust envelope and verified questions, sharing with property masks and row filters, Apache Ossie and OWL export. [Enterprise Ontology](./docs/ENTERPRISE_ONTOLOGY.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 🔁 **ETL Pipelines**                 | A visual canvas with the compiled Python one toggle away, a full code mode, and AI generate/refine on your own model. Data Catalog assets, object storage (whole prefixes, or **auto-ingest** of only the files not loaded before), databases, HTTP APIs, webhooks, streams, **change-data-capture** and the lakehouse in; storage, databases, Snowflake, BigQuery, Databricks and the lakehouse out — every source and target picked from what the platform knows, never typed. Cron with real timezones, retries, overlap guards, watermarks, quality gates; a **continuous** schedule keeps one run alive to drain a stream as it arrives; a success can build the SQL models and run the ML schedules downstream of it. An optional **Spark engine** per pipeline, driven over Spark Connect from the same sandbox — a standing cluster, or one cluster per run on Kubernetes — for data that does not fit one box. [ETL pipelines](./docs/ETL_PIPELINES.md) |
| 🗺️ **Workflows**                     | One graph over the work you already have: **fifteen kinds of step** — ETL pipelines, SQL model builds, single SQL statements, data-prep flows, ML schedules, notebooks, published swarms, dashboard refreshes and data monitors, plus HTTP calls, notifications, conditions, waits, human approvals and sub-workflows. Airflow's trigger rules (`all_success`, `all_done`, `one_success`), true/false branching, run parameters pinned onto the run, per-step retries with backoff, three layers of timeout, cron with a timezone, and a per-workflow bearer token for `POST /api/workflows/run`. Nothing in the editor asks you to learn a notation: a condition is assembled from pickers, headers are rows, and a secret is chosen by name.                                                                                                                                                                                                                   |
| 🏛️ **Lakehouse**                     | A columnar warehouse built in: DuckDB over zstd Parquet in your bucket with a Postgres transactional catalog. Snapshot time travel, partition pruning, clustering with a layout advisor, a snapshot-keyed result cache, materialized views, spill to disk, compaction, mounted data lakes, and row filters and column masks — set per table, or once per tag for every table and column carrying it — rewritten into the query's parse tree. A SELECT too big for one box runs on the **Spark cluster** from the same editor; a table can be shared outside the platform over **Delta Sharing**. [Lakehouse](./docs/LAKEHOUSE.md)                                                                                                                                                                                                                                                                                                                                |
| 🧱 **SQL Models**                    | A transformation layer over the lakehouse: models that name each other with `ref()`, built in dependency order on a schedule, with tests that mark a model failed and **skip everything downstream** rather than rebuilding it from data you already know is wrong. dbt's vocabulary, none of its templating. [SQL models](./docs/SQL_MODELS.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 🧪 **ML Models**                     | No-code classification, regression, forecasting, clustering, anomaly detection and recommendations on lakehouse tables: a sandboxed trainer, a registry with versions and stages, batch predictions back into the lakehouse, drift alerts, scheduled retraining, model cards, an agent tool and a scoped public API. Experiments track what a notebook tried, and a run there saves its model and registers it as a version without ever holding the bucket's credentials. [Machine learning](./docs/ML.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 🩺 **Data monitors**                 | Standing checks on lakehouse and warehouse tables — freshness, volume against a learned baseline, schema drift, null rate, uniqueness, custom SQL — on the scheduler's clock, with incidents, notifications, audit and an agent tool. [Data monitors](./docs/DATA_MONITORS.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 🧊 **Iceberg interop**               | Register Iceberg REST catalogs (Lakekeeper, Polaris, Nessie, Glue, Unity, Snowflake Open Catalog) with secrets by name, mount a namespace as a governed read-only schema without copying, publish lakehouse tables as Iceberg tables, import Iceberg tables in — every action audited. [Lakehouse](./docs/LAKEHOUSE.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 🤝 **Delta Sharing**                 | Hand lakehouse tables to people outside the platform over the open Delta Sharing protocol — the Python client, Spark or any other Delta Sharing client. A share bundles tables under a name, a recipient token is minted per party (shown once as the profile their client loads, revocable, expiring), and every read serves a governed snapshot — the table's policy plus the share's own filter and masks, deletes applied — through presigned URLs; never the lake's own files. [Lakehouse](./docs/LAKEHOUSE.md#sharing-tables-outside-the-platform-delta-sharing)                                                                                                                                                                                                                                                                                                                                                                                           |
| 🌊 **Streaming sources**             | Kafka / Redpanda topics, Kinesis streams and Pub/Sub subscriptions as ETL sources, read in micro-batches on the schedule or continuously by one long-running run, with engine-managed offsets (at-least-once, never lost; exactly-once when every target is a lakehouse table, since a tick's rows and positions then commit in one transaction), secrets by name and the egress allow-list enforced before a run starts. [ETL pipelines](./docs/ETL_PIPELINES.md#continuous-pipelines)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 📄 **Document intelligence**         | Scanned PDFs and images uploaded to a knowledge base are read page by page with a vision model — one governed call per page (IAM model rules, budget, trace, audit with cost), the model and the page limit set by the instance. [Knowledge bases](./docs/KNOWLEDGE_BASES.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 🧠 **AI in SQL**                     | `ai_classify`, `ai_extract`, `ai_sentiment`, `ai_summarize`, `ai_translate`, `ai_filter` and `ai_complete` as scalar functions in lakehouse SQL — every call through the model channel (IAM model rules, budget, trace, cost), answers cached per user and model, a per-statement call cap. [AI in SQL](./docs/AI_SQL.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 📗 **Sheets**                        | Spreadsheets with Excel formulas over lakehouse-scale data: grid sheets computed in the browser, table sheets computed by the lakehouse (sort, filter, calculated columns compiled to SQL, pivots), formulas over tables in grid cells, imports from connections and CSV, and saving back to the lakehouse and the data catalog with lineage. [Sheets](./docs/SHEETS.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 🔍 **Observability**                 | Every tool call, token and cost in an execution trace; an audit trail of who did what with configurable retention; spend analytics by user and group.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 🌐 **Web search & browsing**         | `web_search` and `web_browse` work with no key through a built-in fetcher and DuckDuckGo; add Firecrawl, Brave, SerpAPI, Tavily or ScrapingBee for ranked results and JavaScript pages. Every fetch is SSRF-guarded. [Setup](./docs/INSTALL.md#web-search--browsing-optional)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 🔌 **AI gateway, BYOK, MCP and A2A** | An **OpenAI-compatible endpoint** (`/api/v1/chat/completions`) in front of your agents and connected models, with per-key scopes, budgets, rate limits and a fallback chain; a **metrics API** (`/api/v1/metrics`) answering governed semantic-layer queries over HTTP; encrypted per-user provider keys; MCP servers in and out; swarm export to LangGraph, CrewAI, the OpenAI SDK and Strands; an A2A endpoint. [AI gateway](./docs/AI_GATEWAY.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 🛠️ **MCP Builder**                   | Write an MCP server in Python with FastMCP, deploy it to the sandboxed runtime as a Streamable-HTTP endpoint, expose it with hashed keys and per-tool limits; a redeploy that changes a tool blocks calls until re-approved.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 🌍 **Web embedding + React SDK**     | Put agents, swarms, dashboards and the analyst on any site with an iframe snippet or `@agentswarms/react` hooks; domain allow-lists, budgets and rate limits are enforced server-side. [React SDK](./sdk/react/README.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 🛂 **IAM**                           | Superadmins, groups, invitations, per-user and per-group model allow-lists, read-only sharing, row filters and hidden columns on shared dashboards, per-table and per-tag security policies on the lakehouse, invite-only mode, SAML SSO, and SCIM 2.0 provisioning so the IdP creates, deactivates and groups users. [Access control](./docs/IAM.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 📓 **Developer workspace**           | Python notebooks on sandboxed server kernels with real LangChain, LangGraph and LlamaIndex, runnable samples, a helper that calls your models, knowledge bases and agents with no key inside the sandbox, and notebooks published as APIs. [Runtime guide](./docs/DEVELOPER_WORKSPACE_RUNTIME.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 🔑 **Secrets Manager**               | Store a credential once, encrypted and write-only, and reference it anywhere as `{{secret:NAME}}`; share with users and groups through IAM.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 🛡️ **Guardrails & evals**            | Prompt-injection tests, PII redaction and LLM-as-judge scoring against your own agents.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## Where it stands

A checkable scorecard: every line links to the document that backs it. The
connector counts are pinned by tests so they cannot drift; the rest are
counted by hand and re-checked when the feature changes.

**Strong, and verified here**

- **Everything runs on your infrastructure** — app, notebooks, sandboxes,
  lakehouse catalog and Parquet in Docker or Kubernetes; the only outbound
  calls are the ones you configure ([DEPLOYMENT.md](./docs/DEPLOYMENT.md)).
- **Coverage** — 40 connectors ([DATA_SOURCES.md](./docs/DATA_SOURCES.md)),
  six knowledge-base sources ([KNOWLEDGE_BASES.md](./docs/KNOWLEDGE_BASES.md)),
  local embeddings via Ollama or vLLM.
- **Decision provenance** — every answer carries a decision id and lakehouse
  snapshot, exports as a signed Answer Passport, and replays as of the moment
  it was given ([PROVENANCE.md](./docs/PROVENANCE.md)).
- **Governance that holds in the database** — row filters and column masks as
  security-definer functions, lakehouse policies rewritten into the parse tree
  per table or per tag, deny-by-default model access, SAML SSO with SCIM 2.0
  provisioning from Okta or Entra (a superadmin can never be deactivated by
  the IdP), stored credentials envelope-encrypted under a key that can live
  in Vault Transit, AWS KMS, Azure Key Vault, Google Cloud KMS or OCI Vault,
  each user's under their own key and each customer's under a customer key
  it can hold in its own KMS and revoke, and a hash-chained audit log that
  survives user deletion
  ([IAM.md](./docs/IAM.md), [LAKEHOUSE.md](./docs/LAKEHOUSE.md#policies-by-tag),
  [KEY_MANAGEMENT.md](./docs/KEY_MANAGEMENT.md)).
- **One graph from ingest to model** — a pipeline's success builds the SQL
  models and runs the ML schedules that depend on it, and lineage is recorded
  per column from what each run actually did
  ([ETL_PIPELINES.md](./docs/ETL_PIPELINES.md)).
- **Machine learning without leaving the platform** — six task types trained
  in sandboxes on lakehouse tables, a registry with stages, predictions written
  back, drift alerts, and a trainer that says when a score could mislead
  ([ML.md](./docs/ML.md)).
- **Operations** — `npm run backup` captures the four stateful things, copies
  only the Parquet a standing mirror lacks, refuses a catalog dump whose files
  are missing from the bucket, and `npm run restore -- <dir> --drill` proves
  the backup restores; the recovery point and time are stated per deployment
  shape ([backups and restore](./docs/DEPLOYMENT.md#backups-and-restore)).
- **Two vector stores, chosen per collection** — pgvector in the application
  database by default, or Qdrant for a collection that has outgrown it, picked
  in **RAG settings → Retrieval → Vector index**; `VECTOR_STORE` is the
  default for collections that have not chosen. Saving a change moves that
  collection's existing vectors into the new index and clears the old one, and
  re-embeds nothing, because the embeddings are a column on the chunk rows.
  Weaviate and Pinecone are not supported.

**Not there yet — stated so nobody has to discover it**

- **No multi-region failover** — every deployment shape lives in one region;
  recovery from the loss of a region is a restore from backup, not a failover
  ([DEPLOYMENT.md](./docs/DEPLOYMENT.md#high-availability-what-survives-the-loss-of-one-instance)).
  **Data residency** is a different question and is supported today: run one
  deployment per region, each with its own database and bucket
  ([DEPLOYMENT.md](./docs/DEPLOYMENT.md#data-residency-one-deployment-per-region)).
- **High availability of the lakehouse catalog is yours to provide** — the
  compose file runs one Postgres container; point `LAKEHOUSE_CATALOG_URL` at a
  managed or replicated Postgres for anything you cannot lose between backups
  (the cloud runbooks provision one; [what survives the loss of one
  instance](./docs/DEPLOYMENT.md#high-availability-what-survives-the-loss-of-one-instance)).
- **Credentialed connectors are verified to validation, not in CI against live
  tenants** — Confluence, Azure Blob, Jira and Zendesk check the credential when
  connected; their signing, pagination and parsing are unit-tested on fixtures.

## Self-hosted vs. hosted

Same UI, two missions. The "AgentSwarms" name and the hosted service remain
with the project author.

|              | **This repository** (source-available, Elastic License 2.0)                                                           | **[agentswarms.fyi](https://agentswarms.fyi)** (hosted)                                                                       |
| ------------ | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Focus**    | Deploy the full agentic AI and data platform on your own infrastructure: agents, swarms, RAG, ETL, lakehouse, BI, ML. | Learning first: a guided curriculum, build-along labs, interactive notebooks, presentations and certification, fully managed. |
| **Runs on**  | Your Supabase project, your provider keys, your Docker host or cluster.                                               | Managed infrastructure with an AI gateway and free-tier models; nothing to configure.                                         |
| **Best for** | Teams and tinkerers who want to **run** a platform they own, with no caps beyond their own budgets.                   | Learners who want to **study and practice** agentic AI without setting anything up.                                           |

## Quickstart

**One-command setup** — after you've created a Supabase project and put its keys
in `.env` (see below), a script handles the rest (secrets, deps, migrations, and
bringing up the stack):

```bash
cp .env.example .env      # fill in your Supabase keys, then:
bash scripts/setup.sh           # EVERY service  →  http://localhost:8080
# bash scripts/setup.sh --dev         # same services, local dev server for the app
# Windows PowerShell:  powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

**No Supabase account at all?** One command deploys the entire solution —
**self-hosted Supabase (Docker) + the app** — with nothing to sign up for and
nothing to copy by hand. The script downloads and starts the official Supabase
Docker stack, generates every secret and key (Postgres password, JWT secret,
the API keys signed from it), applies the schema, creates your admin user, and
writes all of it into `.env` automatically before bringing up the app:

```bash
bash scripts/setup-selfhosted.sh      # Supabase + EVERYTHING  →  http://localhost:8080
# ADMIN_EMAIL=you@corp.com bash scripts/setup-selfhosted.sh --yes   # non-interactive
# Windows: run it in WSL or Git Bash, with Docker Desktop running
```

Budget ~2 GB of image pulls and +2 vCPU / +4 GB RAM for the Supabase stack.
Details, production hardening and the manual equivalent:
**[INSTALL.md § self-hosted](./docs/INSTALL.md#option-b--self-hosted-supabase-docker-no-account-needed)**
and **[DEPLOYMENT.md § Self-hosted Supabase](./docs/DEPLOYMENT.md#self-hosted-supabase-complete-data-residency)**.

**On Kubernetes, fully self-hosted** — the same thing on a cluster, with
Supabase itself running as pods. One command brings up everything: Postgres,
authentication, the REST and Realtime APIs, file storage, the app, the Office
renderer, the JS sandbox and the lakehouse catalog. Nothing is optional and
nothing leaves the cluster:

```bash
ADMIN_EMAIL=you@corp.com ADMIN_PASSWORD='...' bash scripts/setup-k8s.sh
kubectl -n agentswarms port-forward svc/agentswarms 8080:80   # then http://localhost:8080
```

It generates every secret (including the API keys **signed** from the JWT
secret), applies the schema, creates your admin user, and waits for each piece
in the order that actually works. See
**[DEPLOYMENT.md § Kubernetes](./docs/DEPLOYMENT.md#d-kubernetes)**.

Or do it by hand — there is no separate backend to install, since **Supabase
_is_ the backend** (Postgres + Auth + Storage), run as a free-tier hosted
project rather than installing anything yourself:

```bash
git clone https://github.com/AgentSwarms-fyi/agentswarms.git
cd agentswarms
npm install
cp .env.example .env   # fill in your Supabase + provider keys
# apply the database schema once: npx supabase login && npx supabase link && npx supabase db push --remote
npm run dev            # → http://localhost:8080
```

Self-host with Docker (any Node-capable host — VPS, Fly, Railway, Render, K8s):

```bash
cp .env.example .env   # fill in Supabase + keys, apply migrations once
docker compose up --build
# → http://localhost:8080   (every service; there are no profiles)
```

One command brings up every service: the
**document renderer** (native PowerPoint/Word/Excel), the **JS sandbox** (custom
code in deployed swarm runs), the **Developer-workspace runtime** (real Python
kernels), a **catalog Postgres** for the lakehouse, a **Spark Connect cluster**
for the ETL engine, the **Qdrant vector store** for knowledge bases that
have outgrown pgvector, the **online feature store** that answers a model's
feature lookups in milliseconds, and the **object store** the lakehouse writes
its Parquet files to. Nothing is opt-in and nothing is left unwired: `.env`
points at every one of them, so the features that need them work the minute
the install ends. It costs about 5 GB of images and roughly 8 GB of RAM
(docs/SYSTEM_REQUIREMENTS.md). Once up, **Observability →
Monitoring** shows every service's health in one place.

First time? Follow **[the full installation guide](./docs/INSTALL.md)** — it
covers every step on macOS, Linux, and Windows, including the Supabase
dashboard clicks and a troubleshooting section for the errors people
actually hit. Wondering what hardware you need? No GPU, ever — ML training
included, on CPU. A 2 vCPU / 4 GB VM runs the app alone against Supabase
Cloud; the default install above, which includes the notebook and MCP
sandboxes, wants 4 vCPU / 8 GB, and 16 GB if you train models on it. Every
row is in **[System requirements & sizing](./docs/SYSTEM_REQUIREMENTS.md)**.

**"Does it handle billions of rows?"** Aggregate queries compile to SQL that
runs **inside your warehouse** — or inside the lakehouse, where columnar scans
and partition pruning keep large tables workable on one node, and a query that
outgrows RAM spills to disk instead of failing. Either way only the grouped
result travels. Anything that materialises locally is capped — local datasets at
500k rows, dashboard snapshots at 500 rows, warehouse result sets at 1,000
(5,000 hard ceiling). Every number, and the environment variable that changes
it, is in **[Scale and limits](./docs/SCALE_AND_LIMITS.md)**. The honest
ceilings of single-node compute are spelled out in
**[the lakehouse guide](./docs/LAKEHOUSE.md)**.

## Documentation

One focused guide per topic in [`docs/`](./docs):

- **Get running** — [Installation](./docs/INSTALL.md) ·
  [System requirements & sizing](./docs/SYSTEM_REQUIREMENTS.md) ·
  [Production deployment](./docs/DEPLOYMENT.md) (VMs, Kubernetes, TLS,
  [backups & restore](./docs/DEPLOYMENT.md#backups-and-restore)) ·
  [Scale and limits](./docs/SCALE_AND_LIMITS.md) ·
  [Schema health check](./docs/SCHEMA_HEALTH_CHECK.md) ·
  [Testing](./docs/TESTING.md) ·
  [Adversarial log](./docs/ADVERSARIAL_LOG.md), the running record of passes
  that check what the screen says against what the data says ·
  [Adversarial queue](./docs/ADVERSARIAL_QUEUE.md), what that hunt looks at
  next and how far it has got ·
  [UI test results](./docs/UI_TEST_RESULTS.md), the per-round record of what
  was driven in the browser and what the rows said
- **Data** — [Data sources & connectors](./docs/DATA_SOURCES.md) ·
  [ETL pipelines](./docs/ETL_PIPELINES.md) · [Workflows](./docs/WORKFLOWS.md) ·
  [Lakehouse](./docs/LAKEHOUSE.md) ·
  [SQL models](./docs/SQL_MODELS.md) ·
  [Semantic layer](./docs/SEMANTIC_LAYER.md) · [Enterprise Ontology](./docs/ENTERPRISE_ONTOLOGY.md)
  ([guide](./docs/ONTOLOGY_GUIDE.md)) ·
  [Business intelligence](./docs/BUSINESS_INTELLIGENCE.md) ·
  [Machine learning](./docs/ML.md) · [Data monitors](./docs/DATA_MONITORS.md) · [AI in SQL](./docs/AI_SQL.md) · [Sheets](./docs/SHEETS.md) ·
  [End to end: data and AI](./docs/END_TO_END_DATA_AND_AI.md), a worked
  scenario with seven planted defects and the pipeline, metric, dashboard and
  policy that catch them
- **Agents** — [Agent Chat & document generation](./docs/AGENT_CHAT.md) ·
  [Knowledge bases](./docs/KNOWLEDGE_BASES.md) ·
  [Developer workspace runtime](./docs/DEVELOPER_WORKSPACE_RUNTIME.md) ·
  [Extending agents with skills and tools](./docs/EXTENDING.md) ·
  [AI gateway](./docs/AI_GATEWAY.md) ·
  [React SDK](./sdk/react/README.md)
- **Governance and operations** — [Access control (IAM) & SSO](./docs/IAM.md) ·
  [Decision provenance](./docs/PROVENANCE.md) ·
  [Key management](./docs/KEY_MANAGEMENT.md) ([start here](./docs/KEY_MANAGEMENT.md#start-here) if keys are new to you; nothing needs setting up) ·
  [Private connectivity for GenAI (design)](./docs/PRIVATE_GENAI_CONNECTIVITY.md) ·
  [Model pricing](./docs/MODEL_PRICING.md) ·
  [Architecture](./docs/ARCHITECTURE.md) ·
  [The engineering behind AgentSwarms](./docs/engineering/README.md), seven
  chapters on how it is built

## Contributing, security and license

Contributions are welcome: see [CONTRIBUTING.md](./CONTRIBUTING.md) and the
[Code of Conduct](./CODE_OF_CONDUCT.md). Found a vulnerability? Report it
privately as described in [SECURITY.md](./SECURITY.md) rather than opening a
public issue.

AgentSwarms is **source-available** under the
[Elastic License 2.0](./LICENSE.md): use it, self-host it, modify it and
redistribute it freely, but do not offer it to third parties as a hosted or
managed service, and keep the notices. A commercial license for uses ELv2 does
not permit, including running it as a SaaS, is available from the author. The
"AgentSwarms" name, logo and hosted service are trademarks of the project
author; ELv2 covers the code, not the brand. Every direct dependency of the application is permissively licensed (MIT / Apache-2.0 / ISC / BSD); the optional service containers run a few LGPL, MPL and GPL programs as separate processes. The full audit, with credits for every open-source dependency and project AgentSwarms builds on, is in [ACKNOWLEDGEMENTS.md](./ACKNOWLEDGEMENTS.md).

---

<div align="center">
  <sub>Built with TanStack Start and Supabase — an agentic AI &amp; data platform you own.</sub>
</div>
