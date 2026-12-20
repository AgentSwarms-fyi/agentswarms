<div align="center">
  <img src="docs/readme/banner.jpeg" alt="AgentSwarms — self-hosted agentic AI and data platform: AI agents, multi-agent swarms, RAG, ETL pipelines, a lakehouse, BI dashboards and no-code machine learning on your own infrastructure" width="480" />

  <h3>Your data, reports and AI agents — on infrastructure you control.</h3>

  <p>One self-hosted platform for connections, pipelines, a lakehouse, dashboards,<br />
  an AI analyst, machine learning and AI agents that act with a person's approval.<br />
  Your servers, your sign-in, your model keys.</p>

  <p>
    <a href="https://github.com/AgentSwarms-fyi/agentswarms/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/AgentSwarms-fyi/agentswarms?label=release&color=0b8a9c" /></a>
    <img alt="License: Elastic License 2.0" src="https://img.shields.io/badge/license-Elastic%20License%202.0-0B64A0.svg" />
    <a href="https://github.com/orgs/AgentSwarms-fyi/packages"><img alt="Container images on GHCR" src="https://img.shields.io/badge/images-ghcr.io-2496ED?logo=docker&logoColor=white" /></a>
    <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A522.13-339933?logo=node.js&logoColor=white" />
    <img alt="Deploy" src="https://img.shields.io/badge/deploy-Docker%20%7C%20Kubernetes%20%7C%20AWS-326CE5?logo=kubernetes&logoColor=white" />
    <a href="https://discord.gg/ZYEYe9NqsS"><img alt="Discord" src="https://img.shields.io/badge/Discord-join%20the%20community-5865F2?logo=discord&logoColor=white" /></a>
  </p>

  <p>
    <a href="#see-it">See it</a> ·
    <a href="#for-businesses">For businesses</a> ·
    <a href="#for-technologists">For technologists</a> ·
    <a href="#quickstart">Quickstart</a> ·
    <a href="#documentation">Documentation</a> ·
    <a href="./CONTRIBUTING.md">Contributing</a>
  </p>
</div>

<p align="center">
  <img src="docs/screenshots/hero.jpg" alt="AgentSwarms at a glance: a budget-against-actual dashboard, the AI analyst answering with its SQL, chart and a passed check, and a support workflow with a human-approval step" width="100%" />
</p>

---

## Why AgentSwarms

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/readme/layers.svg" width="28" height="28" alt="" /><br />
      <b>One platform, not six tools</b><br />
      Connections, pipelines, a lakehouse, dashboards, machine learning and agents share one sign-in, one permission model and one audit trail.
    </td>
    <td width="33%" valign="top">
      <img src="docs/readme/lock.svg" width="28" height="28" alt="" /><br />
      <b>Your data stays yours</b><br />
      Everything lives in your own Postgres and your own bucket, in open formats. Nothing calls home; only the model calls you configure leave.
    </td>
    <td width="33%" valign="top">
      <img src="docs/readme/check.svg" width="28" height="28" alt="" /><br />
      <b>Answers you can check</b><br />
      The AI analyst shows the SQL it ran and checks its own work. Metrics are defined once, so every dashboard and agent agrees.
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/readme/approve.svg" width="28" height="28" alt="" /><br />
      <b>AI that acts, with a person deciding</b><br />
      Agents classify, draft and enrich; an approval step holds any action until someone releases it.
    </td>
    <td width="33%" valign="top">
      <img src="docs/readme/shield.svg" width="28" height="28" alt="" /><br />
      <b>Governed from the first day</b><br />
      SAML single sign-on, SCIM, groups, row filters and column masks in the database, encrypted secrets and a hash-chained audit log.
    </td>
    <td width="33%" valign="top">
      <img src="docs/readme/wallet.svg" width="28" height="28" alt="" /><br />
      <b>Costs you can predict</b><br />
      Free for the administrator who installs it, seats for the team, your own model keys, and spending limits per person and group.
    </td>
  </tr>
</table>

