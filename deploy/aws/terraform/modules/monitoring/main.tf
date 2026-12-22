# Alarms by e-mail, and one dashboard, from the metrics AWS already keeps for
# these services at no charge: no agent, no Container Insights.
#
# An alarm here means someone has something to do. Nothing in it is in alarm on
# a healthy install at rest: the thresholds follow the database's class, and
# leave room for what was measured on an idle extra small one (100 to 160 MB of
# its 1 GB free, 110 to 141 MB of swap, CPU at 7%).
#
# What reserves room on the hosts is on the dashboard and has no alarm: a small
# install has three quarters of them reserved at rest, by design, and what
# matters is a task that finds no place (hosts-full).

data "aws_region" "this" {}

locals {
  tags = merge(var.tags, { "agentswarms:stack" = var.name })

  # ── The database's class, in figures ──────────────────────────────────────
  # From its name rather than an API call: a class this does not know falls back
  # to 8 GiB, and no plan fails for it.
  db_family = split(".", var.database.class)[1]
  db_size   = split(".", var.database.class)[2]
  burstable = startswith(local.db_family, "t")
  # In units of a "large".
  db_units = (
    local.db_size == "large" ? 1 :
    local.db_size == "xlarge" ? 2 :
    can(regex("^[0-9]+xlarge$", local.db_size)) ? 2 * tonumber(trimsuffix(local.db_size, "xlarge")) : 1
  )
  db_memory_gib = (
    local.db_size == "micro" ? 1 :
    local.db_size == "small" ? 2 :
    local.db_size == "medium" ? 4 :
    local.db_units * (startswith(local.db_family, "r") ? 16 : startswith(local.db_family, "x") ? 32 : 8)
  )
  db_memory = local.db_memory_gib * 1073741824
  # RDS allows one connection per 9,531,392 bytes of what the engine is given,
  # which is less than the class has: about three quarters on the smallest.
  db_connections = min(5000, floor(local.db_memory * 0.75 / 9531392))
  # CPU credits a burstable class earns in an hour.
  db_credits = lookup({ micro = 12, small = 24, medium = 24, large = 36, xlarge = 96, "2xlarge" = 192 }, local.db_size, 24)

  mib = 1048576

  # ── The alarms on one metric ──────────────────────────────────────────────
  db  = { DBInstanceIdentifier = var.database.id }
  alb = { LoadBalancer = var.load_balancer.arn_suffix }

  database_alarms = merge({
    db-memory = {
      namespace = "AWS/RDS", metric = "FreeableMemory", dimensions = local.db
      below     = true, threshold = floor(local.db_memory * 0.075), minutes = 10, statistic = "Average"
      text      = "The database has little memory left. If it stays so, choose a larger db_instance_class."
    }
    db-swap = {
      namespace = "AWS/RDS", metric = "SwapUsage", dimensions = local.db
      below     = false, threshold = min(floor(local.db_memory * 0.2), 512 * local.mib), minutes = 15, statistic = "Average"
      text      = "The database is working from its disk for lack of memory, which slows everything. Choose a larger db_instance_class."
    }
    db-connections = {
      namespace = "AWS/RDS", metric = "DatabaseConnections", dimensions = local.db
      below     = false, threshold = floor(local.db_connections * 0.8), minutes = 10, statistic = "Average"
      text      = "The database is near the most connections its class allows; beyond it, requests fail. Choose a larger db_instance_class."
    }
    db-write-latency = {
      namespace = "AWS/RDS", metric = "WriteLatency", dimensions = local.db
      below     = false, threshold = 0.05, minutes = 10, statistic = "Average"
      text      = "Writing to the database's disk takes over 50 ms. Look for a heavy import, or a disk that needs more throughput."
    }
    }, local.burstable ? {
    # Not CPUCreditBalance: it starts at nothing, so a new install would begin
    # with an alarm. This is what has been spent beyond what the class earns; it
    # is paid back when it is quiet, and billed if a day's worth builds up.
    db-credits = {
      namespace = "AWS/RDS", metric = "CPUSurplusCreditBalance", dimensions = local.db
      below     = false, threshold = 6 * local.db_credits, minutes = 15, statistic = "Average"
      text      = "The database has used six hours more CPU than its burstable class earns. If it goes on, AWS bills the rest: choose a db.m or db.r class."
    }
  } : {})

  edge_alarms = merge({
    # Supabase's answers only. The app's own include turns that wait for a model,
    # where three seconds is no fault.
    slow = {
      namespace  = "AWS/ApplicationELB", metric = "TargetResponseTime"
      dimensions = merge(local.alb, { TargetGroup = var.load_balancer.target_groups.supabase })
      below      = false, threshold = 3, minutes = 10, statistic = "p95"
      text       = "One in twenty requests to Supabase takes over 3 s, so pages load slowly. Look at supabase-cpu and at the database's alarms."
    }
    }, { for name, suffix in var.load_balancer.target_groups : "unhealthy-${name}" => {
      namespace  = "AWS/ApplicationELB", metric = "UnHealthyHostCount"
      dimensions = merge(local.alb, { TargetGroup = suffix })
      # The least in each five minutes: a copy still starting is not a fault.
      below = false, threshold = 0, minutes = 10, statistic = "Minimum"
      text  = "A copy of ${name} has failed its health check for ten minutes. Its log says why."
  } })

  host_alarms = { for name, group in var.hosts : "${name}-hosts-cpu" => {
    namespace = "AWS/EC2", metric = "CPUUtilization", dimensions = { AutoScalingGroupName = group }
    below     = false, threshold = 80, minutes = 15, statistic = "Average"
    text      = "The machines the app runs on are busy. Choose a larger size or instance_type."
  } }

  cluster_alarms = merge([for c in var.cluster == null ? [] : [var.cluster] : merge(
    { for name, s in c.services : "${name}-cpu" => {
      namespace  = "AWS/ECS", metric = "CPUUtilization"
      dimensions = { ClusterName = c.name, ServiceName = name }
      below      = false, threshold = s.cpu, minutes = s.minutes, statistic = "Average"
      text       = "The service ${name} uses over ${s.cpu}% of the CPU reserved for it. Choose a larger size, or give it more in deploy/aws/spec/sizes.json."
    } },
    {
      # Above 100, tasks wait for a host that is not there: the group is at its
      # most, the quota is used up, or AWS has none of the types to give.
      hosts-full = {
        namespace  = "AWS/ECS/ManagedScaling", metric = "CapacityProviderReservation"
        dimensions = { ClusterName = c.name, CapacityProviderName = c.capacity_provider }
        below      = false, threshold = 100, minutes = 15, statistic = "Average"
        text       = "A task has waited 15 minutes for a host with room. Look at the Auto Scaling group's activity: a quota, no capacity, or its largest size reached."
      }
    },
  )]...)

  alarms = merge(local.database_alarms, local.edge_alarms, local.host_alarms, local.cluster_alarms)
}

