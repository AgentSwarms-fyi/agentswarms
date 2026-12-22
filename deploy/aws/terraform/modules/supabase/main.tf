# Supabase's services on ECS, against RDS: GoTrue (auth), PostgREST (rest),
# storage-api (storage, on S3), behind one nginx gateway that strips the
# /auth/v1, /rest/v1 and /storage/v1 prefixes the load balancer cannot.
#
# Two task definitions:
#   deploy   run ONCE per apply, before anything is updated (the run-task
#            Lambda waits for it): db-migrate bootstrap (roles, schemas), then
#            GoTrue and storage-api start and install their own schemas, then
#            db-migrate deploy applies the app's migrations and creates the
#            admin with a confirmed address. The order deploy/ci/rds-like
#            proves.
#   service  GoTrue, PostgREST, storage-api and the gateway, long-running,
#            in one task: they talk over localhost. Optional: on VMs the same
#            services run in Compose instead (create_service = false).
#
# Every database connection is TLS (rds.force_ssl). storage-api checks the
# server's certificate against Amazon's RDS authority, which it is given:
# without it, it refuses the connection. GoTrue and PostgREST take an authority
# only from a file, which their images have no room for here: sslmode=require
# encrypts their connections and does not check whose they are.

locals {
  tags   = merge(var.tags, { "agentswarms:stack" = var.name })
  region = data.aws_region.this.region
  db     = "${var.db_host}:${var.db_port}/postgres?sslmode=require"
  s = { for k in [
    "jwt_secret", "anon_key", "service_role_key", "authenticator_password",
    "auth_admin_password", "storage_admin_password", "admin_password",
    "lakehouse_catalog_password", "saml_private_key", "auth_email_hook_secret",
  ] : k => "${var.secret_arn}:${k}::" }

  log = {
    logDriver = "awslogs"
    options = {
      awslogs-group         = aws_cloudwatch_log_group.this.name
      awslogs-region        = data.aws_region.this.region
      awslogs-stream-prefix = "supabase"
    }
  }

  gotrue_env = concat([
    { name = "GOTRUE_API_HOST", value = "0.0.0.0" },
    { name = "GOTRUE_API_PORT", value = "9999" },
    { name = "API_EXTERNAL_URL", value = "${var.public_url}/auth/v1" },
    { name = "GOTRUE_DB_DRIVER", value = "postgres" },
    { name = "GOTRUE_DB_DATABASE_URL", value = "postgres://supabase_auth_admin@${local.db}" },
    { name = "GOTRUE_SITE_URL", value = var.public_url },
    { name = "GOTRUE_URI_ALLOW_LIST", value = "${var.public_url}/**" },
    { name = "GOTRUE_JWT_AUD", value = "authenticated" },
    { name = "GOTRUE_JWT_DEFAULT_GROUP_NAME", value = "authenticated" },
    { name = "GOTRUE_JWT_ADMIN_ROLES", value = "service_role" },
    { name = "GOTRUE_JWT_EXP", value = "3600" },
    { name = "GOTRUE_EXTERNAL_EMAIL_ENABLED", value = "true" },
    { name = "GOTRUE_MAILER_AUTOCONFIRM", value = tostring(var.mailer_autoconfirm) },
    # A signed-in person changes their password only with the current one
    # (src/lib/accountSecurity.ts); a reset-link session is let through.
    { name = "GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD", value = "true" },
    # Seat licensing: every token passes license_access_token_hook (free for
    # one user; a licence adds more). Migration 20261231000000.
    { name = "GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_ENABLED", value = "true" },
    { name = "GOTRUE_HOOK_CUSTOM_ACCESS_TOKEN_URI", value = "pg-functions://postgres/public/license_access_token_hook" },
    # Single sign-on. It does nothing until a provider is added under Admin ->
    # IAM -> SSO; without it, adding one answers "SAML 2.0 is disabled".
    { name = "GOTRUE_SAML_ENABLED", value = "true" },
    # How long somebody has to sign in at their provider: a first sign-up or a
    # second factor takes longer than Auth's own two minutes.
    { name = "GOTRUE_SAML_RELAY_STATE_VALIDITY_PERIOD", value = "10m" },
    # Its mail goes out with the app's: GoTrue hands each message to it, signed
    # (modules/mail). Over the public address, the only one it takes besides
    # its own machine.
    ], var.mail_by_app ? [
    { name = "GOTRUE_HOOK_SEND_EMAIL_ENABLED", value = "true" },
    { name = "GOTRUE_HOOK_SEND_EMAIL_URI", value = "${var.public_url}/api/auth/send-email" },
  ] : [])
  gotrue_secrets = concat([
    { name = "GOTRUE_JWT_SECRET", valueFrom = local.s.jwt_secret },
    { name = "GOTRUE_SAML_PRIVATE_KEY", valueFrom = local.s.saml_private_key },
    { name = "PGPASSWORD", valueFrom = local.s.auth_admin_password },
  ], var.mail_by_app ? [{ name = "GOTRUE_HOOK_SEND_EMAIL_SECRETS", valueFrom = local.s.auth_email_hook_secret }] : [])

  rest_env = [
    { name = "PGRST_DB_URI", value = "postgres://authenticator@${local.db}" },
    { name = "PGRST_DB_SCHEMAS", value = "public,storage" },
    { name = "PGRST_DB_ANON_ROLE", value = "anon" },
    { name = "PGRST_SERVER_PORT", value = "3000" },
    # /live and /ready, for the gateway's health check (its template).
    { name = "PGRST_ADMIN_SERVER_PORT", value = "3001" },
  ]
  # The long-running PostgREST only: the deploy task's starts before the
  # migrations, so the function is not there yet. It refuses the token of a
  # session that has ended. Migration 20261225000000 sets this in the database
  # on Supabase's own image, which RDS does not let its admin do.
  rest_service_env = concat(local.rest_env, [
    { name = "PGRST_DB_PRE_REQUEST", value = "public.check_request_token" },
  ])
  rest_secrets = [
    { name = "PGRST_JWT_SECRET", valueFrom = local.s.jwt_secret },
    { name = "PGPASSWORD", valueFrom = local.s.authenticator_password },
  ]

  storage_env = [
    { name = "POSTGREST_URL", value = "http://127.0.0.1:3000" },
    { name = "DATABASE_URL", value = "postgres://supabase_storage_admin@${var.db_host}:${var.db_port}/postgres?sslmode=verify-full" },
    { name = "STORAGE_BACKEND", value = "s3" },
    { name = "GLOBAL_S3_BUCKET", value = var.storage_bucket },
    { name = "REGION", value = local.region },
    { name = "TENANT_ID", value = "stub" },
    { name = "FILE_SIZE_LIMIT", value = tostring(var.file_size_limit) },
    { name = "SERVER_PORT", value = "5000" },
    # The authority is given to the process, for every connection it makes: its
    # own DATABASE_SSL_ROOT_CERT is used by some of them only (measured with
    # deploy/ci/rds-like). ECS has no file to mount, so the container writes it.
    { name = "RDS_CA", value = local.rds_ca },
    { name = "NODE_EXTRA_CA_CERTS", value = "/tmp/rds-ca.pem" },
  ]
  # The image's own entrypoint and command, after the authority is in place.
  storage_start = {
    entryPoint = ["/bin/sh", "-c"]
    command    = ["printf '%s\\n' \"$RDS_CA\" > \"$NODE_EXTRA_CA_CERTS\" && exec docker-entrypoint.sh node dist/start/server.js"]
  }
  storage_secrets = [
    { name = "ANON_KEY", valueFrom = local.s.anon_key },
    { name = "SERVICE_KEY", valueFrom = local.s.service_role_key },
    { name = "AUTH_JWT_SECRET", valueFrom = local.s.jwt_secret },
    { name = "PGPASSWORD", valueFrom = local.s.storage_admin_password },
  ]

  health = {
    auth    = { command = ["CMD-SHELL", "wget -q --spider http://127.0.0.1:9999/health || exit 1"], interval = 10, timeout = 5, retries = 6, startPeriod = 60 }
    storage = { command = ["CMD-SHELL", "wget -q --spider http://127.0.0.1:5000/status || exit 1"], interval = 10, timeout = 5, retries = 6, startPeriod = 90 }
  }

  migrate_image = "${var.source_registry}/db-migrate:${var.release}"
  admin_db_url  = "postgres://${var.db_master_username}@${local.db}"
}

