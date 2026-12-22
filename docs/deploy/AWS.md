# AgentSwarms on AWS

Four ways to run AgentSwarms on AWS, each a Terraform root under
[`deploy/aws/terraform`](../../deploy/aws/terraform). For a team of a few,
[one machine](#one-machine-tiny) costs the least and is not highly available;
the other three are, from the `xsmall` size up.

| Target                         | Directory | The app runs on                                                                            | Users' code runs on                      | Pick it when                                               |
| ------------------------------ | --------- | ------------------------------------------------------------------------------------------ | ---------------------------------------- | ---------------------------------------------------------- |
| **One machine**                | `tiny/`   | One EC2 instance running every service with Docker, Supabase included                      | Docker containers on the same machine    | A team of a few, and the lowest bill                       |
| **VMs behind a load balancer** | `vm/`     | An Auto Scaling group of EC2 instances, every service on each with Docker                  | Fargate, one task per sandbox            | You want plain VMs you can SSH into (through SSM)          |
| **Amazon ECS**                 | `ecs/`    | ECS services on an EC2 Auto Scaling group; docgen and js-sandbox on Fargate                | Fargate, one task per sandbox            | You want AWS to run and roll the containers                |
| **Amazon EKS**                 | `eks/`    | Kubernetes, from the Helm chart [`deploy/helm/agentswarms`](../../deploy/helm/agentswarms) | Pods on a tainted node pool of their own | You run Kubernetes, or want the same chart elsewhere later |

The other three share:

- the VPC (public, app, sandbox and data subnets in 2 or 3 AZs);
- RDS PostgreSQL 17 (Multi-AZ from the `xsmall` size up);
- two S3 buckets (the lake, and Supabase Storage), versioned, KMS-encrypted and TLS-only;
- one KMS key;
- one Secrets Manager secret for the app's keys (RDS keeps its master password in
  one of its own, and ECS a second for Valkey's address when it has Valkey);
- the load balancer, with HTTPS from your domain's certificate, or from CloudFront's own name without one.

Supabase's services (GoTrue, PostgREST, storage-api) run beside the app. Realtime stays off on RDS, which has no true superuser to give it, and the app polls instead.

## Architecture

One drawing per target, of what its Terraform builds. The colour of a line says
what it carries:

- **blue**: people's requests, in through Route 53 or CloudFront and the load
  balancer;
- **green**: the app's and Supabase's reads and writes, to RDS, Valkey and the
  S3 buckets (through the VPC's S3 gateway endpoint);
- **red**: people's code, the sandboxes, and their only way out, the egress
  proxy;
- **grey, dashed**: deploying, images, secrets and logs.

The icons are AWS's own Architecture Icons. The drawings are made by
[`deploy/aws/diagrams`](../../deploy/aws/diagrams): change a root, change its
drawing there, and run `bash deploy/aws/diagrams/render.sh` (Docker; nothing is
installed here).

### One machine (`tiny/`)

![One EC2 instance in a single public subnet, reached through Route 53 or CloudFront and an Elastic IP. Caddy routes to the app, the notebook gateway and self-hosted Supabase; the lakehouse catalog, object store, Valkey, Spark Connect and the sandboxes run on the same instance, whose data volume is snapshotted daily](../../public/docs-shots/aws/aws-tiny.png)

Everything on one instance: Caddy answers on 80 and 443 and routes by path, and
every service the self-hosted installer runs, Supabase's own Postgres and
Realtime included, keeps its data on the 100 GB data volume. No NAT, no load
balancer, no RDS and no S3: the lake is the bundled object store on that disk.

### VMs behind a load balancer (`vm/`)

![The load balancer in the public subnets sends requests to an Auto Scaling group of VMs in the app subnets, each running the app, Supabase's gateway and services, the notebook gateway, docgen and js-sandbox. Sandboxes are Fargate tasks in the sandbox subnets, calling back through an internal load balancer and out only through the egress proxy and NAT. RDS is in the data subnets; the S3 buckets are reached through the gateway endpoint](../../public/docs-shots/aws/aws-vm.png)

Every VM runs the whole app with Docker, and there is no analytics tier: each
VM's app runs the scheduler, and a lease in the database keeps it to one at a
time. Sandboxes call back through the internal load balancer, which is also
where the egress proxy fetches its allow-list.

### Amazon ECS (`ecs/`)

![ECS services on an EC2 capacity provider in the app subnets: web, analytics, the notebook gateway and Supabase's task, with docgen, js-sandbox and the egress proxy on Fargate and Cloud Map naming them. Sandboxes are Fargate tasks in the sandbox subnets. RDS and, at medium and large, ElastiCache Valkey are in the data subnets](../../public/docs-shots/aws/aws-ecs.png)

The web tier scales on CPU and the analytics tier runs the scheduler. Tasks on
EC2 capacity spread over the zones; docgen, js-sandbox and the egress proxy run
on Fargate. Sandboxes call back to the app directly at `app.<name>.internal`,
the Cloud Map name. Valkey is added at the `medium` and `large` sizes only.

### Amazon EKS (`eks/`)

![An EKS cluster whose node groups sit in the app subnets: the app pool runs web, analytics, Supabase, the notebook gateway, docgen, js-sandbox, the egress proxy and the cluster add-ons; a tainted sandbox pool runs people's code; an optional GPU pool runs training. The load balancer reaches the pods through TargetGroupBindings. RDS is in the data subnets](../../public/docs-shots/aws/aws-eks.png)

The load balancer reaches the pods directly, through TargetGroupBindings, and
External Secrets copies the app's secret into the cluster. All three node pools
are in the app subnets: the sandbox pool is held in by NetworkPolicy (out only
to the egress proxy and the app) rather than by a subnet with no route out, and
the sandbox subnets are created but not used. Only the control plane's logs go
to CloudWatch; pod logs stay in the cluster.

## Before you start

- An AWS account and a role with administrator rights. Sign in with
  `aws sso login --profile <yours>` and `export AWS_PROFILE=<yours>`.
- Terraform 1.6 or later (or OpenTofu 1.6+).
- For `vm` and `ecs`: Docker with buildx, and the AWS CLI, where you run
  Terraform. The sandbox image is copied into your account's ECR: a Fargate
  sandbox has no route to the internet, so it cannot pull from ghcr.io. Or copy
  it yourself and pass `sandbox_image_override`.
- For `eks`: nothing more. Terraform installs the charts itself.
- A published release, e.g. `2.2.1` (see [Releasing](../RELEASING.md)).
- On Windows, where Docker Desktop will not start after the machine or Docker
  stopped abruptly (its error names an _Inference manager_, or a socket that
  _cannot be accessed_): quit it, delete `dockerInference`,
  `dockerEthernetVfkit` and `userAnalyticsOtlpHttp.sock` in
  `%LOCALAPPDATA%\Docker\run`, and start it again. They are left over from the
  last run, and it makes them anew.

### On a new AWS account

AWS holds a new account back in ways that stop an install part way. Settle
these first; each can take from minutes to a couple of days.

| What AWS holds back          | What it stops                                                                                                                                                   | What to do                                                                                                                                                           |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **8 vCPUs** of EC2 at once   | Any third host. `xsmall` uses all 8: two hosts and two NAT instances, two vCPUs each. A host that rolls or is added has no room                                 | Ask for 16 (below). `terraform plan` warns when the quota is too small for the size                                                                                  |
| **CloudFront distributions** | An install with no `domain_name`: creating the distribution answers `AccessDenied`, "your account must be verified before you can add new CloudFront resources" | Use `domain_name`, which needs no CloudFront, or ask AWS Support to verify the account. There is no way to check it beforehand, and no unencrypted way round it here |
| **Bedrock models**           | The first call to a model of another company's, and more than a few calls a minute                                                                               | Open each model you will use once in the Bedrock console, and ask for more tokens a minute if the quota is low ([Bedrock](#amazon-bedrock-with-no-keys-to-store))    |
| **Amazon SES**               | Mail to anybody whose address is not verified in SES: your colleagues' sign-ups and resets                                                                      | Ask for production access; a first answer takes up to 96 hours ([Mail](#mail))                                                                                       |

```bash
aws service-quotas get-service-quota --service-code ec2 --quota-code L-1216C47A --query Quota.Value
aws service-quotas request-service-quota-increase --service-code ec2 --quota-code L-1216C47A --desired-value 16
```

### A licence, for more than one user

Without a licence key the app has **one user**, the admin, on any size. The
users in the table below are what a size can carry, not what it may be used by.
Add a key under **Admin → Licence**, or set `AGENTSWARMS_LICENSE_KEY` with
`external_secrets` ([Provider keys](#provider-keys-and-other-secrets)).

## Deploy

```bash
cd deploy/aws/terraform/ecs        # or vm, or eks
terraform init
terraform apply -var release=2.2.1 -var admin_email=you@example.com -var size=dev -var deletion_protection=false
```

`size` picks a tier from [`deploy/aws/spec/sizes.json`](../../deploy/aws/spec/sizes.json):

| Size     | For                  | Highly available                                   | Base cost, a month (us-east-1)                |
| -------- | -------------------- | -------------------------------------------------- | --------------------------------------------- |
| `dev`    | trying a target out  | no: one of everything, one NAT, single-AZ database | about $160 (vm), $170 (ecs), $240 (eks)       |
| `xsmall` | up to about 10 users | yes, 2 AZs, with the fewest pieces                 | about $270 (eks and vm), $310 (ecs)           |
| `small`  | 10 to 50 users       | yes, 2 AZs                                         | about $560 (vm), $620 (eks), $625 (ecs)       |
| `medium` | 50 to 250 users      | yes, 3 AZs                                         | about $1,050 (vm), $1,150 (ecs and eks)       |
| `large`  | 250 to 1,000 users   | yes, 3 AZs                                         | about $1,800 (vm), $2,000 (eks), $2,100 (ecs) |

For one machine, about $115 a month, see [One machine (tiny)](#one-machine-tiny).
What `xsmall` on ECS is made of, at list prices in us-east-1 and 730 hours:

| Item                                                | A month  |
| --------------------------------------------------- | -------- |
| Two `m6g.large` hosts                               | $112     |
| Fargate: docgen, js-sandbox, egress proxy, two each | $58      |
| Four private endpoints in two zones                 | $58      |
| RDS `db.t4g.micro` Multi-AZ, 20 GB                  | $28      |
| Load balancer, before its capacity units            | $16      |
| Four public IPv4 addresses                          | $15      |
| 96 GB of gp3 disks                                  | $8       |
| Two `t4g.nano` NAT instances                        | $6       |
| Alarms and the dashboard                            | $5       |
| Secrets Manager and KMS                             | $2       |
| **Sum**                                             | **$310** |

One of the four endpoints is Bedrock's, about $15 here: `bedrock_private_endpoint
= false` leaves it out ([Bedrock](#amazon-bedrock-with-no-keys-to-store)). An
account's first ten alarms and three dashboards are free, so
[monitoring](#monitoring-and-alarms) may add less. To pay for less than the whole
month, [stop it for a while](#stopping-it-for-a-while).

The same base in other regions, in US dollars a month:

| Size     | Target      | N. Virginia `us-east-1` | London `eu-west-2` | Ireland `eu-west-1` | Frankfurt `eu-central-1` | Mumbai `ap-south-1` | Singapore `ap-southeast-1` |
| -------- | ----------- | ----------------------: | -----------------: | ------------------: | -----------------------: | ------------------: | -------------------------: |
| `tiny`   | one machine |                    $115 |               $125 |                $125 |                     $130 |                 $80 |                       $140 |
| `dev`    | vm          |                    $160 |               $175 |                $170 |                     $185 |                $155 |                       $195 |
| `dev`    | ecs         |                    $170 |               $190 |                $180 |                     $195 |                $155 |                       $210 |
| `dev`    | eks         |                    $240 |               $260 |                $255 |                     $265 |                $220 |                       $285 |
| `xsmall` | vm          |                    $270 |               $300 |                $295 |                     $310 |                $260 |                       $340 |
| `xsmall` | ecs         |                    $310 |               $350 |                $335 |                     $360 |                $280 |                       $385 |
| `xsmall` | eks         |                    $270 |               $290 |                $285 |                     $295 |                $250 |                       $320 |
| `small`  | vm          |                    $560 |               $635 |                $605 |                     $655 |                $600 |                       $750 |
| `small`  | ecs         |                    $625 |               $710 |                $670 |                     $730 |                $645 |                       $835 |
| `small`  | eks         |                    $620 |               $695 |                $670 |                     $715 |                $635 |                       $810 |
| `medium` | vm          |                  $1,050 |             $1,200 |              $1,150 |                   $1,250 |              $1,050 |                     $1,300 |
| `medium` | ecs         |                  $1,150 |             $1,300 |              $1,250 |                   $1,350 |              $1,150 |                     $1,450 |
| `medium` | eks         |                  $1,150 |             $1,300 |              $1,250 |                   $1,350 |              $1,100 |                     $1,400 |
| `large`  | vm          |                  $1,800 |             $2,100 |              $2,000 |                   $2,150 |              $1,750 |                     $2,200 |
| `large`  | ecs         |                  $2,100 |             $2,450 |              $2,300 |                   $2,500 |              $2,050 |                     $2,600 |
| `large`  | eks         |                  $2,000 |             $2,350 |              $2,250 |                   $2,400 |              $1,900 |                     $2,450 |

The numbers are worked out from AWS's public price list, read 2026-12-22, by
[`estimate.py`](../../deploy/aws/scripts/estimate.py), and kept in
[`estimates.json`](../../deploy/aws/spec/estimates.json): on demand, Graviton,
730 hours, before tax. For the prices of the day, or the breakdown of every size
and target, run it yourself (Python 3, no AWS account needed):

```bash
python deploy/aws/scripts/estimate.py --items
```

Sandboxes, data through the NAT, logs and S3 come on top, and so do model calls.
The costs are list prices, not a bill: the first week of a real install
is the check, and the users per size are estimates;
[one install was measured](#what-one-extra-small-install-carried). Every value in
a tier can be overridden; `monthly_budget_usd` adds an AWS Budget that e-mails
`admin_email` at 80% spent and at 100% forecast. `deletion_protection=false`
makes `terraform destroy` remove everything, the database and buckets
included: use it for a test, not for anything you want to keep.

An apply takes 25 to 40 minutes, most of it RDS and, on EKS, the cluster. In order:

1. The secrets are made, in AWS, by a Lambda; Terraform's state never holds them.
2. The database, the buckets and the load balancer come up.
3. A one-off deploy task (a Helm hook Job on EKS) prepares the database for
   Supabase, lets GoTrue and storage-api install their schemas, applies the
   migrations, and creates the first admin with a confirmed address.
4. Only then do the app's services start.

Then:

```bash
terraform output url
terraform output -raw admin_password_command | sh     # the admin's password
```

On Windows, without `sh` and `jq`, in PowerShell:

```powershell
terraform output -raw admin_password_command_powershell | Invoke-Expression
```

Sign in as `admin_email` with that password, and change it.

### The smallest highly available size

`xsmall` keeps what lets an install survive losing a machine or an AZ: a load
balancer, two of every service in two AZs, and a database with a standby in the
second. It saves on what does not change that:

- **NAT instances, not NAT gateways.** A NAT gateway is about $33 a month
  before any traffic, one per AZ. `xsmall` (and `dev`) run a `t4g.nano` NAT
  instance per AZ instead, about $7 each with its public address
  ([`modules/network`](../../deploy/aws/terraform/modules/network)). The app
  subnets route to a fixed network interface; an Auto Scaling group keeps one
  instance per AZ, and a replacement takes the interface over at boot
  (`nat.sh.tftpl`). If one fails, outbound traffic from its AZ (model calls,
  image pulls) pauses for the minute or two the replacement takes. Where a zone
  has no `t4g.nano` to give, the group takes the next size up by itself
  (`t4g.micro`, `t4g.small`, then `c6g.medium`); `nat_instance_type` sets the
  first choice. Pass `nat = "gateway"` for gateways at any size.
- **A micro database.** `db.t4g.micro`, Multi-AZ: 1 GB of memory and about 100
  connections. Performance Insights is off on it. If the logs say _too many
  connections_, move to `small` or override the class.
- **Small machines.** VMs and EKS on two `t4g.large`, ECS on two `m6g.large`.
  ECS gives each task a network interface of its own, and the `t` types cannot
  share theirs out (ENI trunking): a `t4g` host holds two tasks whatever its
  memory, and the rest wait for a place that never comes. A plan with a `t` type
  for `instance_type` is refused. The lakehouse engine in each web and analytics worker is held
  to 512 MB (`LAKEHOUSE_MEMORY_LIMIT`, from the size's `app_env`) and spills the rest to
  disk. On EKS the size lowers the chart's resource requests (`eks.requests`)
  so two copies of everything fit, and the sandbox pool starts from none
  (`sandbox_min = 0`): the first notebook after a quiet spell waits the few
  minutes a node takes to join.

### When AWS has none of a machine type

An availability zone can run out of one instance type for hours ("we currently
do not have sufficient capacity"). A group that knows one type then has no
machines, and nothing starts. So each group is given stand-ins, and takes the
first there is: the same architecture and vCPUs, at least the memory, never a
burstable type, and only those the region offers. The type you asked for is
always tried first.

| First choice                       | Then, in order, a machine a month (us-east-1)                                       |
| ---------------------------------- | ----------------------------------------------------------------------------------- |
| `m6g.large`, $56 (ECS at `xsmall`) | `m7g.large` $60, `m8g.large` $66, `r6g.large` $74, `r7g.large` $78                  |
| `t4g.large`, $49 (VMs at `xsmall`) | `m6g.large` $56, `m7g.large` $60, `m8g.large` $66, `r6g.large` $74, `r7g.large` $78 |
| `r7g.large`, $78 (`small`)         | `r6g.large` $74, `r8g.large` $86, `r6gd.large` $84, `r7gd.large` $99                |
| `r7g.xlarge`, $156 (`medium`)      | `r6g.xlarge` $147, `r8g.xlarge` $172, `r6gd.xlarge` $168, `r7gd.xlarge` $199        |
| `m7g.2xlarge`, $238 (`large`)      | `m6g.2xlarge` $225, `m8g.2xlarge` $262, `r6g.2xlarge` $294, `r7g.2xlarge` $313      |

- A stand-in stays until it is replaced. To go back to the first choice once AWS
  has it, end the stand-ins one at a time, waiting for the new one each time:
  `aws autoscaling terminate-instance-in-auto-scaling-group --instance-id <id> --no-should-decrement-desired-capacity`.
- `instance_type_fallbacks` is your own list, in order. `[]` allows none: the
  group then waits for the first choice.
- The database has one class (`db_instance_class`) and no stand-in. If AWS has
  none to give, an apply says so: apply again later, or name another class.
- **EKS** cannot change a node group's types in place. A cluster made by 2.2.1
  or earlier keeps its one type, and a plan says so; making its nodes again
  (`terraform apply -replace=aws_eks_node_group.app`) stops the app for some
  minutes.

### What one extra small install carried

Measured on 22 December 2026, on one `xsmall` install on ECS in Mumbai with
release 2.2.1 and two `c6g.large` hosts, which have half the memory of the
size's own. A short load test, one kind of action at a time and no pause
between them, so by our reckoning one of these callers is as busy as ten people
or more:

| At the same time          | Done          | Half took less than | One in twenty took over | CPU: web, Supabase, database |
| ------------------------- | ------------- | ------------------- | ----------------------- | ---------------------------- |
| 8 running lakehouse SQL   | 5.1 a second  | 1.5 s               | 2.1 s                   | 25%, 35%, 19%                |
| 16 running lakehouse SQL  | 9.7 a second  | 1.5 s               | 2.3 s                   | 44%, 59%, 28%                |
| 32 running lakehouse SQL  | 14.6 a second | 1.9 s               | 4.5 s                   | 69%, 93%, 49%                |
| 20 chatting with an agent | 0.84 a second | 22.8 s              | 24.9 s                  | 17%, 25%, 14%                |

- No request failed. A chat's time is nearly all the model's.
- Supabase's task filled first. In 2.2.1 the quarter of a CPU reserved for it was
  also the most it could have; it may now use what its host has free. That has
  not been measured again.
- An ETL run hardly loads the hosts: each is a Fargate task of its own, 40 to 60
  seconds of which is starting it.
- At rest the database has 100 to 160 MB of its 1 GB free and 110 to 141 MB in
  swap, which is as it should be, and three quarters of the hosts' CPU and memory
  is reserved.

From those, **estimates**, not measurements: about 70 people working at the same
moment if they read dashboards and ask now and then, 20 who work in it all day,
or 8 who run tool-using agents, notebooks and pipelines without a pause. And up
to about 250 MB in the database (some 25,000 passages of knowledge), datasets of
50,000 rows in a dashboard, and a million rows in a pipeline run. Beyond any of
these, take `small`, or a larger `db_instance_class` first.

### HTTPS

- **Your domain** (`domain_name`): give `route53_zone_id` and a certificate is
  made, validated and the name pointed at the load balancer; or give
  `certificate_arn` for an ACM certificate you have, and point the name
  yourself. The load balancer serves 443 and redirects 80.
- **No domain** (the default): CloudFront's `*.cloudfront.net` name, with its
  certificate, in front of the load balancer. The load balancer answers only
  CloudFront. Between the two the traffic is plain HTTP, so this is for trying
  it out; use a domain for anything real. CloudFront gives up on an answer
  whose first byte takes over 60 s, so a long chat turn or AI Analyst step
  sends its headers at 45 s and the rest when it is ready
  (`EARLY_HEADERS_AFTER_MS`, set for you). In 2.2.1 and earlier only chat did,
  and an analyst on a slow model failed with "BI call failed (504)".

### Provider keys and other secrets

Keep a model provider's key, or any setting you would not want in Terraform's
state, in a Secrets Manager secret of its own, made outside this stack, and name
it:

```bash
aws secretsmanager create-secret --name agentswarms-keys/openrouter --secret-string "<the key>"
terraform apply ... -var 'external_secrets={OPENROUTER_API_KEY="arn:aws:secretsmanager:us-east-1:123456789012:secret:agentswarms-keys/openrouter-AbCdEf"}'
```

The names are the app's settings ([`.env.example`](../../.env.example)), and the
secret holds the plain value. ECS and EKS read it when a container starts, a VM
when it boots. It survives `terraform destroy`. Leave it on the account's own
`aws/secretsmanager` key: this stack's key is deleted with the stack. To rotate
one, change the secret, then start the services again (`redeploy`, below, on ECS;
`kubectl rollout restart` on EKS; an instance refresh on VMs).

### Amazon Bedrock, with no keys to store

Every target connects Bedrock by itself. After an apply it is there for everyone
as a model provider, in the deployment's own region, called with the app's own
AWS role: nothing to create, no key to store. Each list of models shows what the
region offers, cross-region inference profiles included (`eu.anthropic…`,
`global.anthropic…`), which is the only way AWS offers some models.

**What the AWS account still has to do.** AWS lets an account use every model,
with three things to settle once:

| What                                                | Why                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open each model you will use once                   | A model of another company's (Anthropic, Meta, Mistral and others) is a subscription in AWS Marketplace, which the first call takes out. The app's role may not, on purpose. An administrator sends one message to it in the Bedrock console's playground; until then the app is told `AccessDeniedException` |
| Fill in the first-use form, for some of Anthropic's | Models earlier than Claude Opus 4.7 ask what you will use them for, once per account or organisation, in the same place                                                                                                                                                                                       |
| Ask for quota                                       | A new account may have few tokens a minute, or none, for a model: **Service Quotas → Amazon Bedrock**                                                                                                                                                                                                         |

**Who may use it, and who pays.** Everyone who can sign in, until you say
otherwise, and **what they use is billed to the AWS account this runs in**. Limit
it in the app: a rule under **Admin → IAM → Access** names the provider and a
pattern (`anthropic.claude-haiku*`, or `*` for all), and _Deny by default_ gives
nobody a model until a rule does ([IAM](../IAM.md)). `monthly_budget_usd` mails
you before the bill does. Somebody who saves a Bedrock connection with keys of
their own uses, and pays with, those.

**What the role may do.** List the models, call foundation models, and call the
inference profiles of this one region. A cross-region profile sends a request on
to other regions, and a `global` one to any: prompts leave the region with it,
which a policy of your organisation's may refuse. Imported and custom models and
provisioned throughput are not in it; add them with `app_policy_arns`.

**How the calls travel.** On `ecs`, `vm` and `eks`, over a private endpoint whose
policy admits the app's role only, so a sandbox in the same network cannot use
it. It costs about $15 a month in two zones. `bedrock_private_endpoint = false`
leaves it out, and the calls go out through the NAT, over TLS. Listing the models
goes that way in any case.

**Another region, or not at all.** `app_env = { BEDROCK_REGION = "us-east-1" }`
calls that region instead, through the NAT. In Hong Kong, where AWS has no
Bedrock, nothing is connected until you name one. `enable_bedrock = false` takes
the permission, the endpoint and the connection away; Bedrock then works with an
IAM user's keys, as on any other install.

On **tiny** the containers still cannot use the machine's role. A small service
on the machine hands the app, and nothing else, hour-long keys to a second role
that may do only this. It is not made where `app_env` holds an
`AWS_ACCESS_KEY_ID`: the app uses those keys first, and they may not be allowed
Bedrock.

### Web search, with no key to buy

Agents search the web through Amazon Bedrock AgentCore by default, with the
app's own role. There is nothing to create and no key to store. AWS gives an
organisation 5,000 searches a month free, then charges $7 for 1,000.

| `web_search_region` | What happens                                                        |
| ------------------- | ------------------------------------------------------------------- |
| `auto` (default)    | On, in this deployment's region, where AWS offers it; off elsewhere |
| a region            | On, in that region: what people search for leaves this one          |
| `off`               | Off                                                                 |

AWS offers it in `us-east-1`, `us-east-2`, `us-west-2`, `eu-west-1`,
`ap-southeast-2` and `ap-northeast-1` (December 2026), and not in London,
Frankfurt, Mumbai or Singapore. From those, name the region to use, for example
`web_search_region = "eu-west-1"`, once you have decided that searches may go
there. The role may call that one action in that one region, nothing more.

Firecrawl and Tavily stay as alternatives: each person can connect one under
**Integrations → Web search** and put it first, and an agent uses it when
AgentCore fails. Reading a page is not part of AgentCore's search: the app's own
reader does it, or Firecrawl where there is a key.

The `tiny` size does not have it. Its containers cannot use the machine's AWS
role, on purpose, and the role lent to the app there is for Bedrock's models
only; connect Firecrawl or Tavily.

### Single sign-on, with IAM Identity Center or another provider

SAML is on in every target, `tiny` included, with a signing key made once and
kept with the install's other secrets. Nothing changes until you add a provider
under **Admin → IAM → SSO**. Use your own domain first: the addresses below are
part of what the provider trusts, and a CloudFront or load balancer name changes
when a stack is made again. More than one user needs a licence.

`terraform output single_sign_on` gives the two addresses every provider asks
for:

| It asks for                                                                             | Give it    |
| --------------------------------------------------------------------------------------- | ---------- |
| Identity Center: _Application ACS URL_. Okta: _Single sign-on URL_. Entra: _Reply URL_  | `acs_url`  |
| Identity Center: _Application SAML audience_. Okta: _Audience URI_. Entra: _Identifier_ | `audience` |

**With AWS IAM Identity Center.** It must be an **organization** instance: an
account instance does not offer customer managed SAML applications. AWS lets
such an application be made in the console only (not by API, CloudFormation or
Terraform), so this part is by hand:

1. In IAM Identity Center: **Applications → Customer managed → Add
   application**, _I have an application I want to set up_, **SAML 2.0**.
2. Under _Application metadata_, _Manually type your metadata values_: the two
   addresses above. Download the **IAM Identity Center SAML metadata file**, then
   **Submit**.
3. **Actions → Edit attribute mappings**:

   | User attribute in the application | Maps to this value   | Format       |
   | --------------------------------- | -------------------- | ------------ |
   | `Subject`                         | `${user:email}`      | emailAddress |
   | `email`                           | `${user:email}`      | unspecified  |
   | `name`                            | `${user:name}`       | unspecified  |
   | `given_name`                      | `${user:givenName}`  | unspecified  |
   | `family_name`                     | `${user:familyName}` | unspecified  |

4. **Assign users and groups**: only they can sign in.
5. In AgentSwarms, **Admin → IAM → SSO → Add provider → AWS IAM Identity
   Center**: upload the metadata file and name your email domains. The dialog
   shows the same steps, the two addresses with copy buttons, and the mappings.
6. Sign in once through it (_Continue with single sign-on_ on the sign-in page),
   then turn on **Require SSO** if you want.

Identity Center sends no SCIM to applications: SCIM goes into it, from another
directory, not out of it. So people are made here the first time they sign in,
and take a seat then. Someone who leaves is unassigned in Identity Center, which
stops new sign-ins, and deactivated in **Admin → IAM → Users**, which ends their
sessions at once and frees their seat. Groups are not sent either: put people in
groups in the app. When Identity Center's certificate is renewed, edit the
provider and upload the new metadata file.

**With Okta**: the same two addresses, _Name ID format_ **EmailAddress**,
_Application username_ **Email**, and two attribute statements for the person's
name. The Add provider dialog has the steps under _Okta_, and
[the IAM guide](../IAM.md#okta-step-by-step) has all of it, provisioning
included. It was set up on a real Okta org.

**With Auth0**: the first address alone, as the _Application Callback URL_ of the
_SAML2 Web App_ addon. Turn off sign-ups in its database connection: an address
Auth0 has not verified opens nothing here. [All of
it](../IAM.md#auth0-step-by-step), from a real tenant.

**With Active Directory or LDAP**: through one of the providers here, or one you
run yourself in the same network, which then need not be on the internet:
[the IAM guide](../IAM.md#active-directory-and-ldap).

**With Microsoft Entra ID or Google Workspace**: the same two addresses, the
email address sent as the Name ID or as an `email` attribute, and the provider's
metadata URL or file under _Entra ID, Google or another_.

Okta and Entra can also push people and groups by SCIM, which makes and
deactivates accounts before anyone signs in (Admin → IAM → SSO → Provisioning).
Their servers call the app, so it must be reachable from the internet over
HTTPS.

Whichever the provider:

- An account that already exists on one of its domains, made by an admin or by
  SCIM, signs in through it **into that account**, with its groups, seat and
  work. Auth on its own would have made a second, empty one.
- An account somebody **signed up themselves** is opened only if its address was
  confirmed from the mail. A deployment that sends no mail cannot confirm any, so
  the ones already there are listed under the provider (_N accounts not linked →
  Review_): link those you know. Until then their single sign-on is refused and
  their password still works. See [IAM](../IAM.md).
- The **root admin** keeps its password and is never signed in by single
  sign-on: if the provider is down, or vouches for the wrong person, the
  workspace stays yours. An SSO sign-in with its address is refused.
- An address that is not on one of the provider's domains is refused, whatever
  the provider says.
- **Require SSO** refuses every other way in on the server, not only on the
  sign-in page: password and social sign-ins get no token, and a session begun
  with one ends at its next refresh, within the hour. The root admin is not held
  to it (`/login?native=1`).

`deploy/ci/sso-scim/run.sh` shows all of it on a real GoTrue with Keycloak as
the provider, set to send what Identity Center sends. It has not been tried
against a real Identity Center.

### Mail

One setting covers every message: the app's own (reports, alerts, approvals,
budget warnings) and sign-in mail (confirmations, password resets,
invitations), which the sign-in service hands to the app, signed. On `ecs`, `vm`
and `eks` it is **Amazon SES** unless you say otherwise. The app calls SES with
its own role, limited to one sender, so there is no password to make or store.

| What you pass                       | The sender              | What is left to do                                                              |
| ----------------------------------- | ----------------------- | ------------------------------------------------------------------------------- |
| `domain_name` and `route53_zone_id` | `no-reply@` your domain | nothing: the DKIM records are made for you                                      |
| `domain_name`, its DNS elsewhere    | `no-reply@` your domain | publish the three CNAME records in `terraform output mail_dns_records`          |
| neither                             | your `admin_email`      | open the link AWS mails to that address. Fine for trying it; use a domain later |

`terraform output mail` says which of these you have. `email_from` names another
sender.

**A new SES account is in its sandbox.** It delivers only to addresses verified
in SES, at most 200 messages a day and one a second, so your colleagues'
sign-ups get nothing until AWS lifts it. Ask once for each account and region,
in the SES console under **Account dashboard → Request production access**, or:

```bash
aws sesv2 put-account-details --region us-east-1 \
  --production-access-enabled --mail-type TRANSACTIONAL \
  --website-url https://agents.example.com \
  --use-case-description "Sign-up confirmations, password resets and reports for our own staff" \
  --contact-language EN
```

AWS gives a first answer within 96 hours. Until then, verify a colleague's address in
the console to let them sign up, or add them under Admin → IAM with a password.

SES costs $0.10 for 1,000 messages and $0.12 for each GB attached (accounts new
to SES since July 2026 start on a plan at $0.16 for 1,000), so it adds cents to
the estimates above.

Other ways, with `email_provider`:

- **`smtp`**: any SMTP server. Pass `smtp = { host, port, user, from,
password_secret_arn }`, the password in a Secrets Manager secret of its own.
  Setting `smtp` is enough; an install that has it keeps it.
- **`resend`**: put `RESEND_API_KEY` in `external_secrets`, and set `email_from`
  to an address on the domain verified with Resend. An install that has the key
  keeps using it.
- **`none`**: no mail. The admin can sign in, and people the admin adds can;
  sign-ups wait for a confirmation that never arrives.

Set `email_identity_exists = true` when the account has already verified the
sender in that region, from another deployment or by hand; AWS refuses a second
identity of the same name.

| You see                                          | Why, and what to do                                                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apply` stops: the email identity already exists | The account has it. Set `email_identity_exists = true`.                                                                                                 |
| "The message could not be sent" when signing up  | The app's log has the reason, in a line that starts with `[auth-email]`.                                                                                |
| The log says SES is still in its sandbox         | The address is not verified in SES, and the account has no production access yet.                                                                       |
| The log says SES has not verified your domain    | The DKIM records are missing, or not visible yet. `aws sesv2 get-email-identity --email-identity your-domain` shows their state.                        |
| Messages arrive in spam                          | Send from a domain, not from a personal address, and publish a DMARC record: a TXT at `_dmarc.your-domain` reading `v=DMARC1; p=none`, then tighten it. |

On **tiny** the app's containers cannot use the instance's role, so SES through
the role is not available there. Set `SMTP_*` or `RESEND_API_KEY` in
`/opt/agentswarms/app/.env` on the machine, as [INSTALL.md](../INSTALL.md)
describes, and run `docker compose up -d` there. The SMTP credentials SES makes
work too. An upgrade keeps what you set.

## One machine (tiny)

[`deploy/aws/terraform/tiny`](../../deploy/aws/terraform/tiny) runs everything
on one EC2 instance, for about $115 a month: the install a single VM or a
laptop gets from [`scripts/setup-selfhosted.sh`](../../scripts/setup-selfhosted.sh)
(self-hosted Supabase and every AgentSwarms service), from the release's
published images, with Caddy in front for HTTPS. It is for a team of a few,
and it is not highly available.

```bash
cd deploy/aws/terraform/tiny
terraform init
terraform apply -var release=2.2.1 -var admin_email=you@example.com
terraform output url
terraform output -raw admin_password_command | sh     # once the install has finished
```

What it builds:

- a VPC with one public subnet, a security group open on 80 and 443 (with a
  domain) or on 80 to CloudFront only (without one), and no SSH;
- a `t4g.xlarge` (4 vCPU, 16 GB) with a fixed address, and EC2's automatic
  recovery onto healthy hardware;
- a separate 100 GB data disk at `/opt/agentswarms`, holding Docker's data root
  (images, containers and volumes, so the database and the lake), the checkout
  and every setting, snapshotted daily (Data Lifecycle Manager, last 7 kept);
- a Secrets Manager secret the install puts the first admin's password in;
- a Session Manager document and association that run `agentswarms-converge`
  on the machine whenever `release` or `app_env` changes;
- a role that may call Bedrock's models and nothing else, for the app;
- without `domain_name`, a CloudFront distribution in front, which the machine
  answers only when a request carries its secret header.

The first boot (`boot.sh.tftpl`, log in `/var/log/agentswarms-boot.log`)
mounts the data disk, installs Docker with its data root there, Docker Compose
(pinned, checksum checked), git and Node.js 22, starts Caddy, then runs
`agentswarms-converge` (`converge.sh.tftpl`). That checks out the release's
tag, sets the settings in `.env`, runs `setup-selfhosted.sh --yes` against
Supabase on the machine itself, then gives Supabase and the app the public
address. The whole install takes about 25 minutes from `apply`.

Caddy routes the one address: `/auth/v1`, `/rest/v1`, `/storage/v1` and
`/realtime/v1` to Supabase's gateway on port 8000, `/nbgw` to the notebook
gateway on 8090, and everything else to the app on 8080. The instance metadata
answers one network hop only, so containers, sandboxes among them, cannot use
the machine's role. The app alone is handed keys to a role of its own, for
[Bedrock](#amazon-bedrock-with-no-keys-to-store).

**What it gives up.** A hardware fault is minutes of downtime while EC2 moves
the instance. An AZ outage is downtime until the AZ is back, or until a
snapshot is restored in another. An upgrade is a few minutes offline. Training
jobs are held to 4 GB (`ML_TRAIN_MEM_LIMIT_MB`) so they fit beside everything
else.

**Upgrades and settings.** Change `release` (or `app_env`) and apply. The
association runs `agentswarms-converge` with the new values: for a new release
it snapshots the data disk first, then checks out the new tag and reruns the
installer, which keeps every secret, applies the new migrations and pulls the
new images. Settings alone only restart. The run's output is in Systems
Manager, State Manager, under the association's history. Snapshots taken before
an upgrade are not rotated: delete old ones yourself.

**Restoring.** A restore is a new install from a snapshot, in any AZ of the
region, under a new `name` (or after destroying the old stack):

```bash
aws ec2 describe-snapshots --owner-ids self \
  --filters Name=tag:agentswarms:stack,Values=agentswarms \
  --query 'Snapshots[].[SnapshotId,StartTime,Description]' --output table
terraform apply -var release=2.2.1 -var admin_email=you@example.com \
  -var name=agentswarms-restored -var data_snapshot_id=snap-0123456789abcdef0
```

The new machine finds the install on its disk, gives it its own address and
starts it; the admin's password is the old one. A snapshot is taken while the
database runs, as if the power went, and PostgreSQL replays its log when it
starts, as after a crash.

**Stopping it for a while.** Stop the instance, and start it again: everything on
it starts by itself. While it is stopped you pay for its disks and its address,
about $14 a month.

```bash
aws ec2 stop-instances --instance-ids "$(terraform output -raw instance_id)"
aws ec2 start-instances --instance-ids "$(terraform output -raw instance_id)"
```

## Day two

- **Upgrade**: `terraform apply -var release=<new>`. The deploy task migrates
  first, then the services roll. ECS rolls back by itself when the new tasks
  fail their health checks, and EKS when the deploy Job or the pods fail
  (`helm --atomic`). VMs are replaced by an instance refresh that keeps half
  of them serving.
- **Roll back**: apply the previous release. Migrations are written to be read
  by the release before them (docs/RELEASING.md), so the older app runs on the
  newer schema. A migration that went wrong is a restore: RDS point-in-time
  recovery to just before the upgrade.
- **Scale**: the web tier scales on CPU (target tracking on ECS and VMs, the
  HPA on EKS). ECS adds instances through its capacity provider; EKS adds
  nodes with Cluster Autoscaler, in the app pool and the sandbox pool apart.
- **Logs**: CloudWatch Logs, under `/agentswarms/<name>/` on VMs and ECS. On EKS
  only the control plane's logs go to CloudWatch; read pod logs with `kubectl
logs`.
- **Shell**: `aws ssm start-session --target <instance>`. No SSH ports are open.
- **Start the services again** (ECS): `terraform apply -var redeploy=$(date +%s)`,
  with your other variables. For services ECS gave up on: when their first tasks
  fail, its circuit breaker stops them, and an apply with nothing else changed
  leaves them stopped.
- **Tear down**: `terraform destroy`. With `deletion_protection` on, the
  database keeps a final snapshot and the buckets and secret stay. It takes the
  services down first, then the hosts, and the way out to the internet last: a
  task still stopping needs it to say so. (Releases up to 2.2.1 could take the
  NAT away first and wait for ever; there, set each service's desired count to 0
  and wait for its tasks to go before destroying.) If the install is stopped,
  start it first.

### Coming from 2.2.1 or earlier

The first apply of a later release does this beside the upgrade itself. Read the
plan; each has a switch.

| What changes                                                                                             | The switch                                                   |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Bedrock is connected: a permission for the app's role, and a private endpoint (about $15 a month)        | `enable_bedrock = false`, `bedrock_private_endpoint = false` |
| Alarms, and a dashboard (at most $5 a month). AWS mails `admin_email` a link to confirm                  | `monitoring = false`                                         |
| The groups of machines take stand-ins when AWS has none of their type. Those running stay as they are    | `instance_type_fallbacks = []`                               |
| The app's server reaches Supabase inside the network, not through the public address; browsers as before | none                                                         |

An install that had `enable_bedrock = true` keeps its endpoint.

### Stopping it for a while

On `ecs` and `vm`, one command stops what costs most and one starts it again. The
database, the buckets, the key, the secrets and the address all stay.

```bash
cd deploy/aws/terraform/ecs        # or vm
bash ../../../aws/scripts/power.sh stop
bash ../../../aws/scripts/power.sh start
bash ../../../aws/scripts/power.sh status
```

Run it where you run Terraform, with the same AWS sign-in, after one apply of a
release that has it (it reads `terraform output power`). It works in Git Bash on
Windows.

- **Stopping** takes 10 to 20 minutes: the services, then the machines, the NAT
  and the database, each once the one before is gone. It ends running notebooks,
  sandboxes and pipeline runs, and schedules do not run until it is started.
- **Starting** takes 15 to 25 minutes, most of it the database. AWS gives a
  stopped database's machine to others, so now and then it has none for it
  (`InsufficientDBInstanceCapacity`). The script asks again every 45 seconds for
  half an hour; if it gives up, nothing is lost: run it again later.
- **AWS starts a stopped database by itself after seven days.** For longer, run
  `stop` again each week: it stops the database alone.
- **Do not apply or destroy while it is stopped.** A plan warns you. Start it
  first.

The times are estimates, and the script has been tested against a stand-in for
the AWS CLI, not yet on a real account.

What is still billed on `xsmall`, about $100 of its $310 a month: the private
endpoints ($58), the load balancer ($16), the public addresses ($15), the
database's disk, the alarms, the key and the secrets. NAT gateways (`small` and
up), Valkey (`medium` and up) and the VMs' internal load balancer stay too.

EKS has no such command: its control plane is $73 a month whether or not
anything runs on it.

### Monitoring and alarms

`ecs`, `vm` and `eks` come with CloudWatch alarms, which write to `admin_email`,
and one dashboard (`terraform output monitoring` has its address).
**AWS mails that address a link to confirm first; until somebody follows it, no
alarm is sent.** An alarm writes when it starts, not when it is over. None of them
is on while a healthy install is at rest.

| Alarm              | It writes when                                                                     | On `xsmall`        | Where   |
| ------------------ | ---------------------------------------------------------------------------------- | ------------------ | ------- |
| `db-memory`        | less than 7.5% of the database's memory is free, for 10 minutes                    | under 77 MB        | all     |
| `db-swap`          | it has more than a fifth of its memory in swap (512 MB at most), for 15 minutes    | over 205 MB        | all     |
| `db-connections`   | it has over 80% of the connections its class allows, for 10 minutes                | over 67            | all     |
| `db-write-latency` | writing to its disk takes over 50 ms, for 10 minutes                               |                    | all     |
| `db-credits`       | it has used six hours more CPU than its class earns (burstable classes, `db.t…`)   | 72 credits         | all     |
| `slow`             | one request in twenty to Supabase takes over 3 seconds, for 10 minutes             |                    | all     |
| `errors`           | over 1% of requests, and more than five, fail with a 5XX answer in 5 minutes       |                    | all     |
| `unhealthy-…`      | a copy of the app, Supabase or the notebook gateway fails its check for 10 minutes |                    | all     |
| `app-hosts-cpu`    | the machines are over 80% busy, for 15 minutes                                     |                    | all     |
| `web-cpu`          | web is over 75% of the CPU reserved for it, for 10 minutes: it has no more to add  |                    | ecs     |
| `supabase-cpu`     | Supabase is over 100% of the CPU reserved for it, for 10 minutes                   | over a quarter CPU | ecs     |
| `hosts-full`       | a task has waited 15 minutes for a host with room                                  |                    | ecs     |
| `fargate-quota`    | Fargate runs over 80% of the vCPUs the account may use                             |                    | ecs, vm |

The database's thresholds follow its class (`db_instance_class`). The dashboard
shows the same figures over time, with memory, what the hosts have reserved, and
what chats cost in models each hour.

At list price it is up to $5 a month: $0.10 for each metric an alarm watches, and
$3 for the dashboard. An account's first ten alarms and three dashboards are
free. `monitoring = false` leaves all of it out. For money, set
`monthly_budget_usd`.

## What it builds, and why

### Network

Four subnets per AZ:

- **public**: the load balancer and the NAT gateways;
- **app**: the app, Supabase's services and the egress proxy. The app's server
  calls Supabase here directly, on `ecs` and `vm`, and browsers through the load
  balancer;
- **sandbox**: users' code on VMs and ECS, with no route out at all;
- **data**: RDS, and Valkey on ECS at `medium` and `large`, with no route out.

On VMs and ECS a sandbox reaches three things: the egress proxy, the app (for
its callbacks), and the VPC endpoints for ECR, Logs and S3, which is how it
starts. On EKS the sandbox pods run on a tainted node pool in the app subnets,
and NetworkPolicy, not the subnet, keeps them to the egress proxy and the app.

### Sandboxes

- **VM and ECS**: a Fargate task per sandbox (`NOTEBOOK_RUNTIME_BACKEND=ecs`).
  - The task has no IAM role, a read-only root, and every capability dropped.
  - It starts with a one-time nonce, never its secrets: CloudTrail records the
    `RunTask` request. The sandbox trades the nonce at the app for its
    environment, once ([the runtime doc](../DEVELOPER_WORKSPACE_RUNTIME.md)).
- **EKS**: a pod per sandbox on a node pool that is tainted for them.
  - The pods sit in a namespace with a quota.
  - A NetworkPolicy, enforced by the VPC CNI, lets them reach DNS, the egress
    proxy and the app, and nothing else.

### Model serving

A deployed model's warm endpoint is, by default, sandboxes the app starts and
scales: Fargate tasks on VM and ECS, pods on EKS. On EKS,
`serving_kserve = true` installs cert-manager and KServe v0.21.0 (Standard
mode, no ingress) and turns on the chart's `serving.kserve`. Each endpoint is
then an InferenceService whose pods a HorizontalPodAutoscaler scales on CPU,
with the Cluster Autoscaler adding nodes underneath.

- Predictor pods have no IAM role and no route to S3. A pod asks the app for
  its own model, proving which endpoint it is with that endpoint's port token,
  because it runs the model's own code.
- The `agentswarms-serving` namespace has a quota, and a NetworkPolicy lets
  predictors be reached by the app and reach only the app.

See [Warm endpoints on KServe](../DEPLOYMENT.md#warm-endpoints-on-kserve).

### GPU training

On EKS, `gpu_node_max = 2` (any number above 0) adds a third node pool, of GPU
instances (`gpu_instance_types`, default `g6.xlarge`: one NVIDIA L4, 24 GB).
Fargate has no GPUs, so the VM and ECS targets train on CPUs only.

- **It scales from zero.** No GPU node runs until a training job asks for a
  GPU. Cluster Autoscaler then adds one, which takes a few minutes. The job's
  log says it is waiting for a node with a free GPU, quoting the scheduler.
  The pool's Auto Scaling group carries the autoscaler's node-template tags,
  because from zero there is no node for the autoscaler to read.
- **Only GPU work lands there.** The pool carries the sandbox taint and an
  `nvidia.com/gpu` taint, so the app and CPU sandboxes stay off it.
- **The NVIDIA device plugin** (chart 0.20.1) runs on the pool only. EKS's
  NVIDIA AMI (`AL2023_x86_64_NVIDIA`) brings the driver and the container
  toolkit.
- **What uses the GPU.** A classification or regression search adds XGBoost as
  a candidate, trained on the GPU.
  - With the search spread over several workers, only the worker dealt XGBoost
    asks for a GPU.
  - Imports, forecasts, predictions and the other candidates never ask for one.
  - The model is saved to answer on a CPU, so warm endpoints, KServe and batch
    predictions need no GPU.
- **`train_gpus`** (default 1) is how many GPUs that sandbox asks for. Admin →
  Developer runtime → Training GPUs overrides it.

[Testing GPU training](#testing-gpu-training) is the checklist for a first
apply.

### Egress

The proxy fetches the allow-list from the app (`NOTEBOOK_EGRESS_MODE=pull`).
Unlike Compose's proxy, it refuses private addresses unless they are listed by
IP. In a VPC those are the database and the app.

### The scheduler

On ECS and EKS the analytics tier runs it (`APP_ROLE=analytics`) and the web
tier never does. VMs have no analytics tier: each VM's app runs it. Either way a
lease in the database keeps it to one at a time across the fleet.

### Health checks

The load balancer asks the app `/api/health/ready?scope=local`, which does not
depend on the database. A database failover then does not take every target out
of the pool at once.

It asks Supabase's gateway `/gateway/health`, which the gateway answers only when
GoTrue (`/health`), PostgREST (its admin server's `/live`, port 3001) and
storage-api (`/status`) each answer theirs. A VM, task or pod whose services
died or hung is taken out of rotation, and on VMs and ECS replaced, instead of
failing its share of sign-ins and API calls. None of these needs the database
either, for the same reason. On EKS each Supabase pod also has its own probes:
liveness restarts a hung process; readiness is GoTrue's `/health`,
storage-api's `/status` and PostgREST's `/ready` (which does wait for the
database: a PostgREST with no schema cache has nothing to serve). The gateway
pod's readiness asks `/gateway/alive`, the gateway alone, so one service down
does not unready every gateway, and every route with it.

### Zones

Every service runs at least two copies from `xsmall` up, spread over the zones.
On ECS with EC2 capacity the app's and Supabase's services place one task per
zone before any zone gets a second (Fargate spreads over the subnets' zones by
itself). On EKS the app's and Supabase's pods spread over zones, then nodes, and
a disruption budget keeps one of each running through a node drain.

### Database TLS

RDS refuses unencrypted connections (`rds.force_ssl`). storage-api also checks the
database's certificate against Amazon's authority for the region, which Terraform
reads from [AWS's trust store](https://truststore.pki.rds.amazonaws.com/) when it
plans; without it storage-api refuses to connect. On VMs GoTrue and PostgREST check
it too. On ECS and EKS those two use `sslmode=require`: encrypted, without checking
whose certificate it is, because they take an authority only from a file.

### What RDS does without

RDS's admin is not a superuser, and the deploys answer for what that leaves out:

- **A role called `postgres`.** GoTrue's migrations grant to it by name. The
  bootstrap creates one nobody can sign in as.
- **Ended sessions.** PostgREST asks `public.check_request_token` before each
  request, so signing out or being suspended ends a token at once and not when it
  expires. A superuser sets that in the database; here it is
  `PGRST_DB_PRE_REQUEST` on PostgREST.
- **`pg_cron`, `pgmq` and `supabase_vault`.** Migrations that mention them skip
  them, and the deploy's log says so. Nothing is lost: the app's scheduler runs
  every purge and clean-up (how long each is kept is under Admin → IAM →
  Settings), and nothing uses the other two.

### Lakehouse

The DuckLake catalog is a second database (`lakehouse_catalog`) on the same RDS,
with its own role. The data is in the lake bucket, signed with the app's
role: no access keys.

## Rehearsing it on AWS Emulator

Before an apply on a real account, run it against
[AWS Emulator](https://github.com/aws/aws-emulator) on your own machine. Every
call goes to an emulated account (`000000000000`), nothing reaches AWS, and
nothing costs anything:

```bash
bash deploy/aws/emulator/run.sh ecs apply /tmp/emu-ecs      # or vm, eks or tiny; then destroy
SIZE=xsmall bash deploy/aws/emulator/run.sh ecs apply /tmp/emu-ecs   # a size other than dev
```

It needs Docker, Terraform, curl and Python 3.9 or later. It builds the
emulator's image once (a pinned package, its signature checked), starts it, and
applies a copy of the root; the repository is never changed. It finds what
`terraform validate` cannot:

- requests AWS refuses, such as a character a field does not allow;
- a plan that only works once something exists;
- resources in an order that does not work, on the way up and on the way down.

Its first run found two, both fixed in R484 with a test each: a count that
could not be planned before the network existed, and security group
descriptions with an apostrophe, which EC2 refuses. Then `ecs` applied all 169
resources, `vm` all 139, and `eks` its 96 AWS ones.

For R622 it applied `ecs` at `xsmall` (178 resources: a NAT instance, its
fixed network interface and its Auto Scaling group in each AZ, the app routes
pointing at the interfaces) and `tiny`, and found one more: Data Lifecycle
Manager refuses a colon in a policy's description, which `validate` cannot see
when the text holds the stack's name.

It also showed something it was not believed about: that every later plan would
replace the Cloud Map services. That was put down to the emulator and worked
around in its copy, and it was true of AWS, where replacing one fails. The
modules now leave that setting alone, and the workaround is gone. **Plan again
after an apply, and read what it wants to change.**

On 2026-12-20, after the first install on a real account, it applied `ecs` at
`xsmall` again (179 resources): both NAT groups up before anything that needs
them, the quota warning shown, and a second plan that replaced nothing.

What it cannot show: containers starting, DNS, certificates, or anything inside
Kubernetes. On `eks` it applies only the AWS resources, not the Helm releases.
The emulator is not AWS either, and where it differs, the work copy bends
instead of the roots. Each override is in `deploy/aws/emulator`:

| Difference                                                                                                                       | What the rehearsal does                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Revoking a new security group's default egress rule fails ([aws/aws-emulator#46](https://github.com/aws/aws-emulator/issues/46)) | `shim.py`, a local proxy, drops the ports AWS ignores                                                                                |
| S3 bucket tags go to an unresolvable host ([aws/aws-emulator#56](https://github.com/aws/aws-emulator/issues/56))                 | Terraform reaches the emulator only through that proxy                                                                               |
| No AWS-managed CloudFront prefix list                                                                                            | `seed.tf.tmpl` makes a stand-in, and the edge module reads it                                                                        |
| A Lambda cannot call ECS, and no container runs                                                                                  | The deploy task's Lambda is a stand-in that checks its input and answers success                                                     |
| RDS does not report log exports or the Performance Insights key                                                                  | Nothing: every plan shows one in-place change to the database                                                                        |
| ECS cannot delete a capacity provider                                                                                            | Nothing: an `ecs` destroy stops there, with the cluster, its instances' group and the VPC left                                       |
| Auto Scaling cannot delete a scaling policy                                                                                      | Nothing: a `vm` destroy stops there. `terraform state rm module.app.aws_autoscaling_policy.cpu` in the work copy, then destroy again |
| No AWS-managed CloudFront prefix list, read by the `tiny` root itself                                                            | `overrides/root-tiny.tf.tmpl` points it at the same stand-in                                                                         |
| RunInstances refuses an instance with no zone, though AWS takes it from the subnet                                               | The same override names the subnet's zone                                                                                            |
| Reading a burstable (`t4g`) instance asks for its CPU credits, which the emulator does not implement                             | The same override runs an `m7g.xlarge` instead                                                                                       |
| Which types a region offers, private endpoints by zone, CloudWatch alarms and SNS have not been tried on it                      | The run passes `instance_type_fallbacks=[]`, `bedrock_private_endpoint=false` and `monitoring=false`                                 |
| Reading an SSM document asks for its permissions, which the emulator does not implement                                          | A `tiny` run targets everything but the converge document and its association                                                        |

The proxy changes signed requests, so the emulator runs with request signing
checks off. Delete each override when the emulator fixes what it is for.

## Testing it

What to check after an apply:

1. **Sign in.** Then Admin → Developer runtime → Run preflight: every check passes.
2. **A sandbox.** A notebook runs a cell. A batch job (an ETL run on the Python
   engine) succeeds, and its logs show in Runs.
3. **The lake.** Upload a CSV to the lakehouse and query it.
4. **Autoscaling.**
   - Put load on the web tier (k6, or hey, against `/`) and watch it scale out,
     in ECS service events or `kubectl get hpa`.
   - Watch new instances or nodes arrive when tasks or pods cannot be placed.
5. **Failover.** Reboot RDS with failover (Multi-AZ sizes). Sign-ins resume
   within about two minutes, and no task is replaced.

## Testing GPU training

GPU training is unit-tested and driven without a GPU: on Docker with no NVIDIA
runtime, and with XGBoost's CUDA build on a CPU. That shows what happens when
there is no GPU. Only a real GPU node shows the rest, so on the first EKS apply
with a GPU pool, check each of these. Expect about $1 an hour while a
`g6.xlarge` runs, and nothing while the pool is at zero.

1. **Quota first.** A new account's GPU quota is often 0, and a node group with
   no quota applies fine and then never starts a node:

   ```bash
   bash deploy/aws/scripts/gpu-preflight.sh us-east-1 g6.xlarge 2
   ```

   It checks the type (an NVIDIA GPU, x86), that the cluster's zones offer it,
   and the "Running On-Demand G and VT instances" vCPU quota. When the quota is
   short, it prints the increase request to send.

2. **Apply** with `gpu_node_max = 2` (and `gpu_capacity_type = "SPOT"` to pay
   less). Then
   `kubectl get nodes -l agentswarms.io/pool=gpu` lists no nodes, and
   `kubectl -n kube-system get ds nvidia-device-plugin` shows 0 desired.
3. **A training job.** Train a classification model on a few thousand rows of
   a sample dataset (Machine learning → New model).
   - The job's log says `waiting to start: Waiting for a node with a free GPU`
     for a few minutes while a node joins.
   - `kubectl get nodes -l agentswarms.io/pool=gpu` shows it, and once the
     device plugin is up, `.status.allocatable` lists `nvidia.com/gpu: 1`.
4. **The log names the GPU.** For example:
   `GPU: 1 requested, 1x NVIDIA L4 (22 GiB each, driver 580.xx); training uses it`.
   - The leaderboard has an `xgboost` row marked **GPU**.
   - The version's Lineage card shows the GPU, and which candidate trained on it.
5. **It answers on a CPU.** Promote the version if XGBoost won, then:
   - Try it on the Overview tab;
   - deploy a warm endpoint;
   - run a batch prediction.

   None of them runs on the GPU pool:
   `kubectl get pods -n agentswarms-sandboxes -o wide` shows them on the sandbox
   nodes.

6. **The pool empties.** 10 to 20 minutes after the job (Cluster Autoscaler's
   scale-down delays), the GPU node goes, and the pool is back to zero.
7. **Waiting ends cleanly.**
   - **Cancel a job while it waits:** its pending pod goes, and no GPU node
     stays up for it.
   - **Ask for more GPUs than there is quota for:** run two training jobs at
     once with `gpu_node_max` above what the quota allows. The second job's
     log keeps saying it is waiting, and the node group's Auto Scaling activity
     names the quota.

If step 4 says the GPU was not usable, the note after it is XGBoost's or
nvidia-smi's own words. The usual causes:

- the device plugin is not running on the node;
- the AMI's driver is older than 525, which XGBoost's CUDA 12 build needs.
