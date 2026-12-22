# The EC2 types a group of hosts may be started on, in the order it tries them.
#
# A zone can have none of one type to give for hours ("we currently do not have
# sufficient capacity"), and a group that knows a single type then has no hosts:
# the first apply fails, or a host that died is not replaced. So the type asked
# for comes first, and after it come types that can stand in for it:
#
#   - the same architecture, so the same image and the same AMI run on them;
#   - the same size name, so the same vCPUs: nothing here uses more of the
#     account's vCPU quota than the first choice does;
#   - at least as much memory per vCPU, so everything that fits the first
#     choice fits them;
#   - never burstable, which matters to ECS (its hosts need ENI trunking, which
#     burstable types do not have) and does no harm elsewhere.
#
# Cheapest first, near enough: a group on "prioritized" takes the first one it
# can get. What a stand-in costs is in docs/deploy/AWS.md.

locals {
  # family.size, and the family's letter: t3.large -> t, large.
  size  = try(regex("^[a-z0-9-]+\\.(.+)$", var.first)[0], "")
  class = try(regex("^([a-z]+)[0-9]", var.first)[0], "")

  stand_ins = {
    ARM64 = {
      c = ["c7g", "c6g", "c8g", "m6g", "m7g"]
      m = ["m6g", "m7g", "m8g", "r6g", "r7g"]
      r = ["r6g", "r7g", "r8g", "r6gd", "r7gd"]
    }
    X86_64 = {
      c = ["c6a", "c6i", "c7i", "c5", "m6a", "m6i"]
      m = ["m6a", "m6i", "m7i", "m5", "r6a", "r6i"]
      r = ["r6a", "r6i", "r7i", "r5"]
    }
  }
  # From large up, a burstable type has the memory of an m type of its size.
  # The smaller ones have no stand-in with as few vCPUs.
  class_like = local.class == "t" ? (contains(["large", "xlarge", "2xlarge"], local.size) ? "m" : "") : local.class
  derived    = [for family in try(local.stand_ins[var.architecture][local.class_like], []) : "${family}.${local.size}"]
  asked      = var.fallbacks == null ? local.derived : var.fallbacks

  # A g after the generation is Graviton: m6g, c7gn, r8gd.
  arm = { for t in concat([var.first], coalesce(var.fallbacks, [])) : t => can(regex("^[a-z]+[0-9]+g[a-z]*\\.", t)) }
}

# Not every region has every family, and a group that names a type its region
# does not know cannot be made. The derived list keeps those the region has; a
# list of your own is taken as it is, so a slip in it says so.
data "aws_ec2_instance_type_offerings" "region" {
  count         = var.fallbacks == null && length(local.derived) > 0 ? 1 : 0
  location_type = "region"
  filter {
    name   = "instance-type"
    values = local.derived
  }
}

locals {
  offered = var.fallbacks == null ? [
    for t in local.asked : t if contains(try(data.aws_ec2_instance_type_offerings.region[0].instance_types, []), t)
  ] : local.asked
  types = distinct(concat([var.first], local.offered))
}