data "aws_region" "this" {}

# Amazon's certificate authorities for RDS in this region, public, from where
# AWS publishes them. Read at plan time, so a rotation arrives with an apply.
data "http" "rds_ca" {
  url = "https://truststore.pki.rds.amazonaws.com/${data.aws_region.this.region}/${data.aws_region.this.region}-bundle.pem"
  lifecycle {
    postcondition {
      condition     = self.status_code == 200 && startswith(self.response_body, "-----BEGIN CERTIFICATE-----")
      error_message = "AWS's RDS certificate bundle for ${data.aws_region.this.region} could not be read from ${self.url} (HTTP ${self.status_code})."
    }
  }
}

locals {
  rds_ca = trimspace(data.http.rds_ca.response_body)
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/agentswarms/${var.name}/supabase"
  retention_in_days = var.log_retention_days
  tags              = local.tags
}

# ── Roles ───────────────────────────────────────────────────────────────────

data "aws_iam_policy_document" "assume_tasks" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "execution" {
  name               = "${var.name}-supabase-execution"
  assume_role_policy = data.aws_iam_policy_document.assume_tasks.json
  tags               = local.tags
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "execution_secrets" {
  name = "secrets"
  role = aws_iam_role.execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = [var.secret_arn, var.db_master_secret_arn]
      },
      { Effect = "Allow", Action = ["kms:Decrypt"], Resource = var.kms_key_arn },
    ]
  })
}

