// What the architecture page says (2026-12-20).
//
// The question it answers is an infrastructure reviewer's: what will this put
// on my network, what will it talk to, and what happens when something breaks.
// The design it draws is the highly available one our Terraform builds on AWS
// (the `xsmall` size and up, deploy/aws). Every sentence about a failure or a
// release is something that Terraform sets or the AWS guide was told by a test;
// tests/unit/architecturePage.test.ts holds them together.

export type Note = { title: string; body: string };

// ── What can go wrong, and what then happens ─────────────────────────────────

export type Event = "running" | "machine" | "zone" | "release";

export const EVENTS: { id: Event; name: string; title: string; body: string }[] = [
  {
    id: "running",
    name: "All running",
    title: "Both zones share the work",
    body: "The load balancer asks every copy whether it is ready, and sends people only to those that answer. No copy is special: none of them keeps anything.",
  },
  {
    id: "machine",
    name: "Lose a machine",
    title: "The other copy is already answering",
    body: "A copy that stops answering is given no more people, and the one in the other zone takes them. A new machine starts in its place, and nobody has to be woken for it.",
  },
  {
    id: "zone",
    name: "Lose a zone",
    title: "The standby becomes the database",
    body: "Zone B takes everything. Sign-ins and saves resume within about two minutes, when the database has switched to its standby, and the app is not restarted for it. The files were never in one zone.",
  },
  {
    id: "release",
    name: "Ship a release",
    title: "New copies start before old ones stop",
    body: "The new version has to answer before it is given anyone, and the old one has two minutes to finish the conversations it is in. On Amazon ECS, a release that does not start goes back by itself.",
  },
];

// ── The parts, in the order a request meets them ─────────────────────────────

export type Part = "gate" | "app" | "data" | "files" | "code" | "out";

export const PARTS: { id: Part; title: string; body: string; made: string }[] = [
  {
    id: "gate",
    title: "One front door",
    body: "The load balancer is the only thing the internet can reach. It speaks HTTPS, on your own name, and passes each request to a copy of the app that says it is ready.",
    made: "Application Load Balancer, in the public subnets of every zone",
  },
  {
    id: "app",
    title: "Copies of the app, none of them special",
    body: "The app keeps nothing on its machine, so a request can go to any copy and the next one to another. More start when they are busy. Scheduled work has copies of its own, and a lease in the database keeps it to one at a time.",
    made: "Amazon ECS, EKS or plain VMs, in subnets nothing outside can open",
  },
  {
    id: "data",
    title: "One database, with a standby beside it",
    body: "Every account, agent, dashboard and audit entry is here. Each change is written in both zones before it counts as saved, and only the app can reach it.",
    made: "Amazon RDS for PostgreSQL, Multi-AZ, encrypted with your own key",
  },
  {
    id: "files",
    title: "Your files, in your bucket",
    body: "The lakehouse's tables are open Parquet files, and uploads sit beside them. Earlier versions are kept, and the data stays readable without this app.",
    made: "Amazon S3, versioned, encrypted with your own key, TLS only",
  },
  {
    id: "code",
    title: "People's code, behind its own fence",
    body: "Notebooks, pipelines and an agent's Python run away from the app and without its keys. They can reach the app, and a proxy that lets through the addresses on your list.",
    made: "Tasks in sandbox subnets with no route to the internet",
  },
  {
    id: "out",
    title: "And the ways out you chose",
    body: "Calls leave for the AI models, databases and apps you connected, under your keys. Each zone has a way out of its own, so one failing does not silence the other.",
    made: "A NAT in each zone; S3 through a private endpoint",
  },
];

// ── The same parts elsewhere ─────────────────────────────────────────────────

export const PLACES = ["One server", "AWS, highly available", "Kubernetes"] as const;

