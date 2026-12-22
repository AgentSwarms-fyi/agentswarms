# AgentSwarms on Amazon EKS: the Helm chart (deploy/helm/agentswarms) on a
# cluster with two node pools (the app's, and a tainted one users' code runs
# on), RDS PostgreSQL and S3 underneath, and the same load balancer, HTTPS and
# secrets as the ECS and VM targets. See docs/deploy/AWS.md. With
# gpu_node_max above 0, a third pool of GPU nodes for training, from zero.
#
#   terraform init
#   terraform apply -var admin_email=you@example.com -var release=1.7.0
#
# Autoscaling: the HPA scales the web tier on CPU; Cluster Autoscaler adds and
# removes nodes in both pools as pods wait or nodes empty.

locals {
  tier    = jsondecode(file("${path.module}/../../spec/sizes.json")).tiers[var.size]
  name    = var.name
  tags    = merge(var.tags, { "agentswarms:stack" = var.name, "agentswarms:target" = "eks" })
  app_ns  = "agentswarms"
  sbx_ns  = "agentswarms-sandboxes"
  ami     = var.architecture == "ARM64" ? "AL2023_ARM_64_STANDARD" : "AL2023_x86_64_STANDARD"
  sbx_tag = "agentswarms.io/sandbox"
  # The smallest sizes lower the chart's resource requests so two copies of
  # everything fit their nodes; Helm merges them over the chart's own, and
  # the limits stay as they are.
  requests = { for k, v in try(local.tier.eks.requests, {}) : k => { resources = { requests = v } } }
}

data "aws_caller_identity" "this" {}
data "aws_partition" "this" {}

data "aws_caller_identity" "bedrock" {}

# Amazon's certificate authorities for RDS in this region, public, from where AWS
# publishes them: storage-api refuses the database's certificate without them.
data "http" "rds_ca" {
  url = "https://truststore.pki.rds.amazonaws.com/${var.region}/${var.region}-bundle.pem"
  lifecycle {
    postcondition {
      condition     = self.status_code == 200 && startswith(self.response_body, "-----BEGIN CERTIFICATE-----")
      error_message = "AWS's RDS certificate bundle for ${var.region} could not be read from ${self.url} (HTTP ${self.status_code})."
    }
  }
}

# Warns at plan time when the account's quota is too small for the size.
module "web_search" {
  source = "../modules/web-search"
  choice = var.web_search_region
  region = var.region
}

module "preflight" {
  source = "../modules/preflight"
  region = var.region
  hosts = {
    app = {
      type = coalesce(var.instance_type, local.tier.eks.instance_type)
      rest = local.tier.eks.desired
      peak = local.tier.eks.max
    }
    sandboxes = {
      type = local.tier.eks.sandbox_instance_type
      rest = local.tier.eks.sandbox_min
      peak = local.tier.eks.sandbox_max
    }
    nat = {
      type = var.nat_instance_type
      rest = coalesce(var.nat, local.tier.nat) == "instance" ? (coalesce(var.single_nat, local.tier.single_nat) ? 1 : local.tier.azs) : 0
      peak = coalesce(var.nat, local.tier.nat) == "instance" ? (coalesce(var.single_nat, local.tier.single_nat) ? 1 : local.tier.azs) : 0
    }
  }
}

# The hosts' types: the size's (or yours), then what can stand in for it when a
# zone has none to give.
module "instance_types" {
  source       = "../modules/instance-types"
  first        = coalesce(var.instance_type, local.tier.eks.instance_type)
  architecture = var.architecture
  fallbacks    = var.instance_type_fallbacks
}

# Bedrock with the app's own role, unless enable_bedrock is false.
module "bedrock" {
  source           = "../modules/bedrock"
  enabled          = var.enable_bedrock
  private_endpoint = var.bedrock_private_endpoint
  region           = var.region
  app_env          = var.app_env
}

module "sandbox_instance_types" {
  source       = "../modules/instance-types"
  first        = local.tier.eks.sandbox_instance_type
  architecture = var.architecture
  fallbacks    = try(length(var.instance_type_fallbacks) == 0, false) ? [] : null
}