# storage-api's own role: the storage bucket and its key, nothing else.
resource "aws_iam_role" "storage" {
  name               = "${var.name}-supabase-storage"
  assume_role_policy = data.aws_iam_policy_document.assume_tasks.json
  tags               = local.tags
}

resource "aws_iam_role_policy" "storage" {
  name = "storage-bucket"
  role = aws_iam_role.storage.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket", "s3:GetBucketLocation"]
        Resource = var.storage_bucket_arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
        Resource = "${var.storage_bucket_arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey"]
        Resource = var.kms_key_arn
      },
    ]
  })
}

# ── Security group ──────────────────────────────────────────────────────────

resource "aws_security_group" "this" {
  name        = "${var.name}-supabase"
  description = "Supabase services: the gateway on 8000 from the load balancer and the app"
  vpc_id      = var.vpc_id
  tags        = merge(local.tags, { Name = "${var.name}-supabase" })
}

resource "aws_vpc_security_group_ingress_rule" "gateway" {
  for_each                     = var.gateway_clients
  security_group_id            = aws_security_group.this.id
  referenced_security_group_id = each.value
  from_port                    = 8000
  to_port                      = 8000
  ip_protocol                  = "tcp"
  description                  = "the gateway, from ${each.key}"
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.this.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
  description       = "RDS, S3, image pulls"
}

# ── The deploy task: bootstrap, schemas, migrations, admin ──────────────────

