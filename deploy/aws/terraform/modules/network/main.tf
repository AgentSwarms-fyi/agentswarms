# The VPC every AWS deployment of AgentSwarms runs in (VM, ECS and EKS).
#
# Four tiers of subnet, one of each per AZ:
#   public    the load balancer and the NAT gateways (or NAT instances)
#   app       the app, Supabase's services, the gateways, the egress proxy
#   sandbox   user code (Fargate tasks or tainted EKS nodes): NO route out
#             at all; it reaches the egress proxy, the app's internal load
#             balancer and the VPC endpoints, and nothing else
#   data      RDS and Valkey; no route out
#
# Sandboxes having no route is the boundary, not the proxy: code that ignores
# HTTPS_PROXY has nowhere to go.

data "aws_availability_zones" "available" {
  state = "available"
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

locals {
  azs = slice(data.aws_availability_zones.available.names, 0, var.az_count)
  # /16 split into /20s: public 0-2, app 4-6, sandbox 8-10, data 12-14.
  public_cidrs  = [for i in range(var.az_count) : cidrsubnet(var.cidr, 4, i)]
  app_cidrs     = [for i in range(var.az_count) : cidrsubnet(var.cidr, 4, 4 + i)]
  sandbox_cidrs = [for i in range(var.az_count) : cidrsubnet(var.cidr, 4, 8 + i)]
  data_cidrs    = [for i in range(var.az_count) : cidrsubnet(var.cidr, 4, 12 + i)]
  nat_count     = var.single_nat ? 1 : var.az_count
  tags          = merge(var.tags, { "agentswarms:stack" = var.name })
}

resource "aws_vpc" "this" {
  cidr_block           = var.cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = merge(local.tags, { Name = var.name })
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = merge(local.tags, { Name = var.name })
}

resource "aws_subnet" "public" {
  count                   = var.az_count
  vpc_id                  = aws_vpc.this.id
  cidr_block              = local.public_cidrs[count.index]
  availability_zone       = local.azs[count.index]
  map_public_ip_on_launch = false
  tags = merge(local.tags, var.public_subnet_tags, {
    Name               = "${var.name}-public-${local.azs[count.index]}"
    "agentswarms:tier" = "public"
  })
}

resource "aws_subnet" "app" {
  count             = var.az_count
  vpc_id            = aws_vpc.this.id
  cidr_block        = local.app_cidrs[count.index]
  availability_zone = local.azs[count.index]
  tags = merge(local.tags, var.app_subnet_tags, {
    Name               = "${var.name}-app-${local.azs[count.index]}"
    "agentswarms:tier" = "app"
  })
}

resource "aws_subnet" "sandbox" {
  count             = var.az_count
  vpc_id            = aws_vpc.this.id
  cidr_block        = local.sandbox_cidrs[count.index]
  availability_zone = local.azs[count.index]
  tags = merge(local.tags, {
    Name               = "${var.name}-sandbox-${local.azs[count.index]}"
    "agentswarms:tier" = "sandbox"
  })
}

resource "aws_subnet" "data" {
  count             = var.az_count
  vpc_id            = aws_vpc.this.id
  cidr_block        = local.data_cidrs[count.index]
  availability_zone = local.azs[count.index]
  tags = merge(local.tags, {
    Name               = "${var.name}-data-${local.azs[count.index]}"
    "agentswarms:tier" = "data"
  })
}

resource "aws_eip" "nat" {
  count  = var.nat == "gateway" ? local.nat_count : 0
  domain = "vpc"
  tags   = merge(local.tags, { Name = "${var.name}-nat-${count.index}" })
}

resource "aws_nat_gateway" "this" {
  count         = var.nat == "gateway" ? local.nat_count : 0
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id
  tags          = merge(local.tags, { Name = "${var.name}-nat-${local.azs[count.index]}" })
  # Its way out is the public route, not only the internet gateway: destroyed
  # together, the route went first, and what was still stopping behind the NAT
  # lost its way to AWS (see the group below).
  depends_on = [aws_internet_gateway.this, aws_route_table_association.public]
}

# ── NAT instances (nat = "instance") ────────────────────────────────────────
#
# A NAT gateway is about $33 a month before any traffic; at the smallest sizes
# two of them are a quarter of the bill. Instead, per AZ: a fixed network
# interface the app subnets route through (so the route never changes), and an
# Auto Scaling group of one small instance that takes that interface over when
# it boots, forwards what arrives on it, and masquerades it out of its own
# public address. If the instance fails, the group replaces it and the
# replacement takes the interface over: outbound traffic from that AZ pauses
# for the minute or two that takes, and nothing else moves.

locals {
  nat_instances = var.nat == "instance" ? local.nat_count : 0
  nat_arm       = can(regex("^[a-z]+[0-9]+g[a-z]*\\.", var.nat_instance_type))
  # The type asked for, then the next ones the group may take when the zone has
  # none of it to give. A zone without t4g.nano or t4g.micro left an install
  # with no way out at all. All run the same image as the first.
  nat_types = distinct(concat([var.nat_instance_type],
  local.nat_arm ? ["t4g.micro", "t4g.small", "c6g.medium"] : ["t3.micro", "t3.small"]))
}

resource "aws_security_group" "nat" {
  count       = local.nat_instances > 0 ? 1 : 0
  name        = "${var.name}-nat"
  description = "NAT instances: anything from inside the VPC, out to anywhere"
  vpc_id      = aws_vpc.this.id
  ingress {
    description = "Traffic to forward, from the VPC"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = [var.cidr]
  }
  egress {
    description = "Out to the internet"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = local.tags
}

# What the app subnets route to. source_dest_check off: it receives packets
# addressed to the internet, which is the point.
resource "aws_network_interface" "nat" {
  count             = local.nat_instances
  subnet_id         = aws_subnet.public[count.index].id
  security_groups   = [aws_security_group.nat[0].id]
  source_dest_check = false
  description       = "${var.name} NAT, the way out for the app subnets"
  tags = merge(local.tags, {
    Name              = "${var.name}-nat-${local.azs[count.index]}"
    "agentswarms:nat" = var.name
  })
}

data "aws_ssm_parameter" "nat_ami" {
  count = local.nat_instances > 0 ? 1 : 0
  name  = local.nat_arm ? "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64" : "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64"
}

data "aws_partition" "this" {}

resource "aws_iam_role" "nat" {
  count = local.nat_instances > 0 ? 1 : 0
  name  = "${var.name}-nat"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ec2.amazonaws.com" } }]
  })
  tags = local.tags
}

