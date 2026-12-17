import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  GuideMap,
  H2,
  H3,
  NextPrev,
  P,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/ml")({
  head: () => ({
    meta: [
      { title: "ML Models — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Train classification, regression and forecasting models on lakehouse tables without code; a governed registry with versions, predictions written back to the lakehouse, an agent tool and forecasts on dashboards.",
      },
      { property: "og:title", content: "ML Models — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "No-code machine learning on your lakehouse, governed like everything else.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/ml" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/ml" }],
  }),
  component: MlDocsPage,
});

function MlDocsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="ML Models"
        description="Train a model on a lakehouse table without writing code, keep every version with its metrics and the snapshot it learned from, score rows back into the lakehouse, let agents predict with it, and draw its forecasts on a dashboard — all on your own infrastructure."
      />

      <Shot
        src="/docs-shots/ml/models.png"
        alt="The ML Models page: Refresh and Train a model, a search box and a task filter, and a table of models with each one's name and source table, its task (Clustering, Anomaly detection, Classification, Forecast, Recommendation), its score over the measure it is judged by, and its stage over its version"
        width={726}
        height={718}
        caption="Data science → ML Models. The score is the measure each task is judged by: silhouette for clustering, anomaly rate, F1 for classification, RMSE for a forecast."
      />

      <H2 id="guide">What you can do here</H2>
      <GuideMap
        groups={[
          {
            title: "Train",
            body: "A model from a lakehouse table, without code, and every run kept.",
            links: [
              { to: "/docs/ml/training", hash: "prepare", label: "Prepare a training set" },
              { to: "/docs/ml/training", hash: "train", label: "Train a model" },
              { to: "/docs/ml/training", hash: "results", label: "Read the results" },
              {
                to: "/docs/ml/training",
                hash: "experiments",
                label: "Compare runs as experiments",
              },
            ],
          },
          {
            title: "Predict",
            body: "Score one row, a whole table, or let an agent ask.",
            links: [
              { to: "/docs/ml/predictions", hash: "try-it", label: "Try a prediction" },
              { to: "/docs/ml/predictions", hash: "batch", label: "Score a table in batch" },
              { to: "/docs/ml/predictions", hash: "agents", label: "Let agents predict" },
              {
                to: "/docs/ml/predictions",
                hash: "forecasting",
                label: "Draw a forecast on a dashboard",
              },
              { to: "/docs/ml/predictions", hash: "api", label: "Call a model from your code" },
            ],
          },
          {
            title: "Serve",
            body: "Keep a model answering in milliseconds, and change it safely.",
            links: [
              { to: "/docs/ml/serving", hash: "warm", label: "Keep an endpoint warm" },
              { to: "/docs/ml/serving", hash: "shadow", label: "Try a version on real traffic" },
              {
                to: "/docs/ml/serving",
                hash: "canary",
                label: "Give a version a share of traffic",
              },
              { to: "/docs/ml/serving", hash: "kserve", label: "Serve on Kubernetes" },
            ],
          },
          {
            title: "Trust and operate",
            body: "Know when it drifts, why it answered, and whether it was right.",
            links: [
              { to: "/docs/ml/trust", hash: "drift", label: "Watch for drift" },
              { to: "/docs/ml/trust", hash: "explain", label: "Explain one answer" },
              { to: "/docs/ml/trust", hash: "calibration", label: "Check its probabilities" },
              { to: "/docs/ml/trust", hash: "threshold", label: "Set where the line is drawn" },
              { to: "/docs/ml/operations", hash: "troubleshooting", label: "Fix a problem" },
            ],
          },
        ]}
      />

      <H2 id="what">What it is</H2>
      <UL>
        <li>
          <strong>Registry</strong> — <strong>Data science → ML Models</strong>: every model you own
          or were granted, its production version&apos;s headline metric, what it predicts from, and
          whether something is training right now.
        </li>
        <li>
          <strong>Data science</strong> lists a model&apos;s whole life in the order it happens, in
          three steps:
          <UL>
            <li>
              <strong>Develop:</strong> the Developer workspace for code; Feature views, named
              feature sets built point in time and served online; Experiments, every run compared on
              the same metrics.
            </li>
            <li>
              <strong>Deploy:</strong> ML Models, the registry; ML pipelines, a model&apos;s work
              automated end to end (retrain, check, promote, score, or a pipeline on your Kubeflow),
              each a workflow with an ML schedule, Promote, Deploy or Kubeflow step, kept if you
              like as a file in your GitHub or GitLab repository and deployed by CI; Model serving,
              every endpoint, its traffic split and how busy it is. <strong>Deploy a model</strong>{" "}
              there lists the production versions with no endpoint.
            </li>
            <li>
              <strong>Monitor:</strong> ML operations, what failed, what is running and what is due,
              across your models.
            </li>
          </UL>
        </li>
        <li>
          <strong>Training</strong> — a four-step wizard drives a batch sandbox of the notebook
          runtime that profiles the table, tries several algorithms under a time budget and keeps
          the best one with its metrics, leaderboard and feature importance. The sandbox holds no
          lakehouse credential: the app reads the source as the model&apos;s owner, applies the row
          limit (a sample for a large table, a refusal for a series), loads the scored rows, and
          signs one URL for the model&apos;s own artifact.
        </li>
        <li>
          <strong>Versions and stages</strong> — each run is a version: candidate, staging,
          production or archived. The first successful version is promoted automatically; later ones
          by hand. Production is exclusive per model and is what agents and dashboards use.
        </li>
        <li>
          <strong>Predictions</strong> — a try-it form for one row, a batch run that scores a whole
          lakehouse table into a new table you own, and the <C>ml_predict</C> tool for agents.
        </li>
        <li>
          <strong>Forecasting</strong> — time-series models whose projected periods a BI line chart
          can draw and a forecast-basis alert can watch.
        </li>
      </UL>
      <P>
        A model is governed like every other resource: owner-only, shareable read-only through IAM,
        audited by a database trigger, and every training run and prediction run carries a decision
        id and a passport. A model serves only its own versions, and its versions, jobs and feature
        view are its owner's: the database refuses one that names someone else's.
      </P>
      <H2 id="tasks">Tasks</H2>
      <Table
        headers={["Task", "What it needs", "Candidates tried", "Primary metric"]}
        rows={[
          [
            "Classification",
            "category, boolean, small domain",
            "logistic regression, random forest, histogram gradient boosting, LightGBM; XGBoost with a GPU",
            "F1 (macro)",
          ],
          [
            "Regression",
            "number",
            "ridge, random forest, histogram gradient boosting, LightGBM; XGBoost with a GPU",
            "RMSE",
          ],
          [
            "Forecast",
            "number over a date column, a period",
            "last value, moving average, seasonal naive, Holt-Winters, gradient boosting on lag features",
            "RMSE",
          ],
          [
            "Clustering",
            "feature columns only",
            "k-means for two to ten groups (or a fixed k), kept by silhouette",
            "Silhouette",
          ],
          [
            "Anomaly detection",
            "feature columns only",
            "isolation forest (200 trees); 2% flagged unless a share is given",
            "Anomaly rate",
          ],
          [
            "Recommendation",
            "a user column, an item column, optional strength",
            "item-item cosine similarity on the interaction matrix; popularity for cold starts",
            "Hit rate @10",
          ],
        ]}
      />
      <P>
        The first three predict a chosen column. Clustering and anomaly detection have no target:
        they describe the rows from the selected features and report a{" "}
        <strong>profile of every group</strong> or a <strong>score per row</strong>. Recommendation
        learns from interactions — one row per user and item, optionally weighted by a rating, a
        quantity or an amount — and is scored on a held-out interaction per user. Free-text columns
        (average length twenty characters or more) become <strong>TF-IDF features</strong> for every
        task instead of being dropped; clustering and anomaly detection compress them to twenty
        dense components so a text column cannot swamp the numbers.
      </P>
      <P>
        The wizard suggests a task from a real profile of the table (<C>SUMMARIZE</C> plus a
        sample). A float column is never mistaken for an identifier because its values are unique;
        an integer column named like an id is; a constant column cannot be a target at all.
      </P>
      <H2 id="use-cases">Use cases</H2>
      <H3 id="use-case-plan">Which plan will a customer end up on?</H3>
      <Steps
        items={[
          {
            title: "Train a classification with plan as the target",
            body: "Identifiers are off by default and the constant status column cannot be chosen. Read the confusion matrix and the importance chart.",
          },
          {
            title: "Score the table in a batch run and hand the output table to an agent",
            body: "Which customers are predicted to move to enterprise? is now a query over your own lakehouse table.",
          },
        ]}
      />
      <H3 id="use-case-order">How much is this order worth?</H3>
      <Steps
        items={[
          {
            title: "Train a regression on net_usd with a two-minute budget",
            body: "Four candidates are tried and the best kept.",
          },
          {
            title: "If the holdout error is high, prepare the data",
            body: "Add a row filter or a custom SELECT with derived columns, and train a new version with a quick tuning search.",
          },
          {
            title: "Enable ML predictions on an agent",
            body: "Ask it to estimate an order it describes; the tool reads the feature columns from ml_list_models.",
          },
        ]}
      />
      <H3 id="use-case-forecast">Next quarter&apos;s revenue, on the dashboard</H3>
      <Steps
        items={[
          {
            title: "Train a forecast on the dated totals, twelve periods ahead",
          },
          {
            title: "Attach it to a line chart as the forecast Source",
            body: "The chart draws the projection and its band.",
          },
          {
            title: "Add an alert with the forecast basis",
            body: "Projected total for the next three periods below target → notification, re-evaluated at every scheduled refresh.",
          },
        ]}
      />
      <H2 id="what-it-covers">What it covers</H2>
      <P>Capability by capability, what the ML module does today and where it stops:</P>
      <Table
        headers={["Capability", "What it does"]}
        rows={[
          [
            "No-code AutoML",
            "Six tasks incl. clustering, anomaly, recommendation; tuning; data prep in the wizard",
          ],
          [
            "Registry, stages, lineage",
            "Versions, stages, snapshot + decision id per version, artifact digests; each model says what it reads and what uses it, and the catalog names the models on each lakehouse table",
          ],
          ["Batch scoring", "Into lakehouse tables, scheduled, with drift per run"],
          [
            "Real-time inference",
            "Warm endpoints hold the served version in memory: 45 ms of scoring instead of a ~25 s container start; several copies per endpoint, scaled on measured load, plus a candidate's copy while one is being tried",
          ],
          [
            "Serving at scale",
            "Several copies per endpoint, added on measured request rate and removed only when idle and clear of the line; on Kubernetes each copy is a Pod the scheduler may place anywhere. Shadow traffic (mirrored, compared, never served) and canary traffic (a share of real requests answered by the candidate, rolled back automatically when it fails worse than production)",
          ],
          ["Drift monitoring", "PSI per feature on every batch, threshold alerts"],
          [
            "Ground-truth monitoring",
            "Outcome source per model; the training metric recomputed on matched rows, with coverage; decay alerts on the platform clock",
          ],
          [
            "Model selection",
            "Candidates scored by cross-validation inside the training rows; the holdout is read once, for reporting. Fold spread on every version; TimeSeriesSplit for ordered data",
          ],
          [
            "Calibration and thresholds",
            "Reliability curve and Brier/ECE per version; calibration kept only when both improve; measured threshold sweep, set per version without retraining",
          ],
          [
            "Reason codes in batch",
            "Top-3 drivers and their effects as columns on the scored table, the same ablation as the single-row explanation; refused above a row ceiling rather than truncated",
          ],
          [
            "Explainability",
            "Global permutation importance at training, plus per-row contributions by ablation against a typical row. Not Shapley values",
          ],
          [
            "Fairness",
            "Selection-rate ratio and error-rate gaps per group, per column; assistant suggests columns and proxies; four-fifths default",
          ],
          [
            "Promotion approval",
            "Named approvers per model, in the same inbox as swarm approvals; a requester can never approve their own; a scheduled retrain, the API and a CI deploy all ask rather than promote",
          ],
          [
            "Pipelines as code",
            "ML pipelines and model configurations as files in your GitHub or GitLab repository: save, update with a preview, import, and deploy a reviewed commit from CI",
          ],
          ["Scheduled retraining", "Cron/cadence, promote-when-better, one platform clock"],
          ["Public API", "Per-model scoped keys, rate limits, audited denials, BYO registration"],
          ["Bring your own model", "Any joblib pipeline under a small contract"],
          [
            "MLflow",
            "Any version exported as an MLflow model that scores the same way; scikit-learn MLflow models imported as versions, opened in a sandbox",
          ],
          [
            "Feature store",
            "Feature views: score by key, read from the table training read, with an online store serving the latest row per key in ~2 ms",
          ],
          [
            "Distributed / GPU training",
            "The algorithm search spreads across several sandboxes, and a dataset too large for one container is refit across several — disjoint hashed slices, averaged into one model, instead of a sample; XGBoost on a GPU when the sandbox has one",
          ],
          [
            "Experiment tracking",
            "Runs logged from a notebook or a script with params, metrics and curves, beside every version trained here; a run promotes into the registry",
          ],
          ["Model cards", "Generated from the registry"],
          [
            "Governance",
            "IAM shares, trigger audit, decision ids, result digests, one statement guard for all data",
          ],
          [
            "Agents and BI",
            "Models are agent tools, and an agent can propose a model to train, trained only on your yes; forecasts and drift live in the BI layer",
          ],
          ["Cost and residency", "Self-hosted, your infrastructure, no per-call charges"],
        ]}
      />
      <P>
        Everything in this table is shipped and tested. What is left:{" "}
        <strong>growing the cluster itself</strong>. On Kubernetes copies already spread across
        nodes — each is a pod, placed by the scheduler — and a copy that cannot be placed now says
        so rather than timing out. What the platform does not do is add a node: that is a cluster
        autoscaler&apos;s job, and it acts on exactly the pending pod this produces. On Docker every
        copy is a container on one host by design; spreading them further means running an
        orchestrator, which is what the Kubernetes deployment is.
      </P>

      <NextPrev current="/docs/ml" />
    </>
  );
}