# ── Where they go ───────────────────────────────────────────────────────────

# Not encrypted with a key of its own: CloudWatch may not publish with AWS's, and
# yours would need a rule for it. A message holds the alarm's name and a figure.
resource "aws_sns_topic" "this" {
  name = "${var.name}-alarms"
  tags = local.tags
}

# AWS sends a link to confirm first. Until it is followed, nothing is sent.
resource "aws_sns_topic_subscription" "email" {
  count     = var.email == null ? 0 : 1
  topic_arn = aws_sns_topic.this.arn
  protocol  = "email"
  endpoint  = var.email
}

# ── The alarms ──────────────────────────────────────────────────────────────

# No metric is no fault: a service at rest answers nobody, and the metrics of an
# install that is stopped (scripts/power.sh) end.
resource "aws_cloudwatch_metric_alarm" "this" {
  for_each            = local.alarms
  alarm_name          = "${var.name}-${each.key}"
  alarm_description   = each.value.text
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  dimensions          = each.value.dimensions
  comparison_operator = each.value.below ? "LessThanThreshold" : "GreaterThanThreshold"
  threshold           = each.value.threshold
  period              = 300
  evaluation_periods  = each.value.minutes / 5
  statistic           = startswith(each.value.statistic, "p") ? null : each.value.statistic
  extended_statistic  = startswith(each.value.statistic, "p") ? each.value.statistic : null
  # A twentieth of a handful of requests is one slow request.
  evaluate_low_sample_count_percentiles = startswith(each.value.statistic, "p") ? "ignore" : null
  treat_missing_data                    = "notBreaching"
  alarm_actions                         = [aws_sns_topic.this.arn]
  tags                                  = local.tags
}