# Only what taking the interface over needs, and only on this stack's NAT
# interfaces and instances (both carry agentswarms:nat = this stack's name).
resource "aws_iam_role_policy" "nat" {
  count = local.nat_instances > 0 ? 1 : 0
  name  = "take-over-the-nat-interface"
  role  = aws_iam_role.nat[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ec2:AttachNetworkInterface", "ec2:DetachNetworkInterface", "ec2:ModifyInstanceAttribute"]
        Resource = ["arn:${data.aws_partition.this.partition}:ec2:*:*:network-interface/*", "arn:${data.aws_partition.this.partition}:ec2:*:*:instance/*"]
        Condition = {
          StringEquals = { "ec2:ResourceTag/agentswarms:nat" = var.name }
        }
      },
      {
        Effect   = "Allow"
        Action   = ["ec2:DescribeNetworkInterfaces"]
        Resource = "*"
      },
      {
        # Says the way out works, which the group waits for (the lifecycle hook).
        Effect   = "Allow"
        Action   = ["autoscaling:CompleteLifecycleAction"]
        Resource = "arn:${data.aws_partition.this.partition}:autoscaling:*:*:autoScalingGroup:*:autoScalingGroupName/${var.name}-nat-*"
      },
    ]
  })
}

# Session Manager, for looking at one without SSH.
resource "aws_iam_role_policy_attachment" "nat_ssm" {
  count      = local.nat_instances > 0 ? 1 : 0
  role       = aws_iam_role.nat[0].name
  policy_arn = "arn:${data.aws_partition.this.partition}:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "nat" {
  count = local.nat_instances > 0 ? 1 : 0
  name  = "${var.name}-nat"
  role  = aws_iam_role.nat[0].name
  tags  = local.tags
}