module "network" {
  source            = "../modules/network"
  name              = local.name
  region            = var.region
  cidr              = var.vpc_cidr
  az_count          = local.tier.azs
  single_nat        = coalesce(var.single_nat, local.tier.single_nat)
  nat               = coalesce(var.nat, local.tier.nat)
  nat_instance_type = var.nat_instance_type
  # Only Bedrock's, for the app's role only: pods reach the rest through the NAT.
  interface_endpoint_azs = local.tier.azs
  interface_endpoints    = module.bedrock.endpoints
  app_only_endpoints     = { for e in module.bedrock.endpoints : e => ["arn:aws:iam::${data.aws_caller_identity.bedrock.account_id}:role/${var.name}-app"] }
  public_subnet_tags     = { "kubernetes.io/role/elb" = "1" }
  app_subnet_tags        = { "kubernetes.io/role/internal-elb" = "1" }
  tags                   = local.tags
}

module "data" {
  source               = "../modules/data"
  name                 = local.name
  vpc_id               = module.network.vpc_id
  data_subnet_ids      = module.network.data_subnet_ids
  db_instance_class    = coalesce(var.db_instance_class, local.tier.rds.instance_class)
  multi_az             = local.tier.rds.multi_az
  performance_insights = local.tier.rds.performance_insights
  db_storage_gb        = local.tier.rds.storage_gb
  db_max_storage_gb    = local.tier.rds.max_storage_gb
  deletion_protection  = var.deletion_protection
  valkey_node_type     = null
  db_clients           = { eks = aws_eks_cluster.this.vpc_config[0].cluster_security_group_id }
  tags                 = local.tags
}

module "secrets" {
  source               = "../modules/secrets"
  name                 = local.name
  kms_key_arn          = module.data.kms_key_arn
  recovery_window_days = var.deletion_protection ? 30 : 0
  tags                 = local.tags
}

module "edge" {
  source              = "../modules/edge"
  name                = local.name
  vpc_id              = module.network.vpc_id
  vpc_cidr            = module.network.vpc_cidr
  public_subnet_ids   = module.network.public_subnet_ids
  target_type         = "ip"
  domain_name         = var.domain_name
  certificate_arn     = var.certificate_arn
  route53_zone_id     = var.route53_zone_id
  deletion_protection = var.deletion_protection
  tags                = local.tags
}

# ── The cluster ─────────────────────────────────────────────────────────────

resource "aws_iam_role" "cluster" {
  name = "${local.name}-eks-cluster"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["sts:AssumeRole", "sts:TagSession"], Principal = { Service = "eks.amazonaws.com" } }]
  })
  tags = local.tags
}

resource "aws_iam_role_policy_attachment" "cluster" {
  role       = aws_iam_role.cluster.name
  policy_arn = "arn:${data.aws_partition.this.partition}:iam::aws:policy/AmazonEKSClusterPolicy"
}

resource "aws_eks_cluster" "this" {
  name     = local.name
  version  = var.kubernetes_version
  role_arn = aws_iam_role.cluster.arn
  vpc_config {
    subnet_ids              = module.network.app_subnet_ids
    endpoint_private_access = true
    endpoint_public_access  = true
    public_access_cidrs     = var.api_allowed_cidrs
  }
  access_config {
    authentication_mode                         = "API"
    bootstrap_cluster_creator_admin_permissions = true
  }
  encryption_config {
    resources = ["secrets"]
    provider {
      key_arn = module.data.kms_key_arn
    }
  }
  enabled_cluster_log_types = ["api", "audit", "authenticator"]
  tags                      = local.tags
  depends_on                = [aws_iam_role_policy_attachment.cluster]
}

resource "aws_iam_role" "node" {
  name = "${local.name}-eks-node"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ec2.amazonaws.com" } }]
  })
  tags = local.tags
}

resource "aws_iam_role_policy_attachment" "node" {
  for_each = toset([
    "AmazonEKSWorkerNodePolicy",
    "AmazonEKS_CNI_Policy",
    "AmazonEC2ContainerRegistryReadOnly",
    "AmazonSSMManagedInstanceCore",
  ])
  role       = aws_iam_role.node.name
  policy_arn = "arn:${data.aws_partition.this.partition}:iam::aws:policy/${each.value}"
}

