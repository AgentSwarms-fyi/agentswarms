# AgentSwarms on one machine: the smallest AWS install, for a team of a few.
# One EC2 instance runs everything the self-hosted installer runs on a laptop
# or a single VM (Supabase, every AgentSwarms service, the code sandboxes),
# from the release's published images, with Caddy in front for HTTPS. See
# docs/deploy/AWS.md, "Tiny: one machine".
#
#   terraform init
#   terraform apply -var admin_email=you@example.com -var release=1.7.0
#
# Not highly available: if the machine fails, EC2 restarts it on new hardware
# with the same disks (minutes); if its availability zone fails, it is down
# until the zone is back or a snapshot is restored in another. Daily snapshots
# of the data disk are the backups. The sizes that survive losing a machine or
# a zone are xsmall and up, on the ecs, vm and eks roots.
#
# Changing `release` and applying upgrades it: Session Manager runs the
# installer again on the machine, after a snapshot. Changing `app_env` applies
# the settings the same way.
#
# Amazon Bedrock is connected from the start, with a role that may do nothing
# else (enable_bedrock).

locals {
  tier          = jsondecode(file("${path.module}/../../spec/sizes.json")).tiers.tiny
  name          = var.name
  instance_type = coalesce(var.instance_type, local.tier.machine.instance_type)
  data_gb       = coalesce(var.data_gb, local.tier.machine.data_gb)
  snapshot_days = coalesce(var.snapshot_days, local.tier.machine.snapshot_days)
  arm           = can(regex("^[a-z]+[0-9]+g[a-z]*\\.", local.instance_type))
  use_domain    = var.domain_name != null
  host          = local.use_domain ? var.domain_name : aws_cloudfront_distribution.this[0].domain_name
  public_url    = "https://${local.host}"
  tags          = merge(var.tags, { "agentswarms:stack" = var.name, "agentswarms:target" = "tiny" })

  # What the install sets in the app's .env, then app_env on top. The setting for
  # Bedrock is there when it is off too: the machine keeps a line it is not told
  # to change.
  settings = merge(
    { AWS_REGION = var.region, BEDROCK_USE_APP_ROLE = "" },
    module.bedrock.app_env,
    {
      # Behind Caddy, or CloudFront then Caddy: the client's address is that
      # many hops back in X-Forwarded-For.
      TRUSTED_PROXY_HOPS = local.use_domain ? "1" : "2"
      # CloudFront waits at most 60 s for a response's first byte (R481).
      EARLY_HEADERS_AFTER_MS = local.use_domain ? "" : "45000"
      NOTEBOOK_GATEWAY_URL   = "wss://${local.host}/nbgw"
      AGENTSWARMS_REGISTRY   = var.source_registry
      # Two web workers and a training sandbox of at most 4 GB leave room for
      # everything else on 16 GB.
      WEB_CONCURRENCY       = "2"
      ML_TRAIN_MEM_LIMIT_MB = "4096"
    },
    var.app_env,
  )
  settings_b64 = base64encode(join("\n", [for k, v in local.settings : "${k}=${v}"]))

  # Caddy routes the one address: Supabase's API to its gateway, the notebook
  # gateway's websocket to it, everything else to the app. Behind CloudFront
  # it answers only requests that carry CloudFront's secret header.
  caddy_routes = <<-EOT
    (routes) {
    	@supabase path /auth/v1/* /rest/v1/* /storage/v1/* /realtime/v1/*
    	handle @supabase {
    		reverse_proxy 127.0.0.1:8000 {
    			header_up X-Forwarded-Proto https
    		}
    	}
    	@nbgw path /nbgw /nbgw/*
    	handle @nbgw {
    		reverse_proxy 127.0.0.1:8090
    	}
    	handle {
    		reverse_proxy 127.0.0.1:8080 {
    			header_up X-Forwarded-Proto https
    			flush_interval -1
    		}
    	}
    }
  EOT
  caddyfile = local.use_domain ? join("\n", [
    "{\n\temail ${var.admin_email}\n}",
    local.caddy_routes,
    "${var.domain_name} {\n\timport routes\n}",
    ]) : join("\n", [
    # Only CloudFront reaches port 80 (the security group, and the header
    # below), so the client's address it forwards can be trusted: Caddy adds
    # CloudFront's to it rather than replacing it.
    "{\n\tauto_https off\n\tservers {\n\t\ttrusted_proxies static 0.0.0.0/0 ::/0\n\t}\n}",
    local.caddy_routes,
    ":80 {\n\t@direct not header X-Origin-Verify ${random_password.origin_header[0].result}\n\trespond @direct 403\n\timport routes\n}",
  ])

  converge = templatefile("${path.module}/converge.sh.tftpl", {
    name             = local.name
    region           = var.region
    repository       = var.repository
    volume_id        = aws_ebs_volume.data.id
    admin_email      = var.admin_email
    admin_secret_arn = aws_secretsmanager_secret.admin.arn
    public_url       = local.public_url
    bedrock_role_arn = module.bedrock.enabled ? aws_iam_role.bedrock[0].arn : ""
    bedrock_server   = filebase64("${path.module}/bedrock_credentials.py")
  })

  boot = templatefile("${path.module}/boot.sh.tftpl", {
    volume_serial         = replace(aws_ebs_volume.data.id, "-", "")
    compose_version       = "v5.8.0"
    compose_sha256_arm64  = "1a9c918b2fb49b9c87f0018c64b5abd0d30715155e98dc939779fbaee6c414d3"
    compose_sha256_x86_64 = "b8840f5008c447f41fce0a57ae3adeab42c89b1eb6e6012524bcabbfb4ffbaf6"
    caddy_image           = "caddy:2.11.9-alpine"
    caddyfile             = local.caddyfile
    release               = var.release
    settings              = local.settings_b64
    converge              = local.converge
  })
}

data "aws_partition" "this" {}

# Bedrock with a role of the app's own, unless enable_bedrock is false. Keys of
# your own among the settings come first in the app, and may not be allowed
# Bedrock: with them there, it is yours to turn on.
module "bedrock" {
  source           = "../modules/bedrock"
  enabled          = var.enable_bedrock && !contains(keys(var.app_env), "AWS_ACCESS_KEY_ID")
  private_endpoint = false
  region           = var.region
  app_env          = var.app_env
}

data "aws_availability_zones" "available" {
  state = "available"
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

data "aws_ssm_parameter" "ami" {
  name = local.arm ? "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64" : "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

# ── Network: one public subnet ──────────────────────────────────────────────

resource "aws_vpc" "this" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = merge(local.tags, { Name = local.name })
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = merge(local.tags, { Name = local.name })
}

resource "aws_subnet" "this" {
  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(var.vpc_cidr, 8, 0)
  availability_zone = coalesce(var.availability_zone, data.aws_availability_zones.available.names[0])
  tags              = merge(local.tags, { Name = "${local.name}-public" })
}

resource "aws_route_table" "this" {
  vpc_id = aws_vpc.this.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }
  tags = merge(local.tags, { Name = local.name })
}

resource "aws_route_table_association" "this" {
  subnet_id      = aws_subnet.this.id
  route_table_id = aws_route_table.this.id
}

# No SSH: Session Manager reaches the machine through its agent.
data "aws_ec2_managed_prefix_list" "cloudfront" {
  count = local.use_domain ? 0 : 1
  name  = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "this" {
  name        = local.name
  description = "AgentSwarms on one machine: HTTP and HTTPS in, anything out"
  vpc_id      = aws_vpc.this.id
  dynamic "ingress" {
    # With a domain: Caddy answers the world on 80 (Lets Encrypt, redirects) and 443.
    for_each = local.use_domain ? [80, 443] : []
    content {
      description = "HTTP and HTTPS"
      from_port   = ingress.value
      to_port     = ingress.value
      protocol    = "tcp"
      cidr_blocks = ["0.0.0.0/0"]
    }
  }
  dynamic "ingress" {
    # Without one: only CloudFront, on 80.
    for_each = local.use_domain ? [] : [80]
    content {
      description     = "HTTP from CloudFront"
      from_port       = 80
      to_port         = 80
      protocol        = "tcp"
      prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront[0].id]
    }
  }
  egress {
    description = "Out to the internet"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = local.tags
}

resource "aws_eip" "this" {
  domain = "vpc"
  tags   = merge(local.tags, { Name = local.name })
}

# ── The first admin's password ──────────────────────────────────────────────
# The machine makes it at install and puts it here; Terraform never holds it.

resource "aws_secretsmanager_secret" "admin" {
  name                    = "${local.name}/admin-password"
  description             = "The first AgentSwarms admin's password, set by the install."
  recovery_window_in_days = var.deletion_protection ? 30 : 0
  tags                    = local.tags
}

# ── The machine ─────────────────────────────────────────────────────────────

resource "aws_iam_role" "this" {
  name = local.name
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ec2.amazonaws.com" } }]
  })
  tags = local.tags
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.this.name
  policy_arn = "arn:${data.aws_partition.this.partition}:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

# What the install itself does: set the admin's password, and snapshot the
# data disk before an upgrade. The containers cannot use this role: the
# instance metadata answers one network hop only, and theirs is two. The app
# is handed keys to the Bedrock role instead (bedrock_credentials.py).
resource "aws_iam_role_policy" "this" {
  name = "install"
  role = aws_iam_role.this.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:PutSecretValue"]
        Resource = aws_secretsmanager_secret.admin.arn
      },
      {
        Effect   = "Allow"
        Action   = ["ec2:CreateSnapshot"]
        Resource = [aws_ebs_volume.data.arn, "arn:${data.aws_partition.this.partition}:ec2:${var.region}::snapshot/*"]
      },
      {
        Effect    = "Allow"
        Action    = ["ec2:CreateTags"]
        Resource  = "arn:${data.aws_partition.this.partition}:ec2:${var.region}::snapshot/*"
        Condition = { StringEquals = { "ec2:CreateAction" = "CreateSnapshot" } }
      },
    ]
  })
}

resource "aws_iam_role" "bedrock" {
  count = module.bedrock.enabled ? 1 : 0
  name  = "${local.name}-bedrock"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { AWS = aws_iam_role.this.arn } }]
  })
  tags = local.tags
}

resource "aws_iam_role_policy" "bedrock" {
  count  = module.bedrock.enabled ? 1 : 0
  name   = "bedrock"
  role   = aws_iam_role.bedrock[0].id
  policy = jsonencode({ Version = "2012-10-17", Statement = module.bedrock.statements })
}

resource "aws_iam_instance_profile" "this" {
  name = local.name
  role = aws_iam_role.this.name
  tags = local.tags
}

# Everything that matters lives on this disk, not on the instance's own:
# replacing the instance keeps it, and the daily snapshots are of it.
resource "aws_ebs_volume" "data" {
  availability_zone = aws_subnet.this.availability_zone
  size              = local.data_gb
  snapshot_id       = var.data_snapshot_id
  type              = "gp3"
  encrypted         = true
  final_snapshot    = var.deletion_protection
  tags = merge(local.tags, {
    Name                   = "${local.name}-data"
    "agentswarms:snapshot" = local.name
  })
}

resource "aws_instance" "this" {
  ami                    = data.aws_ssm_parameter.ami.value
  instance_type          = local.instance_type
  subnet_id              = aws_subnet.this.id
  vpc_security_group_ids = [aws_security_group.this.id]
  iam_instance_profile   = aws_iam_instance_profile.this.name
  user_data_base64       = base64gzip(local.boot)
  # One hop: the host's own tools reach the instance metadata; containers,
  # a hop further away, do not.
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }
  root_block_device {
    volume_size = 30
    volume_type = "gp3"
    encrypted   = true
  }
  # On a hardware fault EC2 moves it to healthy hardware, disks and address kept.
  maintenance_options {
    auto_recovery = "default"
  }
  disable_api_termination = var.deletion_protection
  tags                    = merge(local.tags, { Name = local.name })
  # A newer Amazon Linux image, or a change to the first-boot script, must not
  # replace a running install: upgrades go through agentswarms-converge.
  lifecycle {
    ignore_changes = [ami, user_data_base64]
  }
}

resource "aws_volume_attachment" "data" {
  device_name                    = "/dev/sdf"
  volume_id                      = aws_ebs_volume.data.id
  instance_id                    = aws_instance.this.id
  stop_instance_before_detaching = true
}

resource "aws_eip_association" "this" {
  instance_id   = aws_instance.this.id
  allocation_id = aws_eip.this.id
}

# ── Upgrades and settings, through Session Manager ──────────────────────────
# The association runs when it is created and whenever its parameters change:
# a new `release` or new `app_env`. On the first boot the install is already
# running, and this one says so and stops.
#
# It brings agentswarms-converge itself too: the machine has the one of its first
# boot, which knows nothing of what later releases of this add. Written beside
# the old one and moved over it, so a run in progress keeps reading its own.

resource "aws_ssm_document" "converge" {
  name          = "${local.name}-converge"
  document_type = "Command"
  content = jsonencode({
    schemaVersion = "2.2"
    description   = "Bring AgentSwarms on this machine to a release and its settings."
    parameters = {
      Release = {
        type           = "String"
        description    = "The release, such as 1.7.0."
        allowedPattern = "^[0-9]+\\.[0-9]+\\.[0-9]+(-[0-9A-Za-z.]+)?$"
      }
      Settings = {
        type           = "String"
        description    = "The app settings, base64 of KEY=value lines."
        default        = ""
        allowedPattern = "^[A-Za-z0-9+/=]*$"
      }
    }
    mainSteps = [{
      action = "aws:runShellScript"
      name   = "converge"
      inputs = {
        timeoutSeconds = "3600"
        runCommand = [
          "C=/opt/agentswarms/bin/agentswarms-converge",
          "if [ ! -x $C ]; then echo 'The first boot is still installing; it installs this release.'; exit 0; fi",
          "echo '${base64encode(local.converge)}' | base64 -d >$C.new && chmod 0755 $C.new && mv $C.new $C || exit 1",
          "$C '{{ Release }}' '{{ Settings }}'",
        ]
      }
    }]
  })
  tags = local.tags
}

resource "aws_ssm_association" "converge" {
  name             = aws_ssm_document.converge.name
  association_name = "${local.name}-converge"
  targets {
    key    = "InstanceIds"
    values = [aws_instance.this.id]
  }
  parameters = {
    Release  = var.release
    Settings = local.settings_b64
  }
  depends_on = [aws_iam_role_policy_attachment.ssm]
}

# ── Daily snapshots of the data disk ────────────────────────────────────────

resource "aws_iam_role" "snapshots" {
  name = "${local.name}-snapshots"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "dlm.amazonaws.com" } }]
  })
  tags = local.tags
}

resource "aws_iam_role_policy_attachment" "snapshots" {
  role       = aws_iam_role.snapshots.name
  policy_arn = "arn:${data.aws_partition.this.partition}:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole"
}

resource "aws_dlm_lifecycle_policy" "this" {
  # Letters, digits, spaces, hyphens and underscores only: DLM refuses a
  # colon (found rehearsing on AWS Emulator).
  description        = "${local.name} daily snapshots of the data disk"
  execution_role_arn = aws_iam_role.snapshots.arn
  state              = "ENABLED"
  policy_details {
    resource_types = ["VOLUME"]
    target_tags    = { "agentswarms:snapshot" = local.name }
    schedule {
      name = "daily"
      create_rule {
        interval      = 24
        interval_unit = "HOURS"
        times         = [var.snapshot_time_utc]
      }
      retain_rule {
        count = local.snapshot_days
      }
      copy_tags = true
      tags_to_add = {
        "agentswarms:stack" = local.name
      }
    }
  }
  tags = local.tags
}

# ── HTTPS ───────────────────────────────────────────────────────────────────
# With a domain, Caddy gets a certificate from Let's Encrypt itself (point the
# name at the machine's address first, or give route53_zone_id). Without one,
# CloudFront serves https://<id>.cloudfront.net and passes on to port 80.

resource "aws_route53_record" "this" {
  count   = local.use_domain && var.route53_zone_id != null ? 1 : 0
  zone_id = var.route53_zone_id
  name    = var.domain_name
  type    = "A"
  ttl     = 300
  records = [aws_eip.this.public_ip]
}

resource "random_password" "origin_header" {
  count   = local.use_domain ? 0 : 1
  length  = 32
  special = false
}

data "aws_cloudfront_cache_policy" "disabled" {
  count = local.use_domain ? 0 : 1
  name  = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "all_viewer" {
  count = local.use_domain ? 0 : 1
  name  = "Managed-AllViewer"
}

resource "aws_cloudfront_distribution" "this" {
  count           = local.use_domain ? 0 : 1
  enabled         = true
  comment         = "AgentSwarms ${local.name}"
  is_ipv6_enabled = true
  price_class     = "PriceClass_100"
  http_version    = "http2and3"

  origin {
    origin_id   = "machine"
    domain_name = aws_eip.this.public_dns
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
      # 60 s is CloudFront's ceiling without a quota increase; the app sends a
      # response's headers before a long chat turn's tool rounds (R481).
      origin_read_timeout      = 60
      origin_keepalive_timeout = 60
    }
    custom_header {
      name  = "X-Origin-Verify"
      value = random_password.origin_header[0].result
    }
  }

  default_cache_behavior {
    target_origin_id         = "machine"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled[0].id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer[0].id
    compress                 = true
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = local.tags
}

# ── A monthly budget ────────────────────────────────────────────────────────
# Account-wide, with an e-mail at 80% spent and at 100% forecast (as on the
# other roots: a budget on this stack's tag sees nothing until the tag is
# activated in Billing).

resource "aws_budgets_budget" "this" {
  count        = var.monthly_budget_usd > 0 ? 1 : 0
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.admin_email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.admin_email]
  }
}