## See it

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/bi-dashboard.png" alt="A budget-against-actual dashboard: budget, actual, net variance and utilisation, then budget against actual by department and a variance walk" /><br />
      <b>Dashboards and reports</b> — multi-page dashboards with 38 visual types, paginated reports, schedules that email a PDF, data alerts, links and embeds.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/analyst.png" alt="The AI analyst answering a revenue question with the SQL it ran, a bar chart, the table behind it, a passed check and its findings" /><br />
      <b>AI analyst</b> — plans a question into steps, writes and runs the SQL, checks its own work, and cites a step for every number.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/swarm-canvas.png" alt="The Customer Support Triage workflow: a customer message through classifier, responder and QA reviewer agents to a human-approval step before anything is sent" /><br />
      <b>Agent workflows</b> — agents, routers, loops, tools and approval steps on a canvas; run from the canvas, the API or a schedule.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/etl-visual-editor.png" alt="A reconciliation pipeline on the ETL canvas: orders and payments deduplicated and aggregated, joined, classified, and split into matched rows and an exception report" /><br />
      <b>ETL pipelines</b> — a visual canvas with the Python one toggle away; schedules, retries, quality checks and change-data-capture.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/agent-chat-document-generation.png" alt="Agent Chat answering a request for a report on the sales data with an editable Word document, a preview and a download button" /><br />
      <b>Agent Chat</b> — ask in plain language and get an answer from your own tables, or an editable PowerPoint, Word or Excel file in your brand.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/lakehouse-query.png" alt="The Lakehouse SQL editor with a revenue, units and gross-margin query by region and plan, and its results" /><br />
      <b>Lakehouse</b> — Parquet tables in your own bucket with snapshots and time travel, queried with governed SQL or plain language.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/ml-model-training.png" alt="An ML model page: a revenue forecast with its error measures, the history and the projected periods with a widening band" /><br />
      <b>ML Models</b> — no-code machine learning on your lakehouse tables: predict, forecast, cluster and flag anomalies, watched for drift.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/monitoring.png" alt="Monitoring, Traces: every AI call with its source, model, latency, tokens, status and cost" /><br />
      <b>Operations</b> — every AI call traced with its model, tokens and cost, every service's health on one page, and backups you can prove restore.
    </td>
  </tr>
</table>

## For businesses

### What teams use it for

| Team                      | What they get                                                                                               | Starts from                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Finance**               | Month-end packs emailed as a PDF; why a figure moved, with the query behind it; paginated statements        | Dashboards, paginated reports, the AI analyst               |
| **Sales & revenue**       | Pipeline and revenue from your CRM and billing; forecasts and churn risk without code; leads scored         | Templates: Revenue Ops Analyst, Sales Lead Enrichment       |
| **Customer support**      | Tickets classified and routed; replies drafted from your help articles, sent only once someone approves     | Templates: Support Copilot, Customer Support Triage         |
| **Operations & IT**       | Data loaded nightly and checked on the way in; monitors that open incidents; incidents triaged for sign-off | Template: Incident Response Triage                          |
| **Data & analytics**      | Metrics defined once and used everywhere; every earlier version of a table kept; notebooks and sheets       | The lakehouse, shared metrics, notebooks                    |
| **Leadership & strategy** | Decks and PDFs in your brand; briefs from research and earnings calls; dashboards shared or embedded        | Templates: Market Research Desk, Earnings Call Analyst Desk |

### What IT and security will ask

- **Where does our data live?** In your database and your bucket, in the region you choose. No copy anywhere else, and no call home.
- **What does the AI provider see?** Only what each call sends, straight from your servers under your key. With a model you host (Ollama, vLLM), not even that leaves.
- **Can the AI change our systems?** Connected databases are read-only. Agents act only through the tools you give them, and approval steps hold actions for a person.
- **How are credentials stored?** AES-256-GCM before they reach the database, decrypted only on the server; the key can live in Vault, AWS KMS, Azure Key Vault, Google Cloud KMS or OCI Vault.
- **Is it certified?** No. You host it, so the certified boundary is your own infrastructure, and the source is here for your review. [Access control](./docs/IAM.md) and [key management](./docs/KEY_MANAGEMENT.md) have the detail.

### What it costs

