-- R561: a row may point only at what its owner may use.
--
-- These policies asserted that a row is yours (`auth.uid() = user_id`) and
-- never that what it points at is. Any signed-in user may write their own
-- rows straight through the database API, so they could put SOMEONE ELSE'S id
-- in a pointer column, and the server, which reads with the service role,
-- followed it (the same gap 20260813000000 closed for swarm API keys):
--   - mcp_apps.registered_server_id: registering the app overwrote that MCP
--     server (endpoint, token, owner) and unregistering it deleted it;
--   - ml_models.production_version_id: the model scored with another user's
--     trained version, read its metrics and features, and archived it on the
--     next promotion;
--   - ml_model_versions.model_id: a version put under another user's model
--     could be served for it, from an artifact of the writer's choosing;
--   - ml_training_jobs.version_id: a job's status returned another user's
--     version row;
--   - ml_predictions.model_id: predictions put under a model the writer may
--     not use landed in its owner's history;
--   - slack_command_routes.workspace_id: a route in someone else's Slack
--     workspace claimed one of its commands. The app's own save checked the
--     route's target but not its workspace.
-- The server now also filters each of these reads by owner. This holds every
-- write made with a user's token to the same rule; the app's own writes
-- already point only at the writer's rows, and the service role's are checked
-- in code. Only WITH CHECK changes: USING is as it was, so nothing anyone can
-- see or delete changes.

-- Remediation first: a pointer that breaks the rule was written through the
-- hole. A pointer is cleared; a row that exists only to point (a version, a
-- job or a route under someone else's model or workspace) is removed.
DO $$
DECLARE
  n_apps integer;
  n_models integer;
  n_views integer;
  n_versions integer;
  n_jobs integer;
  n_more integer;
  n_routes integer;
BEGIN
  UPDATE public.mcp_apps a SET registered_server_id = NULL
  FROM public.mcp_servers s
  WHERE s.id = a.registered_server_id AND s.user_id IS DISTINCT FROM a.user_id;
  GET DIAGNOSTICS n_apps = ROW_COUNT;

  UPDATE public.ml_models m SET production_version_id = NULL
  FROM public.ml_model_versions v
  WHERE v.id = m.production_version_id AND v.model_id <> m.id;
  GET DIAGNOSTICS n_models = ROW_COUNT;

  UPDATE public.ml_models m SET feature_view_id = NULL
  FROM public.feature_views f
  WHERE f.id = m.feature_view_id AND f.user_id IS DISTINCT FROM m.user_id;
  GET DIAGNOSTICS n_views = ROW_COUNT;

  DELETE FROM public.ml_training_jobs j
  USING public.ml_models m
  WHERE m.id = j.model_id AND m.user_id IS DISTINCT FROM j.user_id;
  GET DIAGNOSTICS n_jobs = ROW_COUNT;

  DELETE FROM public.ml_training_jobs j
  USING public.ml_model_versions v
  WHERE v.id = j.version_id AND v.model_id <> j.model_id;
  GET DIAGNOSTICS n_more = ROW_COUNT;
  n_jobs := n_jobs + n_more;

  DELETE FROM public.ml_model_versions v
  USING public.ml_models m
  WHERE m.id = v.model_id AND m.user_id IS DISTINCT FROM v.user_id;
  GET DIAGNOSTICS n_versions = ROW_COUNT;

  DELETE FROM public.slack_command_routes r
  USING public.slack_workspaces w
  WHERE w.id = r.workspace_id AND w.user_id IS DISTINCT FROM r.user_id;
  GET DIAGNOSTICS n_routes = ROW_COUNT;

  RAISE NOTICE 'pointer remediation: % app pointer(s), % production pointer(s), % feature view pointer(s) cleared; % job(s), % version(s), % route(s) removed',
    n_apps, n_models, n_views, n_jobs, n_versions, n_routes;
END $$;

DROP POLICY IF EXISTS "Users manage own mcp apps" ON public.mcp_apps;
CREATE POLICY "Users manage own mcp apps"
  ON public.mcp_apps FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (
      registered_server_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.mcp_servers s
        WHERE s.id = mcp_apps.registered_server_id AND s.user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Users manage their own ML models" ON public.ml_models;
CREATE POLICY "Users manage their own ML models"
  ON public.ml_models FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (
      production_version_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.ml_model_versions v
        WHERE v.id = ml_models.production_version_id AND v.model_id = ml_models.id
      )
    )
    AND (
      feature_view_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.feature_views f
        WHERE f.id = ml_models.feature_view_id AND f.user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Users manage their own ML model versions" ON public.ml_model_versions;
CREATE POLICY "Users manage their own ML model versions"
  ON public.ml_model_versions FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.ml_models m
      WHERE m.id = ml_model_versions.model_id AND m.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users manage their own ML training jobs" ON public.ml_training_jobs;
CREATE POLICY "Users manage their own ML training jobs"
  ON public.ml_training_jobs FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.ml_models m
      WHERE m.id = ml_training_jobs.model_id AND m.user_id = auth.uid()
    )
    AND (
      version_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.ml_model_versions v
        WHERE v.id = ml_training_jobs.version_id AND v.model_id = ml_training_jobs.model_id
      )
    )
  );

-- A colleague a model is shared with runs predictions with it as their own
-- (20260855000000), so a prediction's model may be owned or shared.
DROP POLICY IF EXISTS "Users manage their own ML predictions" ON public.ml_predictions;
CREATE POLICY "Users manage their own ML predictions"
  ON public.ml_predictions FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND (
      EXISTS (
        SELECT 1 FROM public.ml_models m
        WHERE m.id = ml_predictions.model_id AND m.user_id = auth.uid()
      )
      OR public.has_resource_access('ml_model', ml_predictions.model_id, auth.uid())
    )
    AND (
      version_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.ml_model_versions v
        WHERE v.id = ml_predictions.version_id AND v.model_id = ml_predictions.model_id
      )
    )
  );

DROP POLICY IF EXISTS "Users manage own slack command routes" ON public.slack_command_routes;
CREATE POLICY "Users manage own slack command routes"
  ON public.slack_command_routes FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1 FROM public.slack_workspaces w
      WHERE w.id = slack_command_routes.workspace_id AND w.user_id = auth.uid()
    )
    AND (
      (target_type = 'agent' AND EXISTS (
        SELECT 1 FROM public.agents a
        WHERE a.id = slack_command_routes.target_id AND a.user_id = auth.uid()
      ))
      OR (target_type = 'analyst' AND EXISTS (
        SELECT 1 FROM public.ai_analysts x
        WHERE x.id = slack_command_routes.target_id AND x.user_id = auth.uid()
      ))
    )
  );