# The app, Supabase's services, the gateways.
resource "aws_eks_node_group" "app" {
  cluster_name    = aws_eks_cluster.this.name
  node_group_name = "app"
  node_role_arn   = aws_iam_role.node.arn
  subnet_ids      = module.network.app_subnet_ids
  ami_type        = local.ami
  instance_types  = module.instance_types.types
  disk_size       = 60
  scaling_config {
    min_size     = local.tier.eks.min
    max_size     = local.tier.eks.max
    desired_size = local.tier.eks.desired
  }
  update_config {
    max_unavailable = 1
  }
  labels = { "agentswarms.io/pool" = "app" }
  tags   = local.tags
  # EKS cannot change a group's types in place: Terraform would delete the group,
  # and the app with it, and then make another. So a change of type is asked for
  # by name (-replace, docs/deploy/AWS.md); the check below says when one waits.
  lifecycle {
    ignore_changes = [scaling_config[0].desired_size, instance_types]
  }
  depends_on = [aws_iam_role_policy_attachment.node]
}

check "app_nodes_are_the_type_asked_for" {
  assert {
    condition     = aws_eks_node_group.app.instance_types[0] == module.instance_types.types[0]
    error_message = "The app's nodes are still ${aws_eks_node_group.app.instance_types[0]}, not ${module.instance_types.types[0]}. Replacing them stops the app for some minutes: terraform apply -replace=aws_eks_node_group.app"
  }
}

# Users' code, and nothing else: the taint keeps every other pod off.
resource "aws_eks_node_group" "sandboxes" {
  cluster_name    = aws_eks_cluster.this.name
  node_group_name = "sandboxes"
  node_role_arn   = aws_iam_role.node.arn
  subnet_ids      = module.network.app_subnet_ids
  ami_type        = local.ami
  instance_types  = module.sandbox_instance_types.types
  disk_size       = 60
  # The smallest sizes start from none: the first sandbox after a quiet spell
  # waits the few minutes a node takes to join (its log says so), and nothing
  # is paid for while no one runs code.
  scaling_config {
    min_size     = local.tier.eks.sandbox_min
    max_size     = local.tier.eks.sandbox_max
    desired_size = local.tier.eks.sandbox_min
  }
  update_config {
    max_unavailable = 1
  }
  labels = { "agentswarms.io/pool" = "sandboxes" }
  taint {
    key    = local.sbx_tag
    value  = "true"
    effect = "NO_SCHEDULE"
  }
  tags = local.tags
  lifecycle {
    ignore_changes = [scaling_config[0].desired_size, instance_types]
  }
  depends_on = [aws_iam_role_policy_attachment.node]
}

# From zero, Cluster Autoscaler has no node to read the pool's label and taint
# from; the ASG tags tell it (as for the GPU pool below).
resource "aws_autoscaling_group_tag" "sandboxes" {
  for_each = local.tier.eks.sandbox_min == 0 ? {
    "k8s.io/cluster-autoscaler/node-template/label/agentswarms.io/pool" = "sandboxes"
    "k8s.io/cluster-autoscaler/node-template/taint/${local.sbx_tag}"    = "true:NoSchedule"
  } : {}
  autoscaling_group_name = aws_eks_node_group.sandboxes.resources[0].autoscaling_groups[0].name
  tag {
    key                 = each.key
    value               = each.value
    propagate_at_launch = false
  }
}

# ── GPU training (gpu_node_max > 0) ─────────────────────────────────────────
#
# Sandboxes that run a GPU candidate (R537), and nothing else: the sandbox
# taint keeps every other pod off, the nvidia.com/gpu taint keeps sandboxes
# that asked for no GPU off. EKS's NVIDIA AMI brings the driver and the
# container toolkit; the device plugin below makes the GPUs schedulable.
#
# FROM ZERO. Nothing runs here until a training job asks for a GPU; Cluster
# Autoscaler then adds a node, which takes a few minutes, and the job's log
# says it is waiting (k8s.server.ts reads the pod's Unschedulable reason).
# Scaling from zero needs the autoscaler to know, before any node exists,
# that a node from this pool would have a GPU and these labels and taints:
# the ASG tags below tell it, since EKS does not copy a node group's labels
# and taints onto its Auto Scaling group.

data "aws_ec2_instance_type" "gpu" {
  count         = var.gpu_node_max > 0 ? 1 : 0
  instance_type = var.gpu_instance_types[0]
}

