variable "name" {
  description = "Name for everything this creates (and the agentswarms:stack tag). Lowercase letters, digits and hyphens."
  type        = string
  default     = "agentswarms"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,20}$", var.name))
    error_message = "name is 3-21 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "release" {
  description = "The AgentSwarms release to run, e.g. 1.7.0. Upgrading is changing it and applying; rolling back is the previous one."
  type        = string
}

variable "size" {
  description = "dev, xsmall, small, medium or large (deploy/aws/spec/sizes.json). xsmall is the smallest highly available one; for one machine, see the tiny root."
  type        = string
  default     = "dev"
  validation {
    condition     = contains(["dev", "xsmall", "small", "medium", "large"], var.size)
    error_message = "size is dev, xsmall, small, medium or large (tiny is its own root, deploy/aws/terraform/tiny)."
  }
}

variable "admin_email" {
  description = "The first admin, created by the deploy with a confirmed address. The password is admin_password in the secret <name>/app; the budget e-mails go here too."
  type        = string
  default     = null
}

variable "domain_name" {
  description = "Serve on this hostname, with an ACM certificate. Null: CloudFront's *.cloudfront.net name, no domain needed."
  type        = string
  default     = null
}

variable "certificate_arn" {
  type    = string
  default = null
}

variable "route53_zone_id" {
  type    = string
  default = null
}

variable "source_registry" {
  type    = string
  default = "ghcr.io/agentswarms-fyi"
}

variable "architecture" {
  description = "ARM64 (Graviton) or X86_64 nodes."
  type        = string
  default     = "ARM64"
}

variable "instance_type" {
  description = "Override the tier's EC2 instance type, the first choice."
  type        = string
  default     = null
}

variable "instance_type_fallbacks" {
  description = "Instance types the app's nodes may take, in order, when a zone has none of instance_type to give. Null: the next types of the same architecture and vCPUs with at least its memory, those the region has. Some cost more than the first choice (docs/deploy/AWS.md). [] allows none, for the sandboxes' nodes too. Read when the node group is made: an install from an earlier release keeps its one type until the group is replaced."
  type        = list(string)
  default     = null
}

variable "db_instance_class" {
  description = "Override the size's RDS instance class, e.g. db.t4g.small when xsmall's micro database runs short of connections. Changing it on a running install restarts the database (a failover on Multi-AZ)."
  type        = string
  default     = null
}

variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}

variable "single_nat" {
  description = "Override the size: one NAT (gateway or instance) for every AZ."
  type        = bool
  default     = null
}

variable "nat" {
  description = "Override the size: gateway (AWS NAT gateways) or instance (a small NAT instance per AZ that replaces itself; modules/network)."
  type        = string
  default     = null
}

variable "deletion_protection" {
  description = "Protect the database, the load balancer and the secret. Off for a throwaway test, so destroy removes everything."
  type        = bool
  default     = true
}

variable "email_provider" {
  description = "How mail is sent, sign-in mail too: ses (Amazon SES with the app's role), smtp (with smtp), resend (with RESEND_API_KEY in external_secrets) or none. Null keeps what is already set up, and is ses otherwise. A new SES account reaches verified addresses only until AWS grants it production access."
  type        = string
  default     = null
  validation {
    condition     = var.email_provider == null || contains(["ses", "smtp", "resend", "none"], coalesce(var.email_provider, "-"))
    error_message = "email_provider is ses, smtp, resend or none."
  }
}

variable "email_from" {
  description = "The sender, e.g. AgentSwarms <no-reply@example.com>. Null: no-reply@ your domain_name, or admin_email without one."
  type        = string
  default     = null
}

variable "email_identity_exists" {
  description = "This account has already verified the sender in SES in this region (another deployment's, say): use it, and create none."
  type        = bool
  default     = false
}

variable "smtp" {
  description = "An SMTP server for all mail, the app's and sign-in mail, instead of Amazon SES; password_secret_arn is a Secrets Manager secret holding the password as plain text."
  type = object({
    host                = string
    port                = number
    user                = string
    from                = string
    password_secret_arn = string
  })
  default = null
}

variable "app_env" {
  description = "More app settings (see .env.example)."
  type        = map(string)
  default     = {}
}

variable "app_policy_arns" {
  description = "Managed policies for the app's role, e.g. arn:aws:iam::aws:policy/AWSGlueConsoleFullAccess for the Glue catalog connector."
  type        = list(string)
  default     = []
}

variable "monitoring" {
  description = "CloudWatch alarms by e-mail to admin_email (the database, the load balancer, the app's nodes) and one dashboard. AWS mails a link to confirm first. About $4 a month at list price; the first ten alarms and three dashboards of an account are free."
  type        = bool
  default     = true
}