resource "aws_ecs_task_definition" "deploy" {
  family                   = "${var.name}-deploy"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = "1024"
  memory                   = "2048"
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.storage.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.architecture
  }
  container_definitions = jsonencode([
    {
      name        = "bootstrap"
      image       = local.migrate_image
      essential   = false
      command     = ["bootstrap"]
      environment = [{ name = "DATABASE_URL", value = local.admin_db_url }]
      secrets = [
        { name = "PGPASSWORD", valueFrom = "${var.db_master_secret_arn}:password::" },
        { name = "AUTHENTICATOR_PASSWORD", valueFrom = local.s.authenticator_password },
        { name = "AUTH_ADMIN_PASSWORD", valueFrom = local.s.auth_admin_password },
        { name = "STORAGE_ADMIN_PASSWORD", valueFrom = local.s.storage_admin_password },
        # With it, bootstrap also creates the lakehouse catalog's role and
        # database (db-migrate.sh), which the app is configured to use. The
        # VM and ECS deploys left it out, so their lakehouse had no catalog;
        # the Helm deploy Job always passed it.
        { name = "LAKEHOUSE_CATALOG_PASSWORD", valueFrom = local.s.lakehouse_catalog_password },
      ]
      logConfiguration = local.log
    },
    {
      name             = "auth"
      image            = var.images.gotrue
      essential        = false
      dependsOn        = [{ containerName = "bootstrap", condition = "SUCCESS" }]
      environment      = local.gotrue_env
      secrets          = local.gotrue_secrets
      healthCheck      = local.health.auth
      logConfiguration = local.log
    },
    {
      name             = "rest"
      image            = var.images.postgrest
      essential        = false
      dependsOn        = [{ containerName = "bootstrap", condition = "SUCCESS" }]
      environment      = local.rest_env
      secrets          = local.rest_secrets
      logConfiguration = local.log
    },
    {
      name             = "storage"
      image            = var.images.storage
      essential        = false
      dependsOn        = [{ containerName = "bootstrap", condition = "SUCCESS" }]
      entryPoint       = local.storage_start.entryPoint
      command          = local.storage_start.command
      environment      = local.storage_env
      secrets          = local.storage_secrets
      healthCheck      = local.health.storage
      logConfiguration = local.log
    },
    {
      # The one that decides how the task ends: when it exits, ECS stops the rest.
      name      = "deploy"
      image     = local.migrate_image
      essential = true
      command   = ["deploy"]
      dependsOn = [
        { containerName = "bootstrap", condition = "SUCCESS" },
        { containerName = "auth", condition = "HEALTHY" },
        { containerName = "storage", condition = "HEALTHY" },
      ]
      environment = concat(
        [
          { name = "DATABASE_URL", value = local.admin_db_url },
          { name = "GOTRUE_URL", value = "http://127.0.0.1:9999" },
        ],
        var.admin_email == null ? [] : [{ name = "ADMIN_EMAIL", value = var.admin_email }],
      )
      secrets = concat(
        [
          { name = "PGPASSWORD", valueFrom = "${var.db_master_secret_arn}:password::" },
          { name = "SERVICE_ROLE_KEY", valueFrom = local.s.service_role_key },
        ],
        var.admin_email == null ? [] : [{ name = "ADMIN_PASSWORD", valueFrom = local.s.admin_password }],
      )
      logConfiguration = local.log
    },
  ])
  tags = local.tags
}

# What every task here needs besides its definition: a way out of its security
# group, and the execution role's right to pull its image and read its secrets.
# Nothing else names these, so Terraform made them beside the first task and
# destroyed them while tasks were still stopping.
resource "terraform_data" "tasks_can_run" {
  depends_on = [
    aws_iam_role_policy_attachment.execution,
    aws_iam_role_policy.execution_secrets,
    aws_iam_role_policy.storage,
    aws_vpc_security_group_egress_rule.all,
  ]
}

data "archive_file" "run_task" {
  type        = "zip"
  source_file = "${path.module}/../../../lambda/run-task/run_task.py"
  output_path = "${path.root}/.terraform/run-task.zip"
}

resource "aws_iam_role" "run_task" {
  name = "${var.name}-run-deploy-task"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "lambda.amazonaws.com" } }]
  })
  tags = local.tags
}

