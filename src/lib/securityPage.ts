// What the security page says.
//
// Written for the people who sign, not the people who deploy: an enterprise
// evaluation stalls on questions this page answers, and "read the source" is
// not an answer a procurement reviewer accepts.
//
// EVERY CLAIM HERE IS ONE THE CODE ACTUALLY MAKES. If a control is not
// implemented it is listed under NOT_CLAIMED rather than softened into
// something that reads like it exists. A security page that overstates is
// worse than none: it is the first thing a serious reviewer checks, and being
// caught out on one line discredits the rest. The page may look like anything;
// the words are held to the code by tests/unit/docsFactCheck.test.ts and
// tests/unit/securityPage.test.ts.

export type Item = { title: string; body: string };

export const ARCHITECTURE: Item[] = [
  {
    title: "Self-hosted by default",
    body: "You run the container and you own the Supabase project. Application data, embeddings, traces and credentials live in your database, in the region you chose. There is no vendor-side copy and no call-home.",
  },
  {
    title: "Your model keys",
    body: "Model calls go directly from your deployment to the provider you configured, using your key. Prompts and completions are not proxied through us.",
  },
  {
    title: "Data residency follows your infrastructure",
    body: "Residency is whatever your Supabase region and your model provider's region are. Nothing else is involved.",
  },
];

export const CREDENTIALS: Item[] = [
  {
    title: "Encrypted at rest, not just in the database",
    body: "Warehouse credentials, SaaS tokens, provider API keys, MCP tokens and integration secrets are AES-256-GCM encrypted in application code before they reach the database, keyed from PROVIDER_CREDS_SECRET. The database stores ciphertext and a per-record IV.",
  },
  {
    title: "Authenticated encryption",
    body: "GCM is authenticated: a tampered ciphertext fails to decrypt rather than returning altered data. A fresh random 96-bit IV is generated per encryption, so identical secrets do not produce identical ciphertext.",
  },
  {
    title: "Never returned to the browser",
    body: "Connection listings deliberately exclude the encrypted field entirely. Secrets are decrypted server-side, at the point of use, and are not sent to any client.",
  },
  {
    title: "Secret references",
    body: "Configuration can hold {{secret:NAME}} pointers resolved per-user at read time, so a shared configuration never embeds the secret itself. A reference that cannot be resolved stops the call and names the secret — it is never silently replaced with an empty string, which would turn a credential problem into an unauthenticated request some APIs answer with a 200.",
  },
  {
    title: "The key can be rotated without downtime",
    body: "Every ciphertext carries a fingerprint of the key that wrote it, so the deployment can accept a previous key for decryption while writing everything new with the current one. Put the new secret in PROVIDER_CREDS_SECRET, the outgoing one in PROVIDER_CREDS_SECRET_OLD, restart, then run the re-encrypt sweep in Admin → IAM → Settings. Nothing breaks mid-rotation.",
  },
  {
    title: "The fingerprint is not key material",
    body: "The key id is a separately domain-separated hash, not a slice of the AES key, so showing it in a database row and in the admin UI reveals which key wrote a value and nothing more.",
  },
  {
    title: "Re-encryption fails safe",
    body: "The sweep is idempotent — values already on the current key are skipped — and a value that cannot be decrypted under any configured key is counted and reported, then left byte-identical. A wrong keyring costs an error message, not a credential. The sweep is instance-wide, so check the counts on the Settings card before running it.",
  },
];

export const ISOLATION: Item[] = [
  {
    title: "Row-level security",
    body: "Tenant data is scoped by Postgres RLS policies on the owning user, enforced by the database rather than by application code.",
  },
  {
    title: "Explicit scoping where RLS cannot apply",
    body: "Background work — scheduled refreshes, syncs and swarm runs — executes with a service-role client, where RLS is off. Those paths pass an explicit owner filter, and the tool surface available to them is capped to a hard-coded allow-list of tools that honour it.",
  },
  {
    title: "Shared data is masked in SQL, not in the UI",
    body: "When a dataset is shared, row filters and column masks are applied by a SECURITY DEFINER database function. Masked columns are absent from the result, not hidden by the interface — so there is no view that returns them.",
  },
  {
    title: "Read-only by construction",
    body: "Every query path against a connected database is guarded to reject anything but SELECT/WITH/SHOW/DESCRIBE/EXPLAIN, and connectors are documented to use read-only credentials. Where the vendor supports it, read-only is also asserted at the server.",
  },
];

