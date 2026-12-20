# How the deployment sends mail: Amazon SES with the app's own role unless told
# otherwise, so no password is made or stored. One choice covers everything: the
# app's own messages, and the sign-in service's (confirmations, resets,
# invitations), which hands them to the app (GoTrue's Send Email hook).
#
# With a domain the sender is no-reply@<domain>, and SES is asked to verify that
# domain by DKIM; given its Route 53 zone, the records are made here. Without
# one the sender is the administrator's own address, which SES verifies by
# mailing it a link.
#
# A new SES account is in its sandbox and delivers to verified addresses only.
# Leaving it is a request to AWS that Terraform cannot make (docs/deploy/AWS.md).

variable "provider_name" {
  description = "ses, resend, smtp or none; null keeps the way already set up (smtp, or RESEND_API_KEY or SMTP_HOST among the app's settings), and is ses otherwise."
  type        = string
  default     = null
}

variable "from" {
  description = "The sender, as 'AgentSwarms <no-reply@example.com>'; null makes it from the domain or the administrator's address."
  type        = string
  default     = null
}

variable "settings" {
  description = "The app settings this deployment already names (app_env, and external_secrets by name)."
  type        = map(string)
  default     = {}
}

variable "domain_name" {
  type    = string
  default = null
}

variable "route53_zone_id" {
  type    = string
  default = null
}

variable "admin_email" {
  type    = string
  default = null
}

variable "region" {
  type = string
}

variable "make_identity" {
  description = "Ask SES to verify the sender. Off where this account already has the identity."
  type        = bool
  default     = true
}

variable "smtp" {
  type = object({
    host                = string
    port                = number
    user                = string
    from                = string
    password_secret_arn = string
  })
  default = null
}

variable "tags" {
  type    = map(string)
  default = {}
}

data "aws_caller_identity" "this" {}

locals {
  # An upgrade changes nobody's way of sending: what is set up already stays.
  found = (
    var.smtp != null || contains(keys(var.settings), "SMTP_HOST") ? "smtp" :
    contains(keys(var.settings), "RESEND_API_KEY") ? "resend" :
    var.from != null || var.domain_name != null || var.admin_email != null ? "ses" : "none"
  )
  provider = coalesce(var.provider_name, lookup(var.settings, "EMAIL_PROVIDER", null), local.found)
  from = try(coalesce(
    var.from,
    lookup(var.settings, "EMAIL_FROM", null),
    local.provider == "smtp" && var.smtp != null ? "AgentSwarms <${var.smtp.from}>" : null,
    var.domain_name != null ? "AgentSwarms <no-reply@${var.domain_name}>" : null,
    var.admin_email != null ? "AgentSwarms <${var.admin_email}>" : null,
  ), "")
  # The address inside the brackets, and its domain.
  address = trimspace(try(regex("<([^>]+)>", local.from)[0], local.from))
  # The administrator's own address is verified by itself; any other by its domain.
  identity = lower(local.address) == lower(coalesce(var.admin_email, "-")) ? local.address : try(split("@", local.address)[1], "")
  ses      = local.provider == "ses"
  by_dkim  = local.ses && var.make_identity && !strcontains(local.identity, "@")
}

resource "aws_sesv2_email_identity" "this" {
  count          = local.ses && var.make_identity ? 1 : 0
  email_identity = local.identity
  tags           = var.tags
  lifecycle {
    precondition {
      condition     = local.identity != ""
      error_message = "Amazon SES needs an address to send from: set email_from, domain_name or admin_email, or email_provider = \"none\"."
    }
  }
}

resource "aws_route53_record" "dkim" {
  # Three records always; their names are known only once SES has answered.
  count   = local.by_dkim && var.route53_zone_id != null ? 3 : 0
  zone_id = var.route53_zone_id
  name    = "${aws_sesv2_email_identity.this[0].dkim_signing_attributes[0].tokens[count.index]}._domainkey.${local.identity}"
  type    = "CNAME"
  ttl     = 600
  records = ["${aws_sesv2_email_identity.this[0].dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

output "enabled" {
  description = "Whether sign-in mail is handed to the app."
  value       = local.provider != "none"
}

output "app_env" {
  value = tomap(merge(
    local.provider == "none" ? {} : { EMAIL_PROVIDER = local.provider, EMAIL_FROM = local.from },
    local.ses ? { SES_REGION = var.region } : {},
    local.provider == "smtp" && var.smtp != null ? {
      SMTP_HOST = var.smtp.host
      SMTP_PORT = tostring(var.smtp.port)
      SMTP_USER = var.smtp.user
    } : {},
  ))
}

output "app_secrets" {
  description = "App settings read from secrets: { SETTING = secret ARN }."
  value       = local.provider == "smtp" && var.smtp != null ? { SMTP_PASS = var.smtp.password_secret_arn } : {}
}

output "statements" {
  description = "What the app's role needs to send: nothing where it does not use SES."
  # As this one sender, and nobody else. Every identity is named as a resource
  # because SES also checks the recipient's, where that is one of the account's
  # own: which in the sandbox is everybody.
  value = local.ses ? [{
    Effect = "Allow"
    Action = ["ses:SendEmail", "ses:SendRawEmail"]
    Resource = [
      "arn:aws:ses:${var.region}:${data.aws_caller_identity.this.account_id}:identity/*",
      "arn:aws:ses:${var.region}:${data.aws_caller_identity.this.account_id}:configuration-set/*",
    ]
    Condition = { StringEquals = { "ses:FromAddress" = local.address } }
  }] : []
}

output "dns_records" {
  description = "The DKIM records to publish where the domain's zone is not in Route 53."
  value = local.by_dkim && var.route53_zone_id == null ? [
    for t in aws_sesv2_email_identity.this[0].dkim_signing_attributes[0].tokens :
    "${t}._domainkey.${local.identity} CNAME ${t}.dkim.amazonses.com"
  ] : []
}

output "summary" {
  value = (
    local.provider == "none" ? "No mail: sign-ups wait for a confirmation that never arrives." :
    local.ses ? "Amazon SES in ${var.region}, from ${local.from}. ${strcontains(local.identity, "@") ? "AWS has mailed ${local.identity} a link: open it." : var.route53_zone_id != null ? "Its DNS records are made." : "Publish the records in mail_dns_records."} A new SES account reaches verified addresses only, until AWS grants it production access." :
    "${local.provider}, from ${local.from}."
  )
}