resource "aws_cloudwatch_log_group" "run_task" {
  name              = "/aws/lambda/${var.name}-run-deploy-task"
  retention_in_days = 30
  tags              = local.tags
}

resource "aws_iam_role_policy" "run_task" {
  name = "run-deploy-task"
  role = aws_iam_role.run_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Action    = ["ecs:RunTask"]
        Resource  = "${aws_ecs_task_definition.deploy.arn_without_revision}:*"
        Condition = { ArnEquals = { "ecs:cluster" = var.cluster_arn } }
      },
      {
        Effect    = "Allow"
        Action    = ["ecs:DescribeTasks", "ecs:StopTask"]
        Resource  = "*"
        Condition = { ArnEquals = { "ecs:cluster" = var.cluster_arn } }
      },
      { Effect = "Allow", Action = ["ecs:DescribeTaskDefinition"], Resource = "*" },
      {
        Effect   = "Allow"
        Action   = ["iam:PassRole"]
        Resource = [aws_iam_role.execution.arn, aws_iam_role.storage.arn]
      },
      { Effect = "Allow", Action = ["logs:GetLogEvents"], Resource = "${aws_cloudwatch_log_group.this.arn}:*" },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.run_task.arn}:*" },
    ]
  })
}

resource "aws_lambda_function" "run_task" {
  function_name    = "${var.name}-run-deploy-task"
  role             = aws_iam_role.run_task.arn
  runtime          = "python3.13"
  architectures    = ["arm64"]
  handler          = "run_task.handler"
  filename         = data.archive_file.run_task.output_path
  source_code_hash = data.archive_file.run_task.output_base64sha256
  timeout          = 900
  memory_size      = 128
  tags             = local.tags
  depends_on       = [aws_iam_role_policy.run_task, aws_cloudwatch_log_group.run_task]
}

# Once per new deploy task revision (a release, a setting): the services wait
# for it (depends_on in the callers), so they never start on a schema they do
# not know. A failure here fails the apply, with the container's last lines.
resource "aws_lambda_invocation" "deploy" {
  function_name = aws_lambda_function.run_task.function_name
  input = jsonencode({
    cluster         = var.cluster_arn
    task_definition = aws_ecs_task_definition.deploy.arn
    subnets         = var.subnet_ids
    security_groups = [aws_security_group.this.id]
    container       = "deploy"
    timeout_s       = 780
  })
  depends_on = [terraform_data.tasks_can_run]
}

# ── The long-running services ───────────────────────────────────────────────

locals {
  # Its CPU, shared out by what each does: most requests are PostgREST's.
  service_cpu = { for name, eighths in { rest = 3, auth = 2, storage = 2, gateway = 1 } : name => floor(var.service_cpu * eighths / 8) }
}