locals {
  gpus_per_node = var.gpu_node_max > 0 ? sum([for g in data.aws_ec2_instance_type.gpu[0].gpus : g.count]) : 0
  gpu_taints = {
    (local.sbx_tag)  = "true:NoSchedule"
    "nvidia.com/gpu" = "true:NoSchedule"
  }
  gpu_labels = {
    "agentswarms.io/pool" = "gpu"
    # The device plugin's chart schedules onto nodes with this label (or the
    # ones node-feature-discovery would add, which this cluster does not run).
    "nvidia.com/gpu.present" = "true"
    # Cluster Autoscaler's AWS GPU label: a new node whose GPUs the plugin has
    # not advertised yet is counted as coming, rather than as one more to add.
    "k8s.amazonaws.com/accelerator" = "nvidia"
  }
}

resource "aws_eks_node_group" "gpu" {
  count           = var.gpu_node_max > 0 ? 1 : 0
  cluster_name    = aws_eks_cluster.this.name
  node_group_name = "gpu"
  node_role_arn   = aws_iam_role.node.arn
  subnet_ids      = module.network.app_subnet_ids
  ami_type        = "AL2023_x86_64_NVIDIA"
  instance_types  = var.gpu_instance_types
  capacity_type   = var.gpu_capacity_type
  # The runtime image and XGBoost's CUDA build, with room for a job's files.
  disk_size = 100
  scaling_config {
    min_size     = 0
    max_size     = var.gpu_node_max
    desired_size = 0
  }
  update_config {
    max_unavailable = 1
  }
  labels = local.gpu_labels
  dynamic "taint" {
    for_each = local.gpu_taints
    content {
      key    = taint.key
      value  = split(":", taint.value)[0]
      effect = "NO_SCHEDULE"
    }
  }
  tags = local.tags
  lifecycle {
    ignore_changes = [scaling_config[0].desired_size]
    precondition {
      condition     = var.train_gpus >= 1 && var.train_gpus <= local.gpus_per_node
      error_message = "train_gpus (${var.train_gpus}) must be between 1 and the GPUs one ${var.gpu_instance_types[0]} has (${local.gpus_per_node}); a sandbox asking for more would never be placed."
    }
  }
  depends_on = [aws_iam_role_policy_attachment.node]
}

resource "aws_autoscaling_group_tag" "gpu" {
  for_each = var.gpu_node_max > 0 ? merge(
    { "k8s.io/cluster-autoscaler/node-template/resources/nvidia.com/gpu" = tostring(local.gpus_per_node) },
    { for k, v in local.gpu_labels : "k8s.io/cluster-autoscaler/node-template/label/${k}" => v },
    { for k, v in local.gpu_taints : "k8s.io/cluster-autoscaler/node-template/taint/${k}" => v },
  ) : {}
  autoscaling_group_name = aws_eks_node_group.gpu[0].resources[0].autoscaling_groups[0].name
  tag {
    key                 = each.key
    value               = each.value
    propagate_at_launch = false
  }
}

# The NVIDIA device plugin, on the GPU pool only. 0.20.1 and not 0.20.2: the
# newer one is not yet two weeks old.
resource "helm_release" "nvidia_device_plugin" {
  count      = var.gpu_node_max > 0 ? 1 : 0
  name       = "nvidia-device-plugin"
  namespace  = "kube-system"
  repository = "https://nvidia.github.io/k8s-device-plugin"
  chart      = "nvidia-device-plugin"
  version    = "0.20.1"
  values = [yamlencode({
    nodeSelector = { "agentswarms.io/pool" = "gpu" }
    tolerations = [
      { key = "nvidia.com/gpu", operator = "Exists", effect = "NoSchedule" },
      { key = local.sbx_tag, operator = "Exists", effect = "NoSchedule" },
    ]
  })]
  depends_on = [aws_eks_addon.this]
}

# The VPC CNI enforces NetworkPolicy: the sandboxes' namespace relies on it.
resource "aws_eks_addon" "this" {
  for_each = {
    "vpc-cni"                = jsonencode({ enableNetworkPolicy = "true" })
    "coredns"                = null
    "kube-proxy"             = null
    "eks-pod-identity-agent" = null
  }
  cluster_name                = aws_eks_cluster.this.name
  addon_name                  = each.key
  configuration_values        = each.value
  resolve_conflicts_on_create = "OVERWRITE"
  resolve_conflicts_on_update = "OVERWRITE"
  tags                        = local.tags
  depends_on                  = [aws_eks_node_group.app]
}

