variable "first" {
  description = "The type to use whenever there is one."
  type        = string
}

variable "architecture" {
  description = "ARM64 or X86_64: what the hosts' AMI and the images are built for."
  type        = string
}

variable "fallbacks" {
  description = "Types to take when there is none of the first, in order. Null works them out; an empty list allows none."
  type        = list(string)
  default     = null
}