variable "monthly_budget_usd" {
  description = "An AWS Budget with e-mail alerts to admin_email; 0 for none."
  type        = number
  default     = 0
}

variable "tags" {
  type    = map(string)
  default = {}
}

variable "kubernetes_version" {
  description = "EKS Kubernetes version; Cluster Autoscaler's chart (9.59.0, autoscaler 1.35) matches it."
  type        = string
  default     = "1.35"
}

variable "serving_kserve" {
  description = "Serve warm model endpoints on KServe: installs cert-manager and KServe (Standard mode) and turns on the chart's serving.kserve. Predictor pods get their model from the app and hold no IAM role."
  type        = bool
  default     = false
}

variable "api_allowed_cidrs" {
  description = "Who may reach the cluster's API endpoint from the internet (kubectl, Terraform's Helm releases). Narrow it to your own address."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "gpu_node_max" {
  description = "GPU training (R537): the most GPU nodes the cluster autoscaler may run at once. 0 means no GPU pool. The pool scales from zero, so it costs nothing while no training job asks for a GPU. Check the account's \"Running On-Demand G and VT instances\" vCPU quota first: deploy/aws/scripts/gpu-preflight.sh."
  type        = number
  default     = 0
  validation {
    condition     = var.gpu_node_max >= 0 && var.gpu_node_max <= 50
    error_message = "gpu_node_max is between 0 (no GPU pool) and 50."
  }
}

variable "gpu_instance_types" {
  description = "The GPU pool's instance types, every one with the same GPU count. g6.xlarge: 1x NVIDIA L4 (24 GB), 4 vCPU, 16 GiB. g5.xlarge (1x A10G) or g4dn.xlarge (1x T4, the cheapest) also work; x86 only, which is what the pool's NVIDIA AMI is built for."
  type        = list(string)
  default     = ["g6.xlarge"]
  validation {
    condition     = length(var.gpu_instance_types) > 0
    error_message = "Name at least one GPU instance type."
  }
}

variable "gpu_capacity_type" {
  description = "ON_DEMAND, or SPOT for up to ~70% less: a training job whose node is reclaimed fails and is trained again."
  type        = string
  default     = "ON_DEMAND"
  validation {
    condition     = contains(["ON_DEMAND", "SPOT"], var.gpu_capacity_type)
    error_message = "gpu_capacity_type is ON_DEMAND or SPOT."
  }
}

variable "train_gpus" {
  description = "GPUs each training sandbox that runs a GPU candidate asks for (ML_TRAIN_GPUS; Admin -> Developer runtime overrides it). At most the GPUs one node of gpu_instance_types has."
  type        = number
  default     = 1
}

variable "external_secrets" {
  description = "App settings read from Secrets Manager secrets made outside this stack, so a key survives terraform destroy and never enters the state: setting name => ARN of a plain-string secret, e.g. { OPENROUTER_API_KEY = \"arn:aws:secretsmanager:...\" }. Encrypt them with aws/secretsmanager, not this stack's key, which goes with the stack."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for k, v in var.external_secrets : can(regex("^[A-Z][A-Z0-9_]*$", k)) && can(regex("^arn:[a-z-]+:secretsmanager:", v))])
    error_message = "external_secrets maps a setting's name (capitals, digits, underscores) to a Secrets Manager ARN."
  }
}

variable "nat_instance_type" {
  description = "The NAT instances' first choice of type, where the size uses NAT instances. The group takes the next of the same architecture by itself when a zone has none to give (modules/network)."
  type        = string
  default     = "t4g.nano"
}

variable "web_search_region" {
  description = "Where agents' web searches go through Amazon Bedrock AgentCore, with the app's own role and no key: auto is this deployment's region where AWS offers it (us-east-1, us-east-2, us-west-2, eu-west-1, ap-southeast-2, ap-northeast-1) and off elsewhere; off; or a region to use, knowing that searches then leave this one. The first 5,000 searches a month are free, then $7 for 1,000."
  type        = string
  default     = "auto"
  validation {
    condition     = can(regex("^(auto|off|[a-z]{2}(-[a-z]+)+-[0-9])$", var.web_search_region))
    error_message = "web_search_region is auto, off, or an AWS region such as eu-west-1."
  }
}

variable "enable_bedrock" {
  description = "Connect Amazon Bedrock by itself: the app lists the region's models and calls them with its own role, with no key to store. What people use is billed to this account; who may use which model is set in the app, under Admin, IAM. The account must be allowed to call the models (docs/deploy/AWS.md). False for no Bedrock through the role."
  type        = bool
  default     = true
}

variable "bedrock_private_endpoint" {
  description = "Send the model calls to a private address in the VPC that only the app's role may use, about $7.30 a month for each zone in us-east-1. False: they go out through the NAT, over TLS either way."
  type        = bool
  default     = true
}