# How it sends mail, its own and the sign-in service's: Amazon SES with the
# app's role unless something else is set up (email_provider).
module "mail" {
  source          = "../modules/mail"
  provider_name   = var.email_provider
  from            = var.email_from
  make_identity   = var.email_identity_exists ? false : true
  domain_name     = var.domain_name
  route53_zone_id = var.route53_zone_id
  admin_email     = var.admin_email
  region          = var.region
  smtp            = var.smtp
  settings        = merge({ for k in keys(var.external_secrets) : k => "" }, var.app_env)
  tags            = local.tags
}

# Alarms by e-mail to admin_email, and a dashboard, unless monitoring is false.
module "monitoring" {
  count    = var.monitoring ? 1 : 0
  source   = "../modules/monitoring"
  name     = local.name
  email    = var.admin_email
  database = { id = module.data.db_identifier, class = coalesce(var.db_instance_class, local.tier.rds.instance_class) }
  load_balancer = {
    arn_suffix    = module.edge.alb_arn_suffix
    target_groups = module.edge.target_group_arn_suffixes
  }
  hosts = { app = aws_eks_node_group.app.resources[0].autoscaling_groups[0].name }
  tags  = local.tags
}

# ── Pod Identity: an IAM role per Kubernetes service account ────────────────

locals {
  pod_identity_trust = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Principal = { Service = "pods.eks.amazonaws.com" }
    }]
  })
  roles = {
    app = {
      namespace = local.app_ns
      sa        = "agentswarms"
      policy = jsonencode({
        Version = "2012-10-17"
        Statement = concat([
          { Effect = "Allow", Action = ["s3:ListBucket", "s3:GetBucketLocation"], Resource = module.data.lake_bucket_arn },
          {
            Effect   = "Allow"
            Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
            Resource = "${module.data.lake_bucket_arn}/*"
          },
          { Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey", "kms:Encrypt"], Resource = module.data.kms_key_arn },
          ], module.bedrock.statements, module.web_search.region != "" ? [{
            Effect   = "Allow"
            Action   = ["bedrock-agentcore:InvokeWebSearch"]
            Resource = ["arn:aws:bedrock-agentcore:${module.web_search.region}:aws:tool/web-search.v1"]
        }] : [], module.mail.statements)
      })
    }
    storage = {
      namespace = local.app_ns
      sa        = "agentswarms-storage"
      policy = jsonencode({
        Version = "2012-10-17"
        Statement = [
          { Effect = "Allow", Action = ["s3:ListBucket", "s3:GetBucketLocation"], Resource = module.data.storage_bucket_arn },
          {
            Effect   = "Allow"
            Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
            Resource = "${module.data.storage_bucket_arn}/*"
          },
          { Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = module.data.kms_key_arn },
        ]
      })
    }
    external-secrets = {
      namespace = "external-secrets"
      sa        = "external-secrets"
      policy = jsonencode({
        Version = "2012-10-17"
        Statement = [
          {
            Effect   = "Allow"
            Action   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
            Resource = concat([module.secrets.secret_arn, module.data.db_master_secret_arn], values(module.mail.app_secrets), values(var.external_secrets))
          },
          { Effect = "Allow", Action = ["kms:Decrypt"], Resource = module.data.kms_key_arn },
        ]
      })
    }
    load-balancer-controller = {
      namespace = "kube-system"
      sa        = "aws-load-balancer-controller"
      policy    = file("${path.module}/lbc-iam-policy.json")
    }
    cluster-autoscaler = {
      namespace = "kube-system"
      sa        = "cluster-autoscaler"
      policy = jsonencode({
        Version = "2012-10-17"
        Statement = [
          {
            Effect = "Allow"
            Action = [
              "autoscaling:DescribeAutoScalingGroups", "autoscaling:DescribeAutoScalingInstances",
              "autoscaling:DescribeLaunchConfigurations", "autoscaling:DescribeScalingActivities",
              "autoscaling:DescribeTags", "ec2:DescribeImages", "ec2:DescribeInstanceTypes",
              "ec2:DescribeLaunchTemplateVersions", "ec2:GetInstanceTypesFromInstanceRequirements",
              "eks:DescribeNodegroup",
            ]
            Resource = "*"
          },
          {
            Effect    = "Allow"
            Action    = ["autoscaling:SetDesiredCapacity", "autoscaling:TerminateInstanceInAutoScalingGroup"]
            Resource  = "*"
            Condition = { StringEquals = { "aws:ResourceTag/eks:cluster-name" = local.name } }
          },
        ]
      })
    }
  }
}

