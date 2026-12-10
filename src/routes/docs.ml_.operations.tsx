import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  DocLink,
  DocsHeader,
  H2,
  H3,
  NextPrev,
  P,
  Prereqs,
  Shot,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/ml_/operations")({
  head: () => ({
    meta: [
      { title: "ML Models · Operations — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Sharing and governance, the configurable limits, day-to-day operations, and what to do when something reads wrong.",
      },
      { property: "og:title", content: "ML Models · Operations — AgentSwarms Documentation" },
      { property: "og:description", content: "Sharing, limits, operations, troubleshooting." },
      { property: "og:url", content: "https://agentswarms.fyi/docs/ml/operations" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/ml/operations" }],
  }),
  component: MlOperationsPage,
});

function MlOperationsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Data & analytics"
        title="ML Models · Operations"
        description="Sharing and governance, the configurable limits, day-to-day operations, and what to do when something reads wrong."
      />
      <P>
        Part of the <DocLink to="/docs/ml">ML Models</DocLink> guide. This page is for whoever runs
        the registry: sharing, the limits and the settings behind them, day-to-day operations and
        what to do when something reads wrong.
      </P>

      <Shot
        src="/docs-shots/ml/operations.png"
        alt="The ML operations page: counts needing a look, running, predicting and scheduled; two Needs a look items for one production classifier (its accuracy has decayed, and its inputs arrive empty more often than in training); and Coming up, with a nightly retrain"
        width={784}
        height={610}
        caption="Data science → ML operations. Needs a look gathers failures, drift, decay and missing inputs across every model you can see."
      />

      <H2 id="operations-prereqs">Before you begin</H2>
      <Prereqs
        items={[
          <>
            Nothing to set up for <strong>Data science → ML operations</strong>: it lists every
            model you can see, your own and those shared with you, and opens each on its own page.
          </>,
          <>
            Sharing a model and changing a limit are a superadmin&apos;s: models are shared from{" "}
            <strong>Admin → IAM → Access</strong>, and every limit below is set under{" "}
            <strong>Admin → Developer runtime</strong>. Neither page opens for anyone else.
          </>,
          <>
            Training, imports and batch predictions run in the notebook runtime: on one machine its
            services start with the rest (<C>docker compose up -d</C>); on Kubernetes they run as
            Jobs in the notebook namespace.
          </>,
          <>
            For training on a GPU, the NVIDIA driver and the NVIDIA Container Toolkit on the Docker
            host, or a GPU node pool on Kubernetes, then <strong>Training GPUs</strong> above 0 (see{" "}
            <DocLink to="/docs/ml/operations" hash="operations">
              Operations
            </DocLink>
            ).
          </>,
        ]}
      />

      <H2 id="sharing">Sharing and governance</H2>
      <P>
        Share a model from <strong>Admin → IAM → Access</strong> as <strong>ML model</strong>. A
        grantee can predict with it — try-it, batch, and through agents — and read its metrics;
        training, promotion, renaming and deletion stay with the owner. Batch outputs are written to
        a schema the caller owns, never to a shared or mounted one. Creation, renaming, promotion
        and deletion are audited by a database trigger (<C>ml_model.create</C>,{" "}
        <C>ml_model.update</C>, <C>ml_model.delete</C>); training and prediction events are audited
        by the server with the decision id (<C>ml.train.start</C>, <C>ml.train.succeeded</C>,{" "}
        <C>ml.version.promote</C>, <C>ml.predict_query</C>).
      </P>

      <H2 id="limits">Limits</H2>
      <P>
        Every limit resolves settings row → environment variable → default and is edited under{" "}
        <strong>Admin → Developer runtime</strong>; nothing in the code caps them. A large VM or a
        Kubernetes node pool is allowed to use itself. A value saved there wins over the environment
        variable.
      </P>

      <H3 id="limits-training">Training</H3>
      <Table
        headers={["Setting", "Default", "What it bounds"]}
        rows={[
          [
            <C key="a">ML_TRAIN_MAX_ROWS</C>,
            "2,000,000",
            "Rows one training run reads; larger tables are reservoir-sampled",
          ],
          [
            <C key="b">ML_TRAIN_TIME_BUDGET_MINUTES</C>,
            "30",
            "Wall-clock budget per run, and the most a run may ask for",
          ],
          [<C key="c">ML_TRAIN_MEM_LIMIT_MB</C>, "8192", "Memory ceiling of a training sandbox"],
          [
            <C key="d">ML_MAX_CONCURRENT_TRAININGS_PER_USER</C>,
            "2",
            "Training jobs one user may have live at once",
          ],
          [
            <C key="w">ML_TRAIN_WORKERS</C>,
            "1",
            "Sandboxes a classification or regression search is spread across (see A search across several sandboxes on the Training page)",
          ],
          [<C key="g">ML_TRAIN_GPUS</C>, "0", "GPUs a training sandbox that runs XGBoost asks for"],
          [
            <C key="cv">ML_CV_MIN_HOLDOUT_ROWS</C>,
            "2,000",
            "Holdout rows below which candidates are scored by k-fold cross-validation instead of one split",
          ],
          [
            <C key="pm">ML_PARALLEL_MIN_ROWS</C>,
            "25,000",
            "Fewest rows each worker of a split refit may get; with fewer, the table is sampled down and fitted in one container",
          ],
          [
            <C key="am">ML_ARTIFACT_MAX_MB</C>,
            "512",
            "Largest model a notebook run may save through the app",
          ],
          [
            <C key="im">ML_IMPORT_MAX_MB</C>,
            "500",
            "Largest zipped MLflow model that may be brought in as a version (1 to 4,096)",
          ],
        ]}
      />

      <H3 id="limits-predictions">Predictions and explanations</H3>
      <Table
        headers={["Setting", "Default", "What it bounds"]}
        rows={[
          [<C key="e">ML_PREDICT_MAX_ROWS</C>, "5,000,000", "Rows one batch prediction may score"],
          [
            <C key="f">ML_API_RATE_LIMIT_PER_MIN</C>,
            "60",
            "Calls a minute one ML API key may make",
          ],
          [
            <C key="xr">ML_EXPLAIN_MAX_ROWS</C>,
            "20",
            "Rows of one request that get an explanation; the rest are scored without",
          ],
          [<C key="xk">ML_EXPLAIN_TOP_K</C>, "8", "Features returned for each explained row"],
          [
            <C key="xb">ML_EXPLAIN_BATCH_MAX_ROWS</C>,
            "50,000",
            "Most rows a batch asking for reason codes may have; a larger one is refused before its sandbox starts",
          ],
          [<C key="xbk">ML_EXPLAIN_BATCH_TOP_K</C>, "3", "Reasons written per row of a batch"],
          [
            <C key="xc">ML_EXPLAIN_CHUNK_ROWS</C>,
            "2,000",
            "Rows explained at a time, which bounds the sandbox's memory but not the time taken",
          ],
        ]}
      />

      <H3 id="limits-serving">Serving</H3>
      <Table
        headers={["Setting", "Default", "What it bounds"]}
        rows={[
          [
            <C key="du">ML_MAX_DEPLOYMENTS_PER_USER</C>,
            "2",
            "Warm endpoints one person may hold open",
          ],
          [
            <C key="dt">ML_MAX_DEPLOYMENTS_TOTAL</C>,
            "10",
            "Warm endpoints this instance may hold open",
          ],
          [
            <C key="sm">ML_SERVE_MEM_LIMIT_MB</C>,
            "2048",
            "Memory ceiling of one copy of a deployed model",
          ],
          [
            <C key="sr">ML_SERVE_TARGET_RPM_PER_REPLICA</C>,
            "120",
            "Requests a minute one copy is sized for; a copy is added as soon as the measured rate needs one",
          ],
          [
            <C key="sc">ML_SERVE_SCALE_COOLDOWN_SECONDS</C>,
            "180",
            "How long after the last change, and how long the quietest copy must be idle, before a copy is removed",
          ],
        ]}
      />
      <P>
        <C>ML_SERVING_BACKEND</C> (<C>sandbox</C>, or <C>kserve</C> on Kubernetes) is set in the
        environment only and shown read-only under Admin → Developer runtime: it decides where
        models are deployed, with the cluster&apos;s permissions, so it is set with the cluster
        rather than from a page.
      </P>

      <H3 id="limits-monitoring">Monitoring</H3>
      <Table
        headers={["Setting", "Default", "What it bounds"]}
        rows={[
          [
            <C key="h">ML_DRIFT_ALERT_PSI</C>,
            "0.25",
            "PSI above which a prediction run raises a drift alert",
          ],
          [
            <C key="dr">ML_DECAY_ALERT_RATIO</C>,
            "0.1",
            "How much worse than its validation score a model may do against real outcomes before its owner is told (0.1 is ten per cent)",
          ],
          [
            <C key="fr">ML_FAIRNESS_MIN_RATIO</C>,
            "0.8",
            "Selection-rate ratio against the best-treated group below which a fairness check asks for a review",
          ],
          [
            <C key="es">ML_EVALUATIONS_PER_SWEEP</C>,
            "20",
            "Prediction runs measured against real outcomes in one scheduler pass",
          ],
        ]}
      />

      <H2 id="ml-operations">ML operations</H2>
      <P>
        <strong>Data science → ML operations</strong> is the view across every model and ML pipeline
        you can see. Four counts head it: <strong>Needs a look</strong>,{" "}
        <strong>Running now</strong> (training, imports and ML pipeline runs),{" "}
        <strong>Predicting now</strong> (batch predictions) and <strong>Scheduled</strong>. Below
        them come four lists. Each row opens the model, or the pipeline, on the tab that holds its
        detail. With no model and no ML pipeline yet, the page offers <strong>Train a model</strong>{" "}
        instead.
      </P>
      <H3 id="needs-a-look">What needs a look</H3>
      <P>
        Each item is marked <em>failed</em> or <em>check</em>, says what happened in one line with
        the start of its error, and opens on the tab named below. The list shows at most 30 items.
      </P>
      <Table
        headers={["Item", "When it is listed", "Marked", "Opens on"]}
        rows={[
          [
            "Training failed, Import failed",
            "A training or import job for a model you can see failed in the last seven days.",
            "failed",
            "Jobs",
          ],
          [
            "ML pipeline run failed",
            "A run of one of your ML pipelines failed in the last seven days.",
            "failed",
            "The pipeline",
          ],
          [
            "Batch prediction failed",
            "A batch prediction failed in the last seven days.",
            "failed",
            "Predictions",
          ],
          [
            "Endpoint failed, behind production, rolled back",
            "An endpoint whose copies would not start (failed), one serving an older version than production, or one rolled back to its previous version (check). A stopped endpoint is never listed.",
            "failed or check",
            "Automation",
          ],
          [
            'Schedule "…" failed its last run',
            "A schedule that is turned on ended its last run with an error. A paused one is not listed.",
            "check",
            "Automation",
          ],
          [
            "Production version needs a look",
            "The production version's inputs drifted, its accuracy fell, its live traffic changed, or inputs arrive empty. One item per finding.",
            "check",
            "Accuracy, or Predictions for live traffic and empty inputs",
          ],
        ]}
      />
      <H3 id="ml-operations-lists">Running, coming up and finished</H3>
      <Table
        headers={["List", "What it shows"]}
        rows={[
          [
            "Running now",
            "ML pipeline runs, training, imports and batch predictions in progress, each with when it started. Training says its version, how many workers it is spread over, and in brackets what started it when that was not a person, such as schedule or workflow. A job waiting for room says so, such as a GPU job waiting for a node. The list is left out while nothing runs.",
          ],
          [
            "Coming up",
            "Scheduled retraining and batch predictions, soonest first: the model, the schedule's kind and name, its next run and how its last one went. With none: Nothing is scheduled, and a model's Automation tab is where one is made.",
          ],
          [
            "Recently finished",
            "The last fifteen ML pipeline runs, jobs and batch predictions, newest first, by Model or pipeline, What, Outcome, Took and Finished.",
          ],
        ]}
      />

      <H2 id="operations">Operations</H2>
      <UL>
        <li>
          Training and inference need the notebook runtime services: <C>docker compose up -d</C>.
          The runtime image bakes scikit-learn, LightGBM, XGBoost, statsmodels, DuckDB, pyarrow and
          s3fs; an older image installs them at job start.
        </li>
        <li>
          The sandbox reads Parquet through the egress proxy; its allow-list is brought up to date
          with the lake endpoint automatically before a job starts.
        </li>
        <li>
          <strong>On Kubernetes</strong> training and prediction are batch Jobs in the notebook
          namespace, bounded by its <C>ResourceQuota</C> and <C>LimitRange</C> and scaled by adding
          nodes; the egress ConfigMap must admit the object store. The deployment guide&apos;s{" "}
          <DocLink to="/docs/self-hosting">ML platform on Kubernetes</DocLink> section has the three
          settings that matter.
        </li>
        <li>
          <strong>GPUs:</strong> with <C>ML_TRAIN_GPUS</C> (Admin → Developer runtime → Training
          GPUs) above 0, a classification or regression search adds XGBoost and trains it on the
          GPU. Only the sandbox that runs XGBoost asks for one: imports, forecasts, the other
          candidates and predictions never do. The model is saved to answer on a CPU, so serving
          needs no GPU.
        </li>
        <li>
          The sandbox checks what it was given before reading a row: what <C>nvidia-smi</C> lists,
          then a tiny fit on the GPU, since XGBoost falls back to the CPU with only a warning. The
          log names the GPU; the leaderboard marks the XGBoost row GPU or CPU; the Lineage card says
          which candidate trained on it. When the GPU cannot be used, training still runs on the CPU
          and the version says why.
        </li>
        <li>
          Docker needs the NVIDIA driver and the NVIDIA Container Toolkit on the host. Kubernetes
          needs a GPU node pool with the NVIDIA device plugin, named by{" "}
          <C>NOTEBOOK_K8S_GPU_NODE_SELECTOR</C> and <C>NOTEBOOK_K8S_GPU_TOLERATIONS</C>; a pod
          waiting for a GPU node says so in the job&apos;s log. On EKS the Terraform root makes the
          pool, scaling from zero, with <C>gpu_node_max</C>. Fargate has no GPUs.
        </li>
        <li>
          Artifacts live under <C>ml-artifacts/</C> in the lake bucket. <C>npm run backup</C>{" "}
          mirrors the lake data path; add the artifacts prefix to your object-store backup as well.
          An artifact under a customer&apos;s KMS key restores only where the backup&apos;s identity
          may use that key.
        </li>
      </UL>

      <H2 id="troubleshooting">Troubleshooting</H2>
      <Table
        headers={["Symptom", "Cause and fix"]}
        rows={[
          [
            "Cannot reach the Docker socket-proxy",
            'Read the rest of the message: "start the runtime services" means the proxy is down (docker compose up -d); "did not answer" means the Docker daemon is busy or the proxy wedged — retry, then restart notebook-docker-proxy.',
          ],
          [
            "egress proxy refused the lake endpoint (HTTP 403)",
            "The allow-list is re-applied at job start; if it persists, save the runtime settings under Admin → Developer runtime and check the egress config mount is writable.",
          ],
          [
            "You already have a model called …",
            "Names are unique per user; the wizard defaults to <table> · <target>.",
          ],
          [
            "A target is greyed out",
            "Identifiers, free text and constant columns cannot be predicted; pick another column or prepare the data.",
          ],
          [
            "Every candidate failed",
            "Open the job's logs on the Jobs tab; the first candidate's error is quoted.",
          ],
          [
            "Possible leakage: … on its own predicts …",
            "A feature is the target in disguise or a key the model memorised. Drop it from the features and train a new version; the score will fall to something real.",
          ],
          [
            "Every group is one customer / every anomaly a date",
            "A many-valued category or a time column was selected explicitly and decided the distance. Let the trainer choose the features, or leave that column out.",
          ],
          [
            "Projected values below 0 were floored at 0",
            "The winning method extrapolated a decline past zero; the floor is the honest answer for a total. A longer history or a coarser period usually steadies the trend.",
          ],
        ]}
      />

      <NextPrev current="/docs/ml/operations" />
    </>
  );
}
