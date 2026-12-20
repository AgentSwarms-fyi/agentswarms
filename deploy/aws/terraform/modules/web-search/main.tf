# Which region agents' web searches go to through Bedrock AgentCore, if any.
#
# It is the default on these deployments: the app searches with its own role,
# and there is no key to buy or to store. AWS offers it in a few regions only.
# Where this deployment's region is one of them, searches stay in it. Where it
# is not, "auto" leaves it off: what people search for would leave their region,
# and that is for whoever deploys to decide, by naming one.

variable "choice" {
  description = "auto, off, or the region to search in."
  type        = string
}

variable "region" {
  type = string
}

locals {
  # Where AWS offers InvokeWebSearch, December 2026. The app has the same list
  # (src/utils/tools/agentcoreSearch.server.ts); a test holds them together.
  offered = ["us-east-1", "us-east-2", "us-west-2", "eu-west-1", "ap-southeast-2", "ap-northeast-1"]
}

output "region" {
  description = "Empty where the app does not search through AgentCore."
  value = (
    var.choice == "off" ? "" :
    var.choice != "auto" ? var.choice :
    contains(local.offered, var.region) ? var.region : ""
  )
}
