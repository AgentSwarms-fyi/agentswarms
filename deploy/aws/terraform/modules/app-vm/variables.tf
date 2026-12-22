variable "name" {
  type = string
}

variable "release" {
  type = string
}

variable "source_registry" {
  type    = string
  default = "ghcr.io/agentswarms-fyi"
}

variable "images" {
  description = "Supabase's service images and the gateway's nginx (as modules/supabase)."
  type = object({
    gotrue    = string
    postgrest = string
    storage   = string
    nginx     = string
  })
}

variable "architecture" {
  type    = string
  default = "ARM64"
}

variable "public_url" {
  type = string
}

variable "public_host" {
  type = string
}

variable "behind_cloudfront" {
  type    = bool
  default = false
}

variable "admin_email" {
  type    = string
  default = null
}

variable "mailer_autoconfirm" {
  type    = bool
  default = false
}

variable "mail_by_app" {
  description = "Hand the sign-in service's mail (confirmations, resets, invitations) to the app, which sends it as its own. False: no such mail is sent."
  type        = bool
  default     = false
}

variable "mail_env" {
  description = "The app's mail settings (modules/mail app_env)."
  type        = map(string)
  default     = {}
}

variable "mail_secrets" {
  description = "App settings read from secrets (modules/mail app_secrets)."
  type        = map(string)
  default     = {}
}

variable "mail_statements" {
  description = "What the instances' role needs to send (modules/mail statements)."
  type        = any
  default     = []
}

variable "vpc_id" {
  type = string
}

variable "subnet_ids" {
  type = list(string)
}

variable "alb_security_group_id" {
  type = string
}

variable "target_group_arns" {
  type = object({ app = string, supabase = string, gateway = string })
}

variable "app_clients" {
  description = "Security groups that reach the app through the internal load balancer: the sandboxes, the egress proxy."
  type        = map(string)
}

variable "db_host" {
  type = string
}

variable "lake_bucket" {
  type = string
}

variable "lake_bucket_arn" {
  type = string
}

variable "storage_bucket" {
  type = string
}

variable "storage_bucket_arn" {
  type = string
}

variable "kms_key_arn" {
  type = string
}

variable "secret_arn" {
  type = string
}

variable "sandbox_env" {
  type = map(string)
}

variable "sandbox_policy_json" {
  type = string
}

variable "extra_env" {
  type    = map(string)
  default = {}
}

variable "extra_app_policy_arns" {
  type    = list(string)
  default = []
}

variable "instance_types" {
  description = "The machines' types, in the order to try them (modules/instance-types)."
  type        = list(string)
  default     = ["r7g.large"]
}

variable "instances" {
  type    = object({ min = number, max = number, desired = number })
  default = { min = 2, max = 4, desired = 2 }
}

variable "workers" {
  description = "Node workers of the app per VM; the vCPUs it may use."
  type        = number
  default     = 2
}

variable "cpu_target" {
  type    = number
  default = 60
}

variable "disk_gb" {
  description = "Root volume: images, and the app's temporary files (lakehouse spills)."
  type        = number
  default     = 60
}

variable "log_retention_days" {
  type    = number
  default = 30
}

variable "tags" {
  type    = map(string)
  default = {}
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

variable "web_search_region" {
  description = "Where the app searches the web through Bedrock AgentCore; empty for not at all (modules/web-search)."
  type        = string
  default     = ""
}

variable "bedrock_env" {
  description = "The app's Bedrock settings (modules/bedrock app_env)."
  type        = map(string)
  default     = {}
}

variable "bedrock_statements" {
  description = "What the app's role needs to use Bedrock (modules/bedrock statements)."
  type        = any
  default     = []
}
