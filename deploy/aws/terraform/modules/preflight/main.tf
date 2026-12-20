# What would stop an apply half way, said at plan time.
#
# A new AWS account may run 8 vCPUs of ordinary instances at once. The smallest
# highly available size uses all 8: two hosts and two NAT instances (a t4g.nano
# has two vCPUs). Anything more, a third host while a service rolls say, is
# refused by EC2 long after the plan passed, and shows only as a service that
# never gets a place. This reads the quota and warns; it never stops a plan, and
# a role that may not read quotas sees that said instead.

variable "region" {
  type = string
}

variable "hosts" {
  description = "Groups of instances the size runs: { name = { type, rest, peak } }, how many run at rest and at most."
  type        = map(object({ type = string, rest = number, peak = number }))
}

locals {
  size = { for name, h in var.hosts : name => split(".", h.type)[1] }
  # vCPUs by size: the same across the families these roots use. Burstable types
  # have two from nano to large; the others have one at medium.
  vcpus = { for name, h in var.hosts : name => (
    can(regex("^[0-9]+xlarge$", local.size[name])) ? 4 * tonumber(trimsuffix(local.size[name], "xlarge")) :
    local.size[name] == "xlarge" ? 4 :
    local.size[name] == "medium" && !startswith(h.type, "t") ? 1 : 2
  ) }
  rest = sum([for name, h in var.hosts : h.rest * local.vcpus[name]])
  peak = sum([for name, h in var.hosts : h.peak * local.vcpus[name]])
  ask  = "aws service-quotas request-service-quota-increase --region ${var.region} --service-code ec2 --quota-code L-1216C47A --desired-value ${max(16, local.peak)}"
}

check "vcpu_quota" {
  # "Running On-Demand Standard (A, C, D, H, I, M, R, T, Z) instances", in vCPUs.
  data "aws_servicequotas_service_quota" "standard" {
    service_code = "ec2"
    quota_code   = "L-1216C47A"
  }
  assert {
    condition     = data.aws_servicequotas_service_quota.standard.value >= local.rest
    error_message = "This account may run ${data.aws_servicequotas_service_quota.standard.value} vCPUs at once in ${var.region}, and this size runs ${local.rest}: the apply would stop part way. Ask for more first: ${local.ask}"
  }
  assert {
    condition     = data.aws_servicequotas_service_quota.standard.value >= local.peak || data.aws_servicequotas_service_quota.standard.value < local.rest
    error_message = "This account may run ${data.aws_servicequotas_service_quota.standard.value} vCPUs at once in ${var.region}. That is enough to run this size (${local.rest}) and not to add a host when it scales out or rolls (${local.peak}). Ask for more: ${local.ask}"
  }
}