# Requests answered with an error of ours: more than five in five minutes, and
# more than one in a hundred, so that a busy install is held to the same share.
resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name          = "${var.name}-errors"
  alarm_description   = "Over 1% of requests fail with a 5XX answer. The app's log and the load balancer's target health say which."
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.this.arn]
  tags                = local.tags
  metric_query {
    id          = "failing"
    expression  = "IF(FILL(app, 0) + FILL(lb, 0) > 5 AND 100 * (FILL(app, 0) + FILL(lb, 0)) > requests, FILL(app, 0) + FILL(lb, 0), 0)"
    label       = "5XX answers, when over 1%"
    return_data = true
  }
  dynamic "metric_query" {
    for_each = { app = "HTTPCode_Target_5XX_Count", lb = "HTTPCode_ELB_5XX_Count", requests = "RequestCount" }
    content {
      id = metric_query.key
      metric {
        namespace   = "AWS/ApplicationELB"
        metric_name = metric_query.value
        dimensions  = local.alb
        period      = 300
        stat        = "Sum"
      }
    }
  }
}

# Sandboxes are Fargate tasks, and the quota is the account's: at its end the
# next notebook or pipeline does not start.
resource "aws_cloudwatch_metric_alarm" "fargate" {
  count               = var.fargate ? 1 : 0
  alarm_name          = "${var.name}-fargate-quota"
  alarm_description   = "Fargate runs over 80% of the vCPUs this account may use; at 100% no notebook or pipeline starts. Ask for more: Service Quotas, AWS Fargate, On-Demand vCPU resource count."
  comparison_operator = "GreaterThanThreshold"
  threshold           = 80
  evaluation_periods  = 2
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.this.arn]
  tags                = local.tags
  metric_query {
    id          = "used"
    expression  = "100 * vcpus / SERVICE_QUOTA(vcpus)"
    label       = "Percent of the quota"
    return_data = true
  }
  metric_query {
    id = "vcpus"
    metric {
      namespace   = "AWS/Usage"
      metric_name = "ResourceCount"
      dimensions  = { Service = "Fargate", Type = "Resource", Resource = "vCPU", Class = "Standard/OnDemand" }
      period      = 300
      stat        = "Maximum"
    }
  }
}

# ── The dashboard ───────────────────────────────────────────────────────────