export const SAME_PARTS: { part: string; by: [string, string, string] }[] = [
  {
    part: "Front door",
    by: ["Your own proxy, such as Caddy", "A load balancer across the zones", "Your ingress"],
  },
  {
    part: "The app",
    by: [
      "One container",
      "Two copies or more, spread over the zones",
      "Pods, spread over your nodes",
    ],
  },
  {
    part: "Database",
    by: [
      "Supabase's PostgreSQL, hosted or beside the app",
      "RDS for PostgreSQL with a standby",
      "Your PostgreSQL",
    ],
  },
  {
    part: "Files",
    by: ["The bundled object store", "S3, kept across every zone", "Your S3-compatible store"],
  },
  {
    part: "People's code",
    by: [
      "Containers beside the app",
      "Tasks in subnets with no way out",
      "Pods held in by network policy",
    ],
  },
  {
    part: "When a machine fails",
    by: [
      "It is down until the machine is back",
      "It carries on",
      "It carries on, with two nodes or more",
    ],
  },
];

// ── For the firewall, the capacity plan and the backup plan ──────────────────

export const EGRESS: Note[] = [
  {
    title: "Model providers",
    body: "Outbound HTTPS to whichever providers you configure, using your keys. Prompts and completions do not pass through any vendor of ours.",
  },
  {
    title: "Your data sources",
    body: "Outbound to the databases, warehouses and SaaS APIs you connect: 22 warehouse connectors and the apps beside them. Database drivers use their native ports; everything else is HTTPS. Connectors are documented to use read-only credentials, and every query path rejects anything but SELECT-class statements.",
  },
  {
    title: "Private networks are reachable",
    body: "A warehouse inside your VPC is a normal deployment. Outbound requests are screened against cloud metadata and link-local addresses, but private ranges are deliberately allowed.",
  },
  {
    title: "No call-home",
    body: "No telemetry, no usage reporting, and a licence check that never leaves your server: a licence key is checked offline against the public keys built into the app. Nothing is baked in: the cookie banner's optional analytics exist only if you configure your own VITE_GA_ID, and with it unset no banner is shown at all. An air-gapped deployment reaching only your own model endpoint is a supported configuration.",
  },
];

export const SCALE: Note[] = [
  {
    title: "Aggregation runs in your warehouse",
    body: "Semantic-layer queries and linked warehouse tables compile to SQL that executes where the data lives, so a billion-row GROUP BY is your warehouse's work and only the grouped result travels. Result sets are capped (1,000 rows by default, 5,000 hard ceiling, 60s timeout): that bounds what comes back, never the table.",
  },
  {
    title: "Prep folds into the warehouse when it can",
    body: "When every source in a flow is on one connection and every step is expressible in that dialect, the whole pipeline becomes one SQL statement run inside the warehouse. The fold is proved against the real warehouse before it is trusted, so a refusal costs speed, never correctness. Mixed or non-foldable flows run locally instead, and the UI says which.",
  },
  {
    title: "Local datasets are laptop-scale, on purpose",
    body: "Uploaded and synced datasets are DuckDB tables capped at 500,000 rows and 100 MB by default. They exist for CSVs, samples and SaaS syncs. Past a few million rows, link the warehouse table rather than importing it.",
  },
  {
    title: "Dashboards default to a cached snapshot",
    body: "A warehouse-backed widget stores at most 500 rows so shared links render instantly. A chart that sums raw rows in the browser therefore shows a partial total if the refresh hit that cap: it is marked truncated rather than shown as confident. Aggregate pushdown (GROUP BY in SQL) or direct query mode gives the complete number.",
  },
];

export const STATE: Note[] = [
  {
    title: "The database has to survive",
    body: "Agents, swarms, dashboards, accounts, traces and audit events, and the list of the lakehouse's tables. On AWS it is backed up by itself and can be restored to a point in time; elsewhere, back it up yourself.",
  },
  {
    title: "So does the bucket",
    body: "The lakehouse's tables, uploaded documents and generated files. Back up the database and the bucket together with your settings, and you have backed up the platform.",
  },
  {
    title: "The machines do not",
    body: "Local disk holds caches only, and losing one costs speed, never data. The one thing to keep beside the backups is the key that encrypts saved credentials.",
  },
];