export const GOVERNANCE: Item[] = [
  {
    title: "Tamper-evident audit trail",
    body: "Governed actions are written by database triggers into a hash-chained audit log — each row's hash covers the previous one, so a removed or edited entry breaks the chain. The chain can be verified independently of the database that produced it.",
  },
  {
    title: "Retention and archive",
    body: "Audit events have a configurable retention window with NDJSON archive export. Execution traces and swarm runs have their own retention setting, purged in bounded batches.",
  },
  {
    title: "IAM, groups and model rules",
    body: "Resources are shared through group grants with row filters and column masks. Which models an account may call is governed by allow-list rules.",
  },
  {
    title: "Budgets and full traces",
    body: "Every model call is recorded with user, model, token counts and cost. Monthly caps can be set per user and per group.",
  },
  {
    title: "SAML SSO",
    body: "Enterprise single sign-on is supported via your identity provider.",
  },
];

export const NOT_CLAIMED: Item[] = [
  {
    title: "No third-party certification",
    body: "AgentSwarms is not SOC 2, ISO 27001 or HIPAA certified. Because you self-host, the certified boundary in your architecture is your own infrastructure and your Supabase project — the compliance posture of the deployment is yours to assert, and we do not claim it for you.",
  },
  {
    title: "No penetration-test report",
    body: "There is no third-party penetration test to share. The source is available for your own review, which for many buyers is a stronger position than a summary letter.",
  },
  {
    title: "By default the master key lives in your environment",
    body: "Unless you configure an external key provider, PROVIDER_CREDS_SECRET is an environment variable you set and back up. HashiCorp Vault Transit, AWS KMS, Azure Key Vault (or an Azure Managed HSM), Google Cloud KMS and OCI Vault are built: the data key is wrapped by a key that never leaves them, and the app holds a permission to unwrap it. AWS KMS, Azure Key Vault, Cloud KMS and OCI Vault have been tested against emulators, not yet a real cloud account. Rotation is supported and operator-initiated: the app never rotates on a schedule by itself.",
  },
  {
    title: "Customer keys cover credentials, not yet data",
    body: "Every user's stored credentials are under their own key, and a customer key, held by the app or in the customer's own KMS, wraps the keys of the users and groups assigned to it: erasing or revoking it leaves only their credentials unreadable. Chat history, knowledge-base documents and lakehouse files are encrypted by their storage, under your keys, not yet per customer; that design is written, not built. Erasing a key in the app does not reach database backups taken before it; a customer key deleted in the customer's own KMS does.",
  },
  {
    title: "Encryption at rest is not end-to-end",
    body: "The server decrypts credentials in order to use them, so a compromised server process can read them in memory. Encryption at rest protects a stolen database dump; it is not a defence against code running on your own host.",
  },
  {
    title: "Hardware-backed keys only through a provider",
    body: "With the env provider the key is derived in software from an environment variable. With AWS KMS it is kept in the KMS HSMs, or in your own CloudHSM cluster or external key manager through a custom key store. With Azure, an RSA-HSM key is kept in a Premium vault's HSMs, and any key in a Managed HSM in your own single-tenant pool. The app does not talk to an HSM directly (no PKCS#11 or KMIP), and there is no secure-enclave path.",
  },
  {
    title: "An ended session can open stored files a little longer",
    body: "Signing out everywhere, or changing a password, ends a session at the database at once. File storage and live updates check the token alone, so they accept it until it expires: an hour unless you set it shorter.",
  },
];

/** The boundaries a request crosses, outermost first: the scene's rings. */
export const BOUNDARIES = [
  "Your network",
  "Sign-in",
  "Row-level access",
  "Sandbox",
  "Encryption",
  "Audit chain",
] as const;

export type Step = { ring: number; title: string; body: string; proof: string };