resource "aws_iam_role" "pod" {
  for_each           = local.roles
  name               = "${local.name}-${each.key}"
  assume_role_policy = local.pod_identity_trust
  tags               = local.tags
}

resource "aws_iam_role_policy" "pod" {
  for_each = local.roles
  name     = each.key
  role     = aws_iam_role.pod[each.key].id
  policy   = each.value.policy
}

resource "aws_eks_pod_identity_association" "this" {
  for_each        = local.roles
  cluster_name    = aws_eks_cluster.this.name
  namespace       = each.value.namespace
  service_account = each.value.sa
  role_arn        = aws_iam_role.pod[each.key].arn
  tags            = local.tags
  depends_on      = [aws_eks_addon.this]
}

# ── The platform's own charts ───────────────────────────────────────────────

resource "helm_release" "metrics_server" {
  name       = "metrics-server"
  namespace  = "kube-system"
  repository = "https://kubernetes-sigs.github.io/metrics-server/"
  chart      = "metrics-server"
  version    = "3.14.0"
  depends_on = [aws_eks_addon.this]
}

resource "helm_release" "load_balancer_controller" {
  name       = "aws-load-balancer-controller"
  namespace  = "kube-system"
  repository = "https://aws.github.io/eks-charts"
  chart      = "aws-load-balancer-controller"
  version    = "3.6.1"
  values = [yamlencode({
    clusterName    = aws_eks_cluster.this.name
    region         = var.region
    vpcId          = module.network.vpc_id
    replicaCount   = 2
    serviceAccount = { create = true, name = "aws-load-balancer-controller" }
  })]
  depends_on = [aws_eks_pod_identity_association.this, aws_eks_addon.this]
}

resource "helm_release" "external_secrets" {
  name             = "external-secrets"
  namespace        = "external-secrets"
  create_namespace = true
  repository       = "https://charts.external-secrets.io"
  chart            = "external-secrets"
  version          = "2.14.0"
  values = [yamlencode({
    installCRDs    = true
    serviceAccount = { create = true, name = "external-secrets" }
  })]
  depends_on = [aws_eks_pod_identity_association.this, aws_eks_addon.this]
}

resource "helm_release" "cluster_autoscaler" {
  name       = "cluster-autoscaler"
  namespace  = "kube-system"
  repository = "https://kubernetes.github.io/autoscaler"
  chart      = "cluster-autoscaler"
  version    = "9.59.0"
  values = [yamlencode({
    autoDiscovery = { clusterName = aws_eks_cluster.this.name }
    awsRegion     = var.region
    rbac          = { serviceAccount = { create = true, name = "cluster-autoscaler" } }
    extraArgs = {
      "balance-similar-node-groups"   = true
      "skip-nodes-with-local-storage" = false
      "expander"                      = "least-waste"
    }
  })]
  depends_on = [aws_eks_pod_identity_association.this, aws_eks_addon.this]
}

# ── KServe, for warm model endpoints (serving_kserve) ──────────────────────
#
# cert-manager for KServe's webhooks, then KServe in Standard mode with no
# ingress: the app calls each predictor's Service, and an HPA scales its pods.
# Predictors get their model from the app, so they need no IAM role at all.

resource "helm_release" "cert_manager" {
  count            = var.serving_kserve ? 1 : 0
  name             = "cert-manager"
  namespace        = "cert-manager"
  create_namespace = true
  repository       = "https://charts.jetstack.io"
  chart            = "cert-manager"
  version          = "v1.21.3"
  values           = [yamlencode({ crds = { enabled = true } })]
  depends_on       = [aws_eks_addon.this]
}

resource "helm_release" "kserve_crd" {
  count            = var.serving_kserve ? 1 : 0
  name             = "kserve-crd"
  namespace        = "kserve"
  create_namespace = true
  repository       = "oci://ghcr.io/kserve/charts"
  chart            = "kserve-crd"
  version          = "v0.21.0"
  depends_on       = [helm_release.cert_manager]
}

resource "helm_release" "kserve" {
  count      = var.serving_kserve ? 1 : 0
  name       = "kserve"
  namespace  = "kserve"
  repository = "oci://ghcr.io/kserve/charts"
  chart      = "kserve-resources"
  version    = "v0.21.0"
  values = [yamlencode({
    kserve = {
      controller = {
        deploymentMode = "Standard"
        gateway        = { disableIngressCreation = true }
      }
    }
  })]
  depends_on = [helm_release.kserve_crd]
}

