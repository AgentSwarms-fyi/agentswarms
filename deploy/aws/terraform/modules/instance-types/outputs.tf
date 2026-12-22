output "types" {
  description = "The first choice, then its stand-ins, in the order a group should try them."
  value       = local.types
  precondition {
    condition     = alltrue([for t, arm in local.arm : arm == (var.architecture == "ARM64")])
    error_message = "Every instance type must be ${var.architecture}, like the images: ${join(", ", [for t, arm in local.arm : t if arm != (var.architecture == "ARM64")])} is not. Graviton types have a g after the number (m7g)."
  }
}
