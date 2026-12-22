variable "name" {
  type = string
}

variable "email" {
  description = "Who the alarms write to. AWS asks them to confirm first. Null: the alarms are made and tell nobody."
  type        = string
  default     = null
}

variable "database" {
  description = "The RDS instance's identifier, and its class (db.t4g.micro), which the thresholds follow."
  type        = object({ id = string, class = string })
}

variable "load_balancer" {
  description = "The public load balancer's ARN suffix, and its target groups': { app, supabase, gateway }."
  type        = object({ arn_suffix = string, target_groups = map(string) })
}

variable "hosts" {
  description = "The machines the app runs on: { label = Auto Scaling group name }."
  type        = map(string)
}

variable "cluster" {
  description = "The ECS cluster, where the app and Supabase are services of it: its name, its capacity provider, and { service = CPU percent that is too much, and for how many minutes }."
  type = object({
    name              = string
    capacity_provider = string
    services          = map(object({ cpu = number, minutes = number }))
  })
  default = null
}

variable "fargate" {
  description = "Whether sandboxes run on Fargate, whose vCPU quota they can use up."
  type        = bool
  default     = false
}

variable "app_log_group" {
  description = "Where the app logs, for what its chats cost on the dashboard. Null leaves that chart out."
  type        = string
  default     = null
}

variable "tags" {
  type    = map(string)
  default = {}
}
