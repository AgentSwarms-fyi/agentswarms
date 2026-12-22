# Amazon Bedrock with the deployment's own role: what the role may do, what the
# app is told, and whether calls take a private address.
#
# On by default (enable_bedrock): these deployments run in an account that has
# Bedrock, so the app starts with a model provider connected and no key to
# create or to store. Who may use it is the app's own IAM (docs/deploy/AWS.md).

variable "enabled" {
  description = "enable_bedrock."
  type        = bool
}

variable "private_endpoint" {
  description = "bedrock_private_endpoint: an interface endpoint for the model calls."
  type        = bool
}

variable "region" {
  description = "The deployment's region."
  type        = string
}

variable "app_env" {
  description = "The operator's app settings: a BEDROCK_REGION there moves the calls to another region."
  type        = map(string)
  default     = {}
}

locals {
  region = coalesce(lookup(var.app_env, "BEDROCK_REGION", ""), var.region)
  # AWS has no Bedrock in Hong Kong (December 2026). A deployment there names
  # another region in BEDROCK_REGION, knowing that prompts then leave this one.
  on = var.enabled && local.region != "ap-east-1"
}

output "enabled" {
  value = local.on
}

output "app_env" {
  description = "App settings. The region is AWS_REGION, which every root sets, or the operator's BEDROCK_REGION."
  value       = local.on ? { BEDROCK_USE_APP_ROLE = "true" } : {}
}

output "endpoints" {
  description = "The interface endpoint to make, if any. It answers for this deployment's region only, so a BEDROCK_REGION elsewhere goes out through the NAT."
  value       = local.on && var.private_endpoint && local.region == var.region ? ["bedrock-runtime"] : []
}

output "statements" {
  description = "IAM statements for the role the app calls Bedrock with."
  value = local.on ? [
    {
      # The model itself, and the inference profiles some models are only
      # offered through. A profile's requests go on to the same model in the
      # regions it spans, so the model is allowed in any region; a global
      # profile's model has no region in its ARN at all, which * covers too.
      # Provisioned throughput, custom and imported models are not in it.
      Effect = "Allow"
      Action = ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]
      Resource = [
        "arn:aws:bedrock:*::foundation-model/*",
        "arn:aws:bedrock:${local.region}:*:inference-profile/*",
      ]
    },
    {
      # What the app fills its model lists with. The first has no resource of
      # its own to name.
      Effect   = "Allow"
      Action   = ["bedrock:ListFoundationModels", "bedrock:ListInferenceProfiles"]
      Resource = ["*"]
    },
  ] : []
}
