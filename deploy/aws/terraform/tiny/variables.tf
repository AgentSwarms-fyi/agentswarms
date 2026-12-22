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
  description = "The AgentSwarms release to run, e.g. 1.7.0. Upgrading is changing it and applying: the machine snapshots its data disk, then reruns the installer."
  type        = string
  validation {
    condition     = can(regex("^[0-9]+\\.[0-9]+\\.[0-9]+(-[0-9A-Za-z.]+)?$", var.release))
    error_message = "release is a version such as 1.7.0."
  }
}

variable "admin_email" {
  description = "The first admin, created by the install with a confirmed address. The password is in the secret <name>/admin-password; the budget e-mails and Let's Encrypt's notices go here too."
  type        = string
}

variable "domain_name" {
  description = "Serve on this hostname, with a certificate Caddy gets from Let's Encrypt. Point it at the machine's address (output public_ip) or give route53_zone_id. Null: CloudFront's *.cloudfront.net name, no domain needed."
  type        = string
  default     = null
}

variable "route53_zone_id" {
  description = "A Route 53 hosted zone holding domain_name: the A record is made for you."
  type        = string
  default     = null
}

variable "instance_type" {
  description = "Override the size's instance type (deploy/aws/spec/sizes.json, tiny). 16 GB is what every service, Supabase and a code sandbox or two need; a g in the family (t4g, m7g) is Graviton."
  type        = string
  default     = null
}

variable "data_gb" {
  description = "Override the data disk's size in GB. It holds the database, the lake, every image and every container; it can grow later (resize the volume, then xfs_growfs /opt/agentswarms)."
  type        = number
  default     = null
}

variable "data_snapshot_id" {
  description = "Build the data disk from this snapshot: a restore, as a new install (a new name, or after destroying the old one), in any zone of the region. The machine finds the install on it and starts it; the admin's password stays what it was."
  type        = string
  default     = null
}

variable "snapshot_days" {
  description = "Override how many daily snapshots of the data disk to keep."
  type        = number
  default     = null
}

variable "snapshot_time_utc" {
  description = "When the daily snapshot starts, HH:MM in UTC."
  type        = string
  default     = "03:00"
}

variable "availability_zone" {
  description = "The zone to run in; null takes the region's first."
  type        = string
  default     = null
}

variable "vpc_cidr" {
  type    = string
  default = "10.42.0.0/16"
}

variable "source_registry" {
  description = "Where the release's images come from (AGENTSWARMS_REGISTRY)."
  type        = string
  default     = "ghcr.io/agentswarms-fyi"
}

variable "repository" {
  description = "The git repository the installer is checked out from, at the tag v<release>."
  type        = string
  default     = "https://github.com/AgentSwarms-fyi/agentswarms.git"
}

variable "app_env" {
  description = "More app settings (see .env.example). Changing them and applying restarts what they change."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for k in keys(var.app_env) : can(regex("^[A-Z][A-Z0-9_]*$", k))])
    error_message = "app_env keys are setting names such as LAKEHOUSE_MEMORY_LIMIT."
  }
  validation {
    condition     = alltrue([for v in values(var.app_env) : !can(regex("[\"\\n]", v))])
    error_message = "app_env values cannot contain a double quote or a line break."
  }
}

variable "enable_bedrock" {
  description = "Connect Amazon Bedrock from the start: the app gets short-lived keys to a role that may call this region's models and nothing else, and none are stored. What people use is billed to this account. On by default; false takes the role away and turns the connection off. Off by itself where app_env has an AWS_ACCESS_KEY_ID."
  type        = bool
  default     = true
}

variable "monthly_budget_usd" {
  description = "An AWS Budget with e-mail alerts to admin_email; 0 for none."
  type        = number
  default     = 0
}

variable "deletion_protection" {
  description = "Keep the machine from being terminated, keep a final snapshot of the data disk when it is destroyed, and keep the admin password's secret for 30 days. false for a test you will destroy."
  type        = bool
  default     = true
}

variable "tags" {
  type    = map(string)
  default = {}
}
