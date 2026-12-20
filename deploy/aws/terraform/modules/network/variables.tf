variable "name" {
  description = "Name prefix for everything this creates, and the agentswarms:stack tag."
  type        = string
}

variable "region" {
  description = "AWS region, for the VPC endpoints' service names."
  type        = string
}

variable "cidr" {
  description = "The VPC's address range; a /16 is split into /20 subnets."
  type        = string
  default     = "10.40.0.0/16"
  validation {
    condition     = can(cidrhost(var.cidr, 0)) && tonumber(split("/", var.cidr)[1]) <= 16
    error_message = "cidr must be a /16 or larger, such as 10.40.0.0/16."
  }
}

variable "az_count" {
  description = "Availability zones to spread over: 2 or 3."
  type        = number
  default     = 2
  validation {
    condition     = contains([2, 3], var.az_count)
    error_message = "az_count must be 2 or 3."
  }
}

variable "single_nat" {
  description = "One NAT (gateway or instance) for every AZ instead of one each: about $33 a month less per AZ with gateways, but an AZ outage there cuts the others off from the internet."
  type        = bool
  default     = false
}

variable "nat" {
  description = "How the app subnets reach the internet. gateway: AWS NAT gateways, about $33 a month each plus $0.045/GB. instance: a t4g.nano NAT instance per AZ (about $7 a month with its public IP) that an Auto Scaling group replaces if it fails, taking over a fixed network interface the route points at; outbound traffic pauses for the minute or two a replacement takes. For the smallest sizes, where the gateways would be a quarter of the bill."
  type        = string
  default     = "gateway"
  validation {
    condition     = contains(["gateway", "instance"], var.nat)
    error_message = "nat must be gateway or instance."
  }
}

variable "nat_instance_type" {
  description = "The NAT instances' type, when nat is instance. Where a zone has none to give, the group takes the next of the same architecture (t4g.micro, t4g.small, c6g.medium, or t3.micro, t3.small). Graviton (a g in the family, such as t4g) runs the ARM64 image; anything else the x86 one."
  type        = string
  default     = "t4g.nano"
}

variable "interface_endpoints" {
  description = "Interface VPC endpoints to create in the sandbox subnets. Fargate sandboxes need ecr.api, ecr.dkr and logs to start without a route out."
  type        = list(string)
  default     = ["ecr.api", "ecr.dkr", "logs"]
}

variable "app_only_endpoints" {
  description = "Interface endpoints only these roles may use, as { service = [role ARNs] }, e.g. bedrock-runtime for the app's role: sandboxes share the VPC, and an endpoint with no policy answers them too."
  type        = map(list(string))
  default     = {}
}

variable "interface_endpoint_azs" {
  description = "How many AZs get the interface endpoints' ENIs: 1 for a test, every AZ for high availability."
  type        = number
  default     = 3
}

variable "public_subnet_tags" {
  description = "Extra tags for the public subnets (EKS: kubernetes.io/role/elb)."
  type        = map(string)
  default     = {}
}

variable "app_subnet_tags" {
  description = "Extra tags for the app subnets (EKS: kubernetes.io/role/internal-elb, karpenter.sh/discovery)."
  type        = map(string)
  default     = {}
}

variable "tags" {
  description = "Tags for every resource."
  type        = map(string)
  default     = {}
}
