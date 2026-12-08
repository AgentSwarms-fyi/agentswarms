-- R653: SPARK_PROVIDER in the server's environment now applies until a choice
-- is saved under Admin -> Developer runtime.
--
-- The settings row is created by the first runtime migration, and
-- spark_provider was added to it as NOT NULL DEFAULT 'static'. The app reads
-- `spark_provider ?? SPARK_PROVIDER ?? 'static'`, so the variable was never
-- reached: scripts/setup-k8s.sh sets SPARK_PROVIDER=k8s, and its installs ran
-- the shared-endpoint provider with no endpoint, where the engine picker says
-- Spark is unavailable.
--
-- NULL now means "not chosen on the page", as it already does for the Spark
-- sizes beside it. A row still at 'static' with no Spark Connect URL saved
-- beside it is cleared: a shared endpoint with no address of its own could
-- only have worked through SPARK_CONNECT_URL, and there SPARK_PROVIDER decides
-- the same way (static on Docker Compose, where .env.example sets it). A row
-- that chose Kubernetes, or saved an endpoint, keeps its choice.
--
-- Additive for the release before: it reads a NULL as the environment's value,
-- then 'static', and the check below allows NULL.

ALTER TABLE public.notebook_runtime_settings
  ALTER COLUMN spark_provider DROP NOT NULL,
  ALTER COLUMN spark_provider DROP DEFAULT;

UPDATE public.notebook_runtime_settings
SET spark_provider = NULL
WHERE spark_provider = 'static'
  AND coalesce(btrim(spark_connect_url), '') = '';

COMMENT ON COLUMN public.notebook_runtime_settings.spark_provider IS
  'Where a Spark-engine run''s cluster comes from: static (a shared endpoint) or k8s (one per run). NULL = not chosen in Admin: SPARK_PROVIDER decides, then static.';