resource "aws_launch_template" "nat" {
  count         = local.nat_instances
  name          = "${var.name}-nat-${local.azs[count.index]}"
  image_id      = data.aws_ssm_parameter.nat_ami[0].value
  instance_type = var.nat_instance_type
  user_data = base64encode(templatefile("${path.module}/nat.sh.tftpl", {
    eni_id = aws_network_interface.nat[count.index].id
    region = var.region
    asg    = "${var.name}-nat-${local.azs[count.index]}"
    hook   = local.nat_ready_hook
  }))
  iam_instance_profile {
    arn = aws_iam_instance_profile.nat[0].arn
  }
  network_interfaces {
    device_index                = 0
    associate_public_ip_address = true
    security_groups             = [aws_security_group.nat[0].id]
    delete_on_termination       = true
  }
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }
  block_device_mappings {
    device_name = "/dev/xvda"
    ebs {
      volume_size = 8
      volume_type = "gp3"
      encrypted   = true
    }
  }
  tag_specifications {
    resource_type = "instance"
    tags = merge(local.tags, {
      Name              = "${var.name}-nat-${local.azs[count.index]}"
      "agentswarms:nat" = var.name
    })
  }
  tags = local.tags
}

locals {
  nat_ready_hook = "nat-ready"
}

resource "aws_autoscaling_group" "nat" {
  count               = local.nat_instances
  name                = "${var.name}-nat-${local.azs[count.index]}"
  min_size            = 1
  max_size            = 1
  desired_capacity    = 1
  vpc_zone_identifier = [aws_subnet.public[count.index].id]
  health_check_type   = "EC2"
  mixed_instances_policy {
    instances_distribution {
      on_demand_percentage_above_base_capacity = 100
      on_demand_allocation_strategy            = "prioritized"
    }
    launch_template {
      launch_template_specification {
        launch_template_id = aws_launch_template.nat[count.index].id
        version            = aws_launch_template.nat[count.index].latest_version
      }
      dynamic "override" {
        for_each = local.nat_types
        content {
          instance_type = override.value
        }
      }
    }
  }
  # An instance counts only once it forwards (nat.sh.tftpl completes this), and
  # creating the group waits for one that counts. So what depends on the group
  # starts with a way out, instead of failing to pull its image and using up
  # the deployment's tries.
  initial_lifecycle_hook {
    name                 = local.nat_ready_hook
    lifecycle_transition = "autoscaling:EC2_INSTANCE_LAUNCHING"
    heartbeat_timeout    = 900
    default_result       = "ABANDON"
  }
  wait_for_capacity_timeout = "20m"
  # A new image or type rolls one at a time: the old instance goes, the new
  # one takes the interface over.
  instance_refresh {
    strategy = "Rolling"
    preferences {
      min_healthy_percentage = 0
    }
  }
  tag {
    key                 = "agentswarms:stack"
    value               = var.name
    propagate_at_launch = true
  }
  # Everything this instance needs to forward: the public subnets' route out,
  # and the permission to take the interface over. Terraform destroys in the
  # reverse of these, so they outlive the group, and the group outlives every
  # service that goes out through it. Without them a destroy took the route away
  # in its first seconds: the hosts could no longer tell ECS that their tasks
  # had stopped, and the services sat in DRAINING until Terraform gave up.
  depends_on = [
    aws_internet_gateway.this,
    aws_route_table_association.public,
    aws_iam_role_policy.nat,
    aws_iam_role_policy_attachment.nat_ssm,
  ]
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }
  tags = merge(local.tags, { Name = "${var.name}-public" })
}

