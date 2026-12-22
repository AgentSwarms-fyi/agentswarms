output "url" {
  description = "Where AgentSwarms answers, once the first boot's install has finished (about 15 minutes after the apply)."
  value       = local.public_url
}

output "admin_email" {
  value = var.admin_email
}

output "admin_password_command" {
  description = "Reads the first admin's password, set by the install (change it after signing in)."
  value       = "aws secretsmanager get-secret-value --region ${var.region} --secret-id ${aws_secretsmanager_secret.admin.arn} --query SecretString --output text"
}

output "public_ip" {
  description = "The machine's address. With a domain and no route53_zone_id, point the name's A record here."
  value       = aws_eip.this.public_ip
}

output "connect" {
  description = "A shell on the machine, through Session Manager (no SSH). The first boot's log is /var/log/agentswarms-boot.log."
  value       = "aws ssm start-session --region ${var.region} --target ${aws_instance.this.id}"
}

output "instance_id" {
  description = "The machine, for stopping and starting it (docs/deploy/AWS.md, \"One machine\")."
  value       = aws_instance.this.id
}

output "data_volume_id" {
  description = "The data disk, which the daily snapshots are of."
  value       = aws_ebs_volume.data.id
}

output "monthly_usd_estimate" {
  description = "The size's base, us-east-1 list prices; data out, logs and snapshots beyond the first few on top."
  value       = local.tier.monthly_usd.tiny
}

output "single_sign_on" {
  description = "What an identity provider asks for: AWS IAM Identity Center's Application ACS URL and Application SAML audience, Okta's Single sign-on URL and Audience URI, Entra's Reply URL and Identifier. Then Admin → IAM → SSO."
  value = {
    acs_url      = "${local.public_url}/auth/v1/sso/saml/acs"
    audience     = "${local.public_url}/auth/v1/sso/saml/metadata"
    metadata_url = "${local.public_url}/auth/v1/sso/saml/metadata"
  }
}