- **The licence:** free for one person, for good: the administrator who installs it. A licence key adds the rest of the team, one seat per person; a 30-day trial key is available. Keys are checked offline, on your own server. Prices are on [agentswarms.fyi](https://agentswarms.fyi/pricing).
- **Where it runs:** one server with Docker Compose; on AWS from about $115 a month in AWS charges, highly available from about $250 ([AWS guide](./docs/deploy/AWS.md)); or your Kubernetes cluster.
- **AI usage:** billed to you directly by the provider you choose, with monthly limits per person and per group.

## For technologists

### How it fits together

```mermaid
flowchart LR
  subgraph SRC["Your systems"]
    APPS["18 business apps"]
    DBS["22 databases and warehouses"]
    FILES["Files, buckets, streams"]
  end
  subgraph INFRA["Your infrastructure"]
    ETL["ETL pipelines<br/>visual or Python"]
    LAKE[("Lakehouse<br/>DuckDB · Parquet · Postgres catalog")]
    SEM["Semantic layer<br/>certified metrics"]
    BI["Dashboards & reports"]
    AN["AI analyst"]
    ML["ML models"]
    AG["Agents & swarms"]
    KB[("Knowledge bases<br/>pgvector or Qdrant")]
    GOV["SSO · SCIM · IAM · audit · budgets"]
  end
  LLM["Model provider you choose<br/>or Ollama / vLLM"]
  APPS --> ETL
  DBS --> ETL
  FILES --> ETL
  DBS -. queried in place .-> SEM
  ETL --> LAKE --> SEM
  SEM --> BI
  SEM --> AN
  LAKE --> ML
  LAKE --> AG
  KB --> AG
  AN -. model calls .-> LLM
  AG -. model calls .-> LLM
```

### Built on

| Layer          | What it is                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| App            | TanStack Start (React 19, server functions) on Node 22, one stateless container that scales out                                 |
| Database, auth | Supabase: Postgres, GoTrue, PostgREST, Realtime and Storage, hosted or self-hosted                                              |
| Lakehouse      | DuckDB over zstd Parquet in an S3-compatible bucket, with a transactional Postgres catalog; Spark Connect for data past one box |
| Search         | pgvector in the application database, or Qdrant per collection                                                                  |
| Sandboxes      | Python kernels, a JavaScript sandbox and MCP servers in their own containers, behind an egress allow-list                       |
| Deploy         | Docker Compose, a Helm chart, and Terraform for AWS (one VM, VMs behind a load balancer, ECS or EKS)                            |

### Open interfaces

- An **OpenAI-compatible endpoint** at `/api/v1/chat/completions` in front of your agents and models, with scoped keys, budgets and a fallback chain ([AI gateway](./docs/AI_GATEWAY.md)).
- Governed metric queries over HTTP at `/api/v1/metrics`.
- MCP servers in and out, an MCP Builder, an A2A endpoint, and swarm export to LangGraph, CrewAI, the OpenAI SDK and Strands.
- **Delta Sharing** and Iceberg REST catalogs for tables; SCIM 2.0 for users; a React SDK for embedding ([React SDK](./sdk/react/README.md)).

## Everything in the box

Twenty-nine areas, each with its guide. Open the list for the detail.

<details>
<summary><b>The full feature list</b></summary>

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
| 🗺️ **Workflows**                     | One graph over the work you already have: **fifteen kinds of step** — ETL pipelines, SQL model builds, single SQL statements, data-prep flows, ML schedules, notebooks, published swarms, dashboard refreshes and data monitors, plus HTTP calls, notifications, conditions, waits, human approvals and sub-workflows. Trigger rules (`all_success`, `all_done`, `one_success`), true/false branching, run parameters pinned onto the run, per-step retries with backoff, three layers of timeout, cron with a timezone, and a per-workflow bearer token for `POST /api/workflows/run`. Nothing in the editor asks you to learn a notation: a condition is assembled from pickers, headers are rows, and a secret is chosen by name.                                                                                                                                                                                                                             |
| 🏛️ **Lakehouse**                     | A columnar warehouse built in: DuckDB over zstd Parquet in your bucket with a Postgres transactional catalog. Snapshot time travel, partition pruning, clustering with a layout advisor, a snapshot-keyed result cache, materialized views, spill to disk, compaction, mounted data lakes, and row filters and column masks — set per table, or once per tag for every table and column carrying it — rewritten into the query's parse tree. A SELECT too big for one box runs on the **Spark cluster** from the same editor; a table can be shared outside the platform over **Delta Sharing**. [Lakehouse](./docs/LAKEHOUSE.md)                                                                                                                                                                                                                                                                                                                                |
| 🧱 **SQL Models**                    | A transformation layer over the lakehouse: models that name each other with `ref()`, built in dependency order on a schedule, with tests that mark a model failed and **skip everything downstream** rather than rebuilding it from data you already know is wrong. [SQL models](./docs/SQL_MODELS.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 🧪 **ML Models**                     | No-code classification, regression, forecasting, clustering, anomaly detection and recommendations on lakehouse tables: a sandboxed trainer, a registry with versions and stages, batch predictions back into the lakehouse, drift alerts, scheduled retraining, model cards, an agent tool and a scoped public API. Experiments track what a notebook tried, and a run there saves its model and registers it as a version without ever holding the bucket's credentials. [Machine learning](./docs/ML.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 🩺 **Data monitors**                 | Standing checks on lakehouse and warehouse tables — freshness, volume against a learned baseline, schema drift, null rate, uniqueness, custom SQL — on the scheduler's clock, with incidents, notifications, audit and an agent tool. [Data monitors](./docs/DATA_MONITORS.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 🧊 **Iceberg interop**               | Register Iceberg REST catalogs (Lakekeeper, Polaris, Nessie, Glue, Unity, Snowflake Open Catalog) with secrets by name, mount a namespace as a governed read-only schema without copying, publish lakehouse tables as Iceberg tables, import Iceberg tables in — every action audited. [Lakehouse](./docs/LAKEHOUSE.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 🤝 **Delta Sharing**                 | Hand lakehouse tables to people outside the platform over the open Delta Sharing protocol — the Python client, Spark or any other Delta Sharing client. A share bundles tables under a name, a recipient token is minted per party (shown once as the profile their client loads, revocable, expiring), and every read serves a governed snapshot — the table's policy plus the share's own filter and masks, deletes applied — through presigned URLs; never the lake's own files. [Lakehouse](./docs/LAKEHOUSE.md#sharing-tables-outside-the-platform-delta-sharing)                                                                                                                                                                                                                                                                                                                                                                                           |
| 🌊 **Streaming sources**             | Kafka / Redpanda topics, Kinesis streams and Pub/Sub subscriptions as ETL sources, read in micro-batches on the schedule or continuously by one long-running run, with engine-managed offsets (at-least-once, never lost; exactly-once when every target is a lakehouse table, since a tick's rows and positions then commit in one transaction), secrets by name and the egress allow-list enforced before a run starts. [ETL pipelines](./docs/ETL_PIPELINES.md#continuous-pipelines)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 📚 **Schema Registry**               | Registries of Avro, Protobuf and JSON Schema schemas, where a new version is kept only when it is compatible with the ones before it (backward, forward or full, against the last version or all since a checkpoint), with refused attempts and their reasons, side-by-side comparison and metadata on each version. Each registry speaks the Confluent schema registry protocol, so Kafka serializers, connectors and tools use it with a gateway key, and Kafka pipeline nodes read it directly. [Schema registry](./docs/SCHEMA_REGISTRY.md)                                                                                                                                                                                                                                                                                                                                                                                                                  |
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

</details>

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

**Run a release's published images.** Every release is a set of signed images
on GitHub's container registry, for amd64 and arm64. With a Supabase project's
keys in `.env` (hosted, or the self-hosted stack below):

```bash
git clone https://github.com/AgentSwarms-fyi/agentswarms.git && cd agentswarms
git checkout v2.1.0
cp .env.example .env      # your Supabase keys, and AGENTSWARMS_VERSION=2.1.0
bash scripts/setup.sh     # pulls the release's images, starts every service  →  http://localhost:8080
```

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
  [ETL pipelines](./docs/ETL_PIPELINES.md) · [Schema registry](./docs/SCHEMA_REGISTRY.md) ·
  [Workflows](./docs/WORKFLOWS.md) ·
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

## Community, contributing, security and license

Questions and ideas are welcome on [Discord](https://discord.gg/ZYEYe9NqsS) and in [GitHub issues](https://github.com/AgentSwarms-fyi/agentswarms/issues). Contributions are welcome: see [CONTRIBUTING.md](./CONTRIBUTING.md) and the
[Code of Conduct](./CODE_OF_CONDUCT.md). Found a vulnerability? Report it
privately as described in [SECURITY.md](./SECURITY.md) rather than opening a
public issue.

AgentSwarms is **source-available** under the
[Elastic License 2.0](./LICENSE.md): use it, self-host it, modify it and
redistribute it freely, but do not offer it to third parties as a hosted or
managed service, and keep the notices. A commercial license for uses ELv2 does
not permit, including running it as a SaaS, is available from the author. The
"AgentSwarms" name, logo and hosted service are trademarks of the project
author; ELv2 covers the code, not the brand. Every direct dependency of the application is permissively licensed (MIT / Apache-2.0 / ISC / BSD), and so are the services that ship with it; the images' Linux bases keep their distributions' own licences. The full audit, with credits for every open-source dependency and project AgentSwarms builds on, is in [ACKNOWLEDGEMENTS.md](./ACKNOWLEDGEMENTS.md).

---

<div align="center">
  <sub>Built with TanStack Start and Supabase — an agentic AI &amp; data platform you own.</sub>
</div>
---

<div align="center">
  <sub>Built with TanStack Start and Supabase — an agentic AI &amp; data platform you own.</sub>
</div>
