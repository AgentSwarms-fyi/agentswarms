output "url" {
  description = "Where to sign in."
  value       = module.edge.public_url
}

output "admin_password_command" {
  description = "Reads the first admin's password (change it after signing in)."
  value       = "aws secretsmanager get-secret-value --region ${var.region} --secret-id ${module.secrets.secret_name} --query SecretString --output text | jq -r .admin_password"
}

output "admin_password_command_powershell" {
  description = "The same for PowerShell, which needs neither sh nor jq."
  value       = "(aws secretsmanager get-secret-value --region ${var.region} --secret-id ${module.secrets.secret_name} --query SecretString --output text | ConvertFrom-Json).admin_password"
}

output "load_balancer" {
  value = module.edge.alb_dns_name
}

output "cluster" {
  value = module.sandboxes.cluster_name
}

output "database" {
  value = module.data.db_address
}

output "buckets" {
  value = { lake = module.data.lake_bucket, storage = module.data.storage_bucket }
}

output "logs" {
  value = {
    app      = module.app.log_group
    supabase = module.supabase.log_group
  }
}

output "monthly_usd_estimate" {
  description = "The tier's base, us-east-1 list prices; sandboxes, NAT data, logs and S3 on top."
  value       = jsondecode(file("${path.module}/../../spec/sizes.json")).tiers[var.size].monthly_usd.ecs
}

output "power" {
  description = "What scripts/power.sh stops and starts, and the numbers it goes back to (docs/deploy/AWS.md, \"Stopping it for a while\")."
  value = join("\n", concat(
    [
      "url=${module.edge.public_url}",
      "region=${var.region}",
      "cluster=${module.sandboxes.cluster_name}",
      "database=${module.data.db_identifier}",
      "hosts=${module.app.autoscaling_group} ${local.tier.ecs.instances.min} ${local.tier.ecs.instances.max} ${local.tier.ecs.instances.desired}",
      "scaling=${module.app.scaling_resource_id}",
    ],
    [for g in module.network.nat_autoscaling_groups : "nat=${g}"],
    [for name, count in module.app.services : "service=${name} ${count} first"],
    ["service=egress-proxy ${local.tier.ecs.egress_count} first", "service=supabase ${local.tier.ecs.supabase.count} last"],
    [for a in flatten(module.monitoring[*].alarms) : "alarm=${a}"],
  ))
}

output "monitoring" {
  description = "The dashboard, and who the alarms write to (they must confirm AWS's first message)."
  value       = var.monitoring ? { dashboard = module.monitoring[0].dashboard_url, alarms_to = var.admin_email } : null
}

output "secrets_added" {
  description = "Secret keys the last apply generated (names only)."
  value       = module.secrets.added
}

output "mail" {
  description = "How mail is sent, and what is left to do for it."
  value       = module.mail.summary
}

output "mail_dns_records" {
  description = "DKIM records to publish for the sender's domain, where its zone is not in Route 53."
  value       = module.mail.dns_records
}

output "single_sign_on" {
  description = "What an identity provider asks for: AWS IAM Identity Center's Application ACS URL and Application SAML audience, Okta's Single sign-on URL and Audience URI, Entra's Reply URL and Identifier. Then Admin → IAM → SSO."
  value = {
    acs_url      = "${module.edge.public_url}/auth/v1/sso/saml/acs"
    audience     = "${module.edge.public_url}/auth/v1/sso/saml/metadata"
    metadata_url = "${module.edge.public_url}/auth/v1/sso/saml/metadata"
  }
}