locals {
  region = data.aws_region.this.region
  lb     = ["LoadBalancer", var.load_balancer.arn_suffix]
  rds    = ["DBInstanceIdentifier", var.database.id]

  # Each chart: a title and its lines, laid out three to a row below.
  charts = concat(
    [
      {
        title = "Requests, a minute"
        lines = [concat(["AWS/ApplicationELB", "RequestCount"], local.lb, [{ stat = "Sum", label = "requests" }])]
      },
      {
        title = "Time to answer, slowest twentieth (s)"
        lines = [for name, suffix in var.load_balancer.target_groups :
        ["AWS/ApplicationELB", "TargetResponseTime", "TargetGroup", suffix, "LoadBalancer", var.load_balancer.arn_suffix, { stat = "p95", label = name }]]
      },
      {
        title = "Errors (5XX)"
        lines = [
          concat(["AWS/ApplicationELB", "HTTPCode_Target_5XX_Count"], local.lb, [{ stat = "Sum", label = "from the app or Supabase" }]),
          concat(["AWS/ApplicationELB", "HTTPCode_ELB_5XX_Count"], local.lb, [{ stat = "Sum", label = "from the load balancer" }]),
        ]
      },
    ],
    flatten([for c in var.cluster == null ? [] : [var.cluster] : [
      {
        title = "Services: CPU, % of what each reserves"
        lines = [for s in ["web", "supabase", "analytics"] : ["AWS/ECS", "CPUUtilization", "ClusterName", c.name, "ServiceName", s, { label = s }]]
      },
      {
        title = "Services: memory, % of what each may use"
        lines = [for s in ["web", "supabase", "analytics"] : ["AWS/ECS", "MemoryUtilization", "ClusterName", c.name, "ServiceName", s, { label = s }]]
      },
      {
        title = "Hosts: reserved by tasks (%)"
        lines = [for m in ["CPUReservation", "MemoryReservation"] : ["AWS/ECS", m, "ClusterName", c.name, { label = m }]]
      },
    ]]),
    [
      {
        title = "Machines: CPU (%)"
        lines = [for name, group in var.hosts : ["AWS/EC2", "CPUUtilization", "AutoScalingGroupName", group, { label = name }]]
      },
      {
        title = "Database: CPU (%)"
        lines = [concat(["AWS/RDS", "CPUUtilization"], local.rds)]
      },
      {
        title = "Database: connections (about ${local.db_connections} at most)"
        lines = [concat(["AWS/RDS", "DatabaseConnections"], local.rds)]
      },
      {
        title = "Database: memory free, and swap (bytes)"
        lines = [for m in ["FreeableMemory", "SwapUsage"] : concat(["AWS/RDS", m], local.rds)]
      },
      {
        title = "Database: disk latency (s)"
        lines = [for m in ["ReadLatency", "WriteLatency"] : concat(["AWS/RDS", m], local.rds)]
      },
    ],
    local.burstable ? [{
      title = "Database: CPU credits"
      lines = [for m in ["CPUCreditBalance", "CPUSurplusCreditBalance", "CPUSurplusCreditsCharged"] : concat(["AWS/RDS", m], local.rds)]
    }] : [],
    var.fargate ? [{
      title = "Fargate: vCPUs in use (sandboxes)"
      lines = [["AWS/Usage", "ResourceCount", "Service", "Fargate", "Type", "Resource", "Resource", "vCPU", "Class", "Standard/OnDemand", { stat = "Maximum", label = "vCPUs, whole account" }]]
    }] : [],
  )

  widgets = concat(
    [for i, c in local.charts : {
      type = "metric"
      x    = 8 * (i % 3), y = 6 * floor(i / 3), width = 8, height = 6
      properties = {
        title = c.title, region = local.region, view = "timeSeries", period = 60, metrics = c.lines
      }
    }],
    [for group in var.app_log_group == null ? [] : [var.app_log_group] : {
      type = "log"
      x    = 0, y = 6 * ceil(length(local.charts) / 3), width = 24, height = 6
      properties = {
        title  = "What chats cost in models, an hour (USD)"
        region = local.region
        view   = "bar"
        query  = "SOURCE '${group}' | filter @message like /\\[chat-turn\\]/ | parse @message /\"cost_usd\":(?<cost>[0-9.eE-]+)/ | stats sum(cost) as usd by bin(1h)"
      }
    }],
  )
}

resource "aws_cloudwatch_dashboard" "this" {
  dashboard_name = var.name
  dashboard_body = jsonencode({ widgets = local.widgets })
}