/** One question, followed from the browser to the record of it. */
export const JOURNEY: Step[] = [
  {
    ring: 0,
    title: "It arrives at your door",
    body: "Your load balancer takes the HTTPS connection, and your network decides who may knock. Every page is sent with a content security policy whose key changes each time, so a script nobody put there does not run.",
    proof: "content-security-policy: script-src 'self' 'nonce-…'",
  },
  {
    ring: 1,
    title: "It has to be somebody",
    body: "People sign in through your identity provider or the app's own accounts. A session that was ended, by signing out everywhere or by a password change, is refused by the database at once, even where its token has time left.",
    proof: "session_not_found: This session has ended. Sign in again.",
  },
  {
    ring: 2,
    title: "It sees that person's rows, and no others",
    body: "The database decides, not the screen. Its row-level rules apply whichever page or API asked, and a shared dataset's hidden columns are left out of the answer rather than covered up on the page.",
    proof: "USING (auth.uid() = user_id)",
  },
  {
    ring: 3,
    title: "Code it runs is boxed in",
    body: "A notebook, a pipeline or an agent's Python runs in a container of its own, without the app's keys. It can reach the app that started it and a proxy that knows a list of addresses. You write the list.",
    proof: "pypi.org: on the list, allowed. Anywhere else: refused.",
  },
  {
    ring: 4,
    title: "The keys open for one moment",
    body: "A credential is decrypted on the server for the call that needs it, and the model call goes straight to the provider you chose with your key. It does not pass through us.",
    proof: "AES-256-GCM · fresh IV per secret · key held by you",
  },
  {
    ring: 5,
    title: "And it is written down",
    body: "Who, what, when, and which data. Each line of the record is sealed with the one before it, so a line cannot be changed or taken out afterwards without it showing.",
    proof: "chain_hash = sha256(previous | this entry)",
  },
];

// ── Who answers for what ─────────────────────────────────────────────────────

export type Party = "you" | "provider" | "agentswarms";
export const PARTIES: Record<Party, { name: string; line: string }> = {
  you: { name: "You", line: "Who gets in, what they may touch, and keeping it current." },
  provider: {
    name: "Your infrastructure provider",
    line: "The ground it stands on, as far up as you buy it.",
  },
  agentswarms: { name: "AgentSwarms", line: "The software, its defaults and its fixes." },
};

export type Hosting = "own" | "machines" | "managed";
export const HOSTING: Record<Hosting, { name: string; line: string }> = {
  own: {
    name: "Your own servers",
    line: "Your building, your hardware. You are the provider too.",
  },
  machines: {
    name: "Cloud machines",
    line: "Virtual machines you rent: the provider keeps the hardware, you keep the rest.",
  },
  managed: {
    name: "Managed services",
    line: "A managed database and containers, as our AWS deployments build: the provider patches more of it.",
  },
};

export type Duty = {
  id: string;
  name: string;
  body: string;
  by: Party | Record<Hosting, Party>;
};

export const DUTIES: Duty[] = [
  {
    id: "people",
    name: "People and access",
    body: "Who has an account, what each may reach, and taking it away the day they leave.",
    by: "you",
  },
  {
    id: "keys",
    name: "Keys and secrets",
    body: "Holding the master key, backing it up somewhere else, and rotating it.",
    by: "you",
  },
  {
    id: "data",
    name: "Your data",
    body: "What you load, who you share it with, and how long you keep it.",
    by: "you",
  },
  {
    id: "agents",
    name: "Models and agents",
    body: "Which providers see your prompts, which tools an agent may use, and what needs a person's yes.",
    by: "you",
  },
  {
    id: "network",
    name: "Network and certificates",
    body: "What can reach it from outside, HTTPS on your own name, and the sandboxes' list of addresses.",
    by: "you",
  },
  {
    id: "updates",
    name: "Applying updates",
    body: "Installing releases. A fix you have not installed protects nobody.",
    by: "you",
  },
  {
    id: "watch",
    name: "Watching, and responding",
    body: "Reading the audit trail and the alerts, and knowing who does what on a bad day.",
    by: "you",
  },
  {
    id: "restore",
    name: "Backups you have restored",
    body: "Taking them is half of it. Restoring one, on purpose, is the other half.",
    by: "you",
  },
  {
    id: "hardware",
    name: "Buildings and hardware",
    body: "Doors, power, disks and the people who can touch them.",
    by: { own: "you", machines: "provider", managed: "provider" },
  },
  {
    id: "virtual",
    name: "Virtualisation and the physical network",
    body: "Keeping one customer's machine away from another's.",
    by: { own: "you", machines: "provider", managed: "provider" },
  },
  {
    id: "os",
    name: "Operating system patches",
    body: "The hosts under the containers, kept current.",
    by: { own: "you", machines: "you", managed: "provider" },
  },
  {
    id: "database",
    name: "Database engine",
    body: "Its patches, its standby and its disks. What is in it stays yours.",
    by: { own: "you", machines: "you", managed: "provider" },
  },
  {
    id: "code",
    name: "The software's own controls",
    body: "Isolation, encryption, sandboxing and the audit trail doing what this page says.",
    by: "agentswarms",
  },
  {
    id: "defaults",
    name: "Safe defaults",
    body: "Off until you turn it on, where a setting would widen what something may reach.",
    by: "agentswarms",
  },
  {
    id: "fixes",
    name: "Fixes, and saying so",
    body: "Vulnerabilities fixed in a release with what to do about them, dependencies watched, and the images scanned every week.",
    by: "agentswarms",
  },
  {
    id: "guidance",
    name: "Guidance that has been run",
    body: "Reference deployments and guides checked against the code, and the limits on this page.",
    by: "agentswarms",
  },
];