resource "aws_route_table_association" "public" {
  count          = var.az_count
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# One per AZ, each to its own AZ's NAT (or the single one): losing an AZ
# does not take the others' way out with it.
resource "aws_route_table" "app" {
  count  = var.az_count
  vpc_id = aws_vpc.this.id
  route {
    cidr_block           = "0.0.0.0/0"
    nat_gateway_id       = var.nat == "gateway" ? aws_nat_gateway.this[var.single_nat ? 0 : count.index].id : null
    network_interface_id = var.nat == "instance" ? aws_network_interface.nat[var.single_nat ? 0 : count.index].id : null
  }
  tags = merge(local.tags, { Name = "${var.name}-app-${local.azs[count.index]}" })
}

resource "aws_route_table_association" "app" {
  count          = var.az_count
  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.app[count.index].id
}

# No default route: the VPC and its endpoints only.
resource "aws_route_table" "isolated" {
  vpc_id = aws_vpc.this.id
  tags   = merge(local.tags, { Name = "${var.name}-isolated" })
}

resource "aws_route_table_association" "sandbox" {
  count          = var.az_count
  subnet_id      = aws_subnet.sandbox[count.index].id
  route_table_id = aws_route_table.isolated.id
}

resource "aws_route_table_association" "data" {
  count          = var.az_count
  subnet_id      = aws_subnet.data[count.index].id
  route_table_id = aws_route_table.isolated.id
}

# S3 through a gateway endpoint, free: the lake's reads and writes, and image
# layers from ECR, stay off the NAT's per-GB charge.
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = concat(aws_route_table.app[*].id, [aws_route_table.isolated.id])
  tags              = merge(local.tags, { Name = "${var.name}-s3" })
}

# What a Fargate sandbox needs to start with no route out: its image from
# ECR, its logs to CloudWatch. Interface endpoints cost about $7.30 a month
# each per AZ, so they are on only where something needs them.
resource "aws_security_group" "endpoints" {
  count       = length(var.interface_endpoints) > 0 ? 1 : 0
  name        = "${var.name}-endpoints"
  description = "VPC interface endpoints: HTTPS from inside the VPC"
  vpc_id      = aws_vpc.this.id
  ingress {
    description = "HTTPS from the VPC"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = [var.cidr]
  }
  tags = local.tags
}

# An endpoint can be made only in the zones its service is in, which for some
# services is not all of a region's: asking for another fails the apply.
data "aws_vpc_endpoint_service" "app_only" {
  for_each     = toset([for s in var.interface_endpoints : s if contains(keys(var.app_only_endpoints), s)])
  service      = each.value
  service_type = "Interface"
}

locals {
  endpoint_subnets = { for s in var.interface_endpoints : s => [
    for i in range(min(var.interface_endpoint_azs, var.az_count)) : aws_subnet.sandbox[i].id
    if !contains(keys(data.aws_vpc_endpoint_service.app_only), s) || contains(try(data.aws_vpc_endpoint_service.app_only[s].availability_zones, []), local.azs[i])
  ] }
}

resource "aws_vpc_endpoint" "interface" {
  for_each            = toset(var.interface_endpoints)
  vpc_id              = aws_vpc.this.id
  service_name        = "com.amazonaws.${var.region}.${each.value}"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true
  # Each AZ is another ENI per endpoint and another $7.30 a month; a sandbox
  # in an AZ without one uses the others' (and pays cross-AZ data for it).
  subnet_ids         = local.endpoint_subnets[each.value]
  security_group_ids = [aws_security_group.endpoints[0].id]
  # Only the named roles, where a list is given (app_only_endpoints).
  policy = contains(keys(var.app_only_endpoints), each.value) ? jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = "*"
      Action    = "*"
      Resource  = "*"
      Condition = { ArnEquals = { "aws:PrincipalArn" = var.app_only_endpoints[each.value] } }
    }]
  }) : null
  tags = merge(local.tags, { Name = "${var.name}-${each.value}" })
}