resource "aws_ecs_task_definition" "service" {
  count                    = var.create_service ? 1 : 0
  family                   = "${var.name}-supabase"
  requires_compatibilities = [var.service_launch == "FARGATE" ? "FARGATE" : "EC2"]
  network_mode             = "awsvpc"
  # On EC2 its CPU is what it is promised, not a ceiling: named here it would be
  # one, and Supabase filled its quarter of a CPU first of everything while its
  # host sat idle. The containers' shares reserve the same and let it use what is
  # free, as the app's own do. Fargate has nothing to spare, and wants it named.
  cpu                = var.service_launch == "FARGATE" ? tostring(var.service_cpu) : null
  memory             = tostring(var.service_memory)
  execution_role_arn = aws_iam_role.execution.arn
  task_role_arn      = aws_iam_role.storage.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = var.architecture
  }
  container_definitions = jsonencode([
    { name = "auth", image = var.images.gotrue, cpu = local.service_cpu.auth, essential = true, environment = local.gotrue_env, secrets = local.gotrue_secrets, healthCheck = local.health.auth, logConfiguration = local.log },
    { name = "rest", image = var.images.postgrest, cpu = local.service_cpu.rest, essential = true, environment = local.rest_service_env, secrets = local.rest_secrets, logConfiguration = local.log },
    { name = "storage", image = var.images.storage, cpu = local.service_cpu.storage, essential = true, entryPoint = local.storage_start.entryPoint, command = local.storage_start.command, environment = local.storage_env, secrets = local.storage_secrets, healthCheck = local.health.storage, logConfiguration = local.log },
    {
      name         = "gateway"
      image        = var.images.nginx
      cpu          = local.service_cpu.gateway
      essential    = true
      portMappings = [{ containerPort = 8000, protocol = "tcp" }]
      # The image renders /etc/nginx/templates at start; ECS has no files to
      # mount, so the rendered configuration arrives in the environment.
      entryPoint = ["/bin/sh", "-c"]
      command    = ["printf '%s' \"$GATEWAY_CONF\" > /etc/nginx/conf.d/default.conf && exec nginx -g 'daemon off;'"]
      environment = [{
        name = "GATEWAY_CONF"
        value = templatefile("${path.module}/../../../../helm/agentswarms/files/supabase-gateway.conf.template", {
          AUTH_UPSTREAM       = "127.0.0.1:9999"
          REST_UPSTREAM       = "127.0.0.1:3000"
          REST_ADMIN_UPSTREAM = "127.0.0.1:3001"
          STORAGE_UPSTREAM    = "127.0.0.1:5000"
        })
      }]
      dependsOn = [
        { containerName = "auth", condition = "HEALTHY" },
        { containerName = "storage", condition = "HEALTHY" },
      ]
      logConfiguration = local.log
    },
  ])
  tags = local.tags
}

resource "aws_service_discovery_service" "this" {
  count = var.create_service ? 1 : 0
  name  = "supabase"
  dns_config {
    namespace_id   = var.namespace_id
    routing_policy = "MULTIVALUE"
    dns_records {
      type = "A"
      ttl  = 10
    }
  }
  health_check_custom_config {}
  # AWS does not answer this block as it was sent, so every later plan would
  # replace the service, which fails while tasks are registered in it.
  lifecycle {
    ignore_changes = [health_check_custom_config]
  }
  tags = local.tags
}

resource "aws_ecs_service" "this" {
  count                              = var.create_service ? 1 : 0
  name                               = "supabase"
  cluster                            = var.cluster_arn
  task_definition                    = aws_ecs_task_definition.service[0].arn
  desired_count                      = var.service_count
  deployment_minimum_healthy_percent = 50
  deployment_maximum_percent         = 200
  health_check_grace_period_seconds  = 120
  dynamic "capacity_provider_strategy" {
    for_each = var.service_launch == "FARGATE" ? [] : [1]
    content {
      capacity_provider = var.service_launch
      weight            = 1
    }
  }
  launch_type = var.service_launch == "FARGATE" ? "FARGATE" : null
  # On EC2 capacity, one task per zone before any zone gets a second, as the
  # app's services: two tasks in one zone made sign-in a single-zone service.
  # Fargate spreads over the subnets' zones itself, and refuses a strategy.
  dynamic "ordered_placement_strategy" {
    for_each = var.service_launch == "FARGATE" ? [] : [1]
    content {
      type  = "spread"
      field = "attribute:ecs.availability-zone"
    }
  }
  network_configuration {
    subnets         = var.subnet_ids
    security_groups = [aws_security_group.this.id]
  }
  load_balancer {
    target_group_arn = var.target_group_arn
    container_name   = "gateway"
    container_port   = 8000
  }
  service_registries {
    registry_arn = aws_service_discovery_service.this[0].arn
  }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  propagate_tags       = "SERVICE"
  tags                 = local.tags
  force_new_deployment = true
  triggers             = var.redeploy == "" ? {} : { redeploy = var.redeploy }
  depends_on           = [aws_lambda_invocation.deploy, terraform_data.tasks_can_run]
}