# ── AgentSwarms ─────────────────────────────────────────────────────────────

resource "helm_release" "agentswarms" {
  name             = "agentswarms"
  namespace        = local.app_ns
  create_namespace = true
  chart            = "${path.module}/../../../helm/agentswarms"
  # The deploy Job (migrations, the first admin) runs before anything rolls;
  # a failed upgrade rolls back.
  atomic  = true
  wait    = true
  timeout = 1800
  values = [yamlencode({
    release    = var.release
    registry   = var.source_registry
    publicUrl  = module.edge.public_url
    adminEmail = coalesce(var.admin_email, "")
    secrets = {
      name = "agentswarms"
      externalSecrets = {
        enabled                 = true
        createStore             = true
        storeRef                = { kind = "ClusterSecretStore", name = "aws-secrets-manager" }
        remoteKey               = module.secrets.secret_name
        databaseMasterRemoteKey = module.data.db_master_secret_arn
        appSettings             = merge(module.mail.app_secrets, var.external_secrets)
      }
    }
    database = {
      host           = module.data.db_address
      masterUsername = module.data.db_master_username
      caCert         = trimspace(data.http.rds_ca.response_body)
    }
    aws = {
      region        = var.region
      storageBucket = module.data.storage_bucket
      lakeBucket    = module.data.lake_bucket
      kmsKeyArn     = module.data.kms_key_arn
    }
    web = merge({
      replicas    = local.tier.ecs.web.min
      workers     = local.tier.ecs.web.workers
      autoscaling = { enabled = true, min = local.tier.ecs.web.min, max = local.tier.ecs.web.max, cpu = 60 }
    }, lookup(local.requests, "web", {}))
    analytics       = merge({ replicas = local.tier.ecs.analytics.count, workers = local.tier.ecs.analytics.workers }, lookup(local.requests, "analytics", {}))
    notebookGateway = { replicas = local.tier.ecs.gateway_count }
    docgen          = merge({ replicas = local.tier.ecs.internal_count }, lookup(local.requests, "docgen", {}))
    jsSandbox       = { replicas = local.tier.ecs.internal_count }
    supabase        = { replicas = local.tier.ecs.supabase.count, saml = true, mailByApp = module.mail.enabled }
    sandboxes = {
      namespace    = local.sbx_ns
      nodeSelector = { "agentswarms.io/pool" = "sandboxes" }
      tolerations  = [{ key = local.sbx_tag, operator = "Exists", effect = "NoSchedule" }]
      egressProxy  = { replicas = local.tier.ecs.egress_count }
      # GPU training (R537): where a sandbox that asks for a GPU goes.
      gpu = {
        enabled      = var.gpu_node_max > 0
        trainGpus    = var.train_gpus
        nodeSelector = { "agentswarms.io/pool" = "gpu" }
        tolerations  = [{ key = "nvidia.com/gpu", operator = "Exists", effect = "NoSchedule" }]
      }
    }
    serving = {
      kserve = { enabled = var.serving_kserve }
    }
    ingress = { enabled = false }
    targetGroupBindings = {
      enabled            = true
      app                = module.edge.target_group_arns.app
      supabase           = module.edge.target_group_arns.supabase
      gateway            = module.edge.target_group_arns.gateway
      albSecurityGroupId = module.edge.alb_security_group_id
    }
    extraEnv = merge(module.mail.app_env, local.tier.app_env, var.app_env, {
      TRUSTED_PROXY_HOPS     = var.domain_name == null ? "2" : "1"
      EARLY_HEADERS_AFTER_MS = var.domain_name == null ? "45000" : ""
    }, module.bedrock.app_env, module.web_search.region != "" ? { AGENTCORE_SEARCH_REGION = module.web_search.region } : {})
  })]
  depends_on = [
    helm_release.load_balancer_controller,
    helm_release.external_secrets,
    helm_release.metrics_server,
    helm_release.kserve,
    helm_release.nvidia_device_plugin,
    aws_eks_node_group.sandboxes,
    aws_eks_pod_identity_association.this,
  ]
}

resource "aws_budgets_budget" "this" {
  count        = var.monthly_budget_usd > 0 && var.admin_email != null ? 1 : 0
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.admin_email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.admin_email]
  }
}