export const dutyOwner = (d: Duty, h: Hosting): Party =>
  typeof d.by === "string" ? d.by : d.by[h];

// ── The review that does not end ─────────────────────────────────────────────

export const REVIEW: { id: string; name: string; line: string; tasks: string[] }[] = [
  {
    id: "learn",
    name: "Learn",
    line: "What changed since last time: in the software, in your use of it, and in what attackers do.",
    tasks: [
      "Read the release notes and security advisories since the last review",
      "Read what your provider's Well-Architected Framework now asks for",
      "List what is new here: people, agents, data sources, integrations",
    ],
  },
  {
    id: "assess",
    name: "Assess",
    line: "Hold this workload against the framework, its security pillar first, and write down what falls short.",
    tasks: [
      "Run your provider's Well-Architected review on this workload",
      "Run the preflight (Admin, Developer runtime) and verify the audit chain",
      "Go through who has access, which keys are old, and which addresses sandboxes may reach",
      "Restore a backup into an empty place and sign in to it",
    ],
  },
  {
    id: "improve",
    name: "Improve",
    line: "The highest risk first, each with a name and a date beside it.",
    tasks: [
      "Install the current release",
      "Remove access nobody used, and rotate the keys that are due",
      "Shorten the allow-list, the retention and the list of admins",
      "Fix what the restore taught you",
    ],
  },
  {
    id: "continue",
    name: "Continue",
    line: "Put the next one in the calendar before you close this one.",
    tasks: [
      "Record what was found, what was done and what was accepted, and by whom",
      "Book the next review now",
      "Go back to Learn",
    ],
  },
];

export const CADENCE: { when: string; what: string }[] = [
  { when: "With every release", what: "Read its notes, install it, run the preflight." },
  {
    when: "Every month",
    what: "Access that is no longer needed. Failed sign-ins. Spend that surprises you.",
  },
  {
    when: "Every quarter",
    what: "The whole loop: a Well-Architected review, security pillar first.",
  },
  {
    when: "Every year",
    what: "Rotate the master key, practise an incident, restore from nothing.",
  },
  {
    when: "After anything big",
    what: "A new region, a new identity provider, an incident: do not wait for the quarter.",
  },
];

export const FRAMEWORKS: { name: string; url: string }[] = [
  { name: "AWS Well-Architected", url: "https://aws.amazon.com/architecture/well-architected/" },
  { name: "Azure Well-Architected", url: "https://learn.microsoft.com/azure/well-architected/" },
  { name: "Google Cloud Well-Architected", url: "https://cloud.google.com/architecture/framework" },
];

/** One control, three parts: what each party does about the same thing. */
export const SHARED: ({ name: string } & Record<Party, string>)[] = [
  {
    name: "Encryption",
    you: "Hold the master key, or keep it in your own key service.",
    provider: "Encrypts the disks, the database and the buckets.",
    agentswarms: "Encrypts every stored credential before the database sees it.",
  },
  {
    name: "Identity",
    you: "Say who joins and who leaves, and ask for a second factor in your identity provider.",
    provider: "Guards the accounts and roles that run the servers.",
    agentswarms: "Checks each request against that person's own rights.",
  },
  {
    name: "Updates",
    you: "Install them.",
    provider: "Patches what it manages for you.",
    agentswarms: "Publishes the fix and says what to do about it.",
  },
  {
    name: "Records",
    you: "Read them, act on them, and decide how long they stay.",
    provider: "Logs what happens to the infrastructure.",
    agentswarms: "Writes an audit trail that shows if it was touched.",
  },
  {
    name: "Recovery",
    you: "Decide how much you could lose, and practise restoring.",
    provider: "Keeps the snapshots and the standby you pay for.",
    agentswarms: "Ships the backup and the way back, and documents both.",
  },
];

/** The review as a checklist to paste into whatever you track work in. */
export function reviewChecklist(): string {
  return [
    "# AgentSwarms security review",
    "",
    "Date:            Reviewer:            Release installed:",
    "",
    ...REVIEW.flatMap((r) => [`## ${r.name}`, r.line, "", ...r.tasks.map((t) => `- [ ] ${t}`), ""]),
    "## How often",
    ...CADENCE.map((c) => `- ${c.when}: ${c.what}`),
    "",
  ].join("\n");
}
