import { createFileRoute } from "@tanstack/react-router";
import {
  C,
  Callout,
  Code,
  DocLink,
  DocsHeader,
  FieldList,
  H2,
  H3,
  NextPrev,
  P,
  Shot,
  Steps,
  Table,
  UL,
} from "@/components/docs/DocsShell";

export const Route = createFileRoute("/docs/self-hosting_/aws")({
  head: () => ({
    meta: [
      { title: "Install & deploy · AWS — AgentSwarms Documentation" },
      {
        name: "description",
        content:
          "Deploy AgentSwarms on AWS with Terraform: one machine for a small team, or VMs behind a load balancer, Amazon ECS or Amazon EKS with RDS, S3, HTTPS and sandboxes kept apart. Rehearse it locally on AWS Emulator first.",
      },
      { property: "og:title", content: "Install & deploy · AWS — AgentSwarms Documentation" },
      {
        property: "og:description",
        content: "Four Terraform targets on AWS, from one machine up, and a local rehearsal.",
      },
      { property: "og:url", content: "https://agentswarms.fyi/docs/self-hosting/aws" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://agentswarms.fyi/docs/self-hosting/aws" }],
  }),
  component: SelfHostingAwsPage,
});

function SelfHostingAwsPage() {
  return (
    <>
      <DocsHeader
        eyebrow="Self-hosting"
        title="Install & deploy · AWS"
        description="Deploy AgentSwarms on AWS with Terraform: one machine for a small team, or VMs behind a load balancer, Amazon ECS or Amazon EKS with RDS, S3, HTTPS and sandboxes kept apart. Rehearse it locally on AWS Emulator first."
      />
      <P>
        Part of the <DocLink to="/docs/self-hosting">Install &amp; deploy</DocLink> guide. Four ways
        to run AgentSwarms on AWS, each a Terraform root under <C>deploy/aws/terraform</C>. The full
        reference, with every input, is <C>docs/deploy/AWS.md</C> in the repository.
      </P>
      <Table
        headers={["Target", "Directory", "The app runs on", "Users' code runs on", "Pick it when"]}
        rows={[
          [
            "One machine",
            <C key="d">tiny/</C>,
            "One EC2 instance running every service with Docker, Supabase included",
            "Docker containers on the same machine",
            "A team of a few, and the lowest bill; not highly available",
          ],
          [
            "VMs behind a load balancer",
            <C key="d">vm/</C>,
            "An Auto Scaling group of EC2 instances, every service on each with Docker",
            "Fargate, one task per sandbox",
            "You want plain VMs you can reach (through SSM)",
          ],
          [
            "Amazon ECS",
            <C key="d">ecs/</C>,
            "ECS services on an EC2 Auto Scaling group; docgen and js-sandbox on Fargate",
            "Fargate, one task per sandbox",
            "You want AWS to run and roll the containers",
          ],
          [
            "Amazon EKS",
            <C key="d">eks/</C>,
            <>
              Kubernetes, from the Helm chart <C>deploy/helm/agentswarms</C>
            </>,
            "Pods on a tainted node pool of their own",
            "You run Kubernetes, or want the same chart elsewhere later",
          ],
        ]}
      />
      <P>
        The other three share the VPC (public, app, sandbox and data subnets in 2 or 3 Availability
        Zones), RDS PostgreSQL 17 (Multi-AZ from the <C>xsmall</C> size up), two versioned,
        encrypted S3 buckets (the lake, and Supabase Storage), one KMS key, one Secrets Manager
        secret for the app&apos;s keys (RDS keeps its master password in one of its own), and the
        load balancer. Supabase&apos;s services run beside the app. Realtime stays off on RDS, which
        has no true superuser to give it, and the app polls instead.
      </P>

      <H2 id="architecture">Architecture</H2>
      <P>
        One drawing per target, of what its Terraform builds, in AWS&apos;s own Architecture Icons.
        The colour of a line says what it carries: <strong>blue</strong>, people&apos;s requests, in
        through Route 53 or CloudFront and the load balancer; <strong>green</strong>, the app&apos;s
        and Supabase&apos;s reads and writes to RDS, Valkey and the S3 buckets; <strong>red</strong>
        , people&apos;s code, the sandboxes, and their only way out, the egress proxy;{" "}
        <strong>grey and dashed</strong>, deploying, images, secrets and logs. They are made by{" "}
        <C>deploy/aws/diagrams</C>: change a root, change its drawing there, and run{" "}
        <C>bash deploy/aws/diagrams/render.sh</C>.
      </P>
      <H3 id="architecture-tiny">One machine</H3>
      <Shot
        src="/docs-shots/aws/aws-tiny.png"
        alt="One EC2 instance in a single public subnet, reached through Route 53 or CloudFront and an Elastic IP; Caddy routes to the app, the notebook gateway and self-hosted Supabase, and the lakehouse catalog, object store, Valkey, Spark Connect and the sandboxes run on the same instance, whose data volume is snapshotted daily"
        width={2138}
        height={2786}
        full
        caption={
          <>
            Everything on one instance; no NAT, load balancer, RDS or S3. The lake is the bundled
            object store on the data volume.
          </>
        }
      />
      <H3 id="architecture-vm">VMs behind a load balancer</H3>
      <Shot
        src="/docs-shots/aws/aws-vm.png"
        alt="The load balancer in the public subnets sends requests to an Auto Scaling group of VMs in the app subnets, each running the app, Supabase's gateway and services, the notebook gateway, docgen and js-sandbox; sandboxes are Fargate tasks in the sandbox subnets that call back through an internal load balancer and go out only through the egress proxy and NAT; RDS is in the data subnets, and the S3 buckets are reached through the gateway endpoint"
        width={2238}
        height={4264}
        full
        caption={
          <>
            Every VM runs the whole app with Docker and each runs the scheduler, one at a time by a
            database lease. Sandboxes call back through the internal load balancer.
          </>
        }
      />
      <H3 id="architecture-ecs">Amazon ECS</H3>
      <Shot
        src="/docs-shots/aws/aws-ecs.png"
        alt="ECS services on an EC2 capacity provider in the app subnets: web, analytics, the notebook gateway and Supabase's task, with docgen, js-sandbox and the egress proxy on Fargate and Cloud Map naming them; sandboxes are Fargate tasks in the sandbox subnets; RDS and, at medium and large, ElastiCache Valkey are in the data subnets"
        width={2620}
        height={4972}
        full
        caption={
          <>
            The analytics tier runs the scheduler; tasks on EC2 capacity spread over the zones.
            Sandboxes call back to <C>app.&lt;name&gt;.internal</C> directly. Valkey at medium and
            large only.
          </>
        }
      />
      <H3 id="architecture-eks">Amazon EKS</H3>
      <Shot
        src="/docs-shots/aws/aws-eks.png"
        alt="An EKS cluster whose node groups sit in the app subnets: the app pool runs web, analytics, Supabase, the notebook gateway, docgen, js-sandbox, the egress proxy and the cluster add-ons; a tainted sandbox pool runs people's code; an optional GPU pool runs training; the load balancer reaches the pods through TargetGroupBindings; RDS is in the data subnets"
        width={2424}
        height={4641}
        full
        caption={
          <>
            All three node pools are in the app subnets: NetworkPolicy, not the subnet, keeps the
            sandboxes to the egress proxy and the app. Only the control plane's logs go to
            CloudWatch.
          </>
        }
      />

      <H2 id="before">Before you start</H2>
      <UL>
        <li>
          An AWS account and a role with administrator rights, signed in with <C>aws sso login</C>.
        </li>
        <li>Terraform 1.6 or later, or OpenTofu 1.6 or later.</li>
        <li>
          For <C>vm</C> and <C>ecs</C>: Docker with buildx and the AWS CLI where you run Terraform.
          The sandbox image is copied into your account&apos;s ECR, because a Fargate sandbox has no
          route to the internet and cannot pull from ghcr.io. Or copy it yourself and pass{" "}
          <C>sandbox_image_override</C>.
        </li>
        <li>
          For <C>eks</C>: nothing more. Terraform installs the charts itself.
        </li>
        <li>A published release, such as 2.2.1.</li>
        <li>
          On Windows, where Docker Desktop will not start after the machine or Docker stopped
          abruptly (its error names an <em>Inference manager</em>, or a socket that{" "}
          <em>cannot be accessed</em>): quit it, delete <C>dockerInference</C>,{" "}
          <C>dockerEthernetVfkit</C> and <C>userAnalyticsOtlpHttp.sock</C> in{" "}
          <C>%LOCALAPPDATA%\Docker\run</C>, and start it again.
        </li>
        <li>
          A region with Graviton instances. <C>region</C> defaults to <C>us-east-1</C>, and every
          size runs on ARM64 (<C>t4g</C> and <C>m6g</C> at the small sizes, <C>r7g</C> and{" "}
          <C>m7g</C> above), which costs less for the same work. For x86, set{" "}
          <C>architecture = &quot;X86_64&quot;</C> and an x86 <C>instance_type</C>.
        </li>
        <li>
          For <C>vm</C> and <C>ecs</C>, room in the account&apos;s Fargate quota. Every open
          notebook, ETL run on the Python engine, MCP server and model scorer is a Fargate task of
          its own, beside the egress proxy, and a new account&apos;s{" "}
          <em>Fargate On-Demand vCPU resource count</em> can be small. A sandbox past it does not
          start. Check it under Service Quotas before a team starts using the install. On <C>eks</C>{" "}
          sandboxes are pods on the cluster&apos;s own sandbox nodes instead.
        </li>
      </UL>

      <H3 id="new-account">On a new AWS account</H3>
      <P>
        AWS holds a new account back in ways that stop an install part way. Settle these first; each
        can take from minutes to a couple of days.
      </P>
      <Table
        headers={["What AWS holds back", "What it stops", "What to do"]}
        rows={[
          [
            "8 vCPUs of EC2 at once",
            <>
              Any third host. <C>xsmall</C> uses all 8: two hosts and two NAT instances. A host that
              rolls or is added has no room.
            </>,
            <>
              Ask for 16: Service Quotas → Amazon EC2 →{" "}
              <em>Running On-Demand Standard instances</em>. <C>terraform plan</C> warns when the
              quota is too small for the size.
            </>,
          ],
          [
            "CloudFront distributions",
            <>
              An install with no <C>domain_name</C>. Creating the distribution answers{" "}
              <C>AccessDenied</C>, saying the account must be verified.
            </>,
            <>
              Use your own <C>domain_name</C>, which needs no CloudFront, or ask AWS Support to
              verify the account. It cannot be checked beforehand.
            </>,
          ],
          [
            "Bedrock models",
            "The first call to a model of another company's, and more than a few calls a minute.",
            <>
              Open each model you will use once in the Bedrock console, and ask for more tokens a
              minute if the quota is low (see{" "}
              <DocLink to="/docs/self-hosting/aws" hash="bedrock">
                Amazon Bedrock
              </DocLink>
              , below).
            </>,
          ],
          [
            "Amazon SES",
            "Mail to anybody whose address is not verified in SES: your colleagues' sign-ups and resets.",
            "Ask for production access in the SES console. A first answer takes up to 96 hours (see Mail, below).",
          ],
        ]}
      />
      <Callout kind="info" title="More than one user needs a licence">
        Without a licence key the app has one user, the admin, whatever the size. The users in the
        table below are what a size can carry. See{" "}
        <DocLink to="/docs/license">Licence and seats</DocLink>.
      </Callout>

      <H2 id="deploy">Deploy</H2>
      <Code lang="bash">{`cd deploy/aws/terraform/ecs        # or vm, or eks
terraform init
terraform apply -var release=2.2.1 -var admin_email=you@example.com -var size=dev -var deletion_protection=false`}</Code>
      <P>
        <C>size</C> picks a tier from <C>deploy/aws/spec/sizes.json</C>. Every value in a tier can
        be overridden. For a team of a few, <DocLink to="#tiny">one machine</DocLink> costs less
        than any of these, and is not highly available.
      </P>
      <Table
        headers={["Size", "For", "Highly available", "Base cost a month (us-east-1)"]}
        rows={[
          [
            <C key="s">dev</C>,
            "Trying a target out",
            "No: one of everything, one NAT, a single-AZ database",
            "About $160 (vm), $170 (ecs), $240 (eks)",
          ],
          [
            <C key="s">xsmall</C>,
            "Up to about 10 users",
            "Yes, 2 AZs, with the fewest pieces",
            "About $270 (eks and vm), $310 (ecs)",
          ],
          [
            <C key="s">small</C>,
            "10 to 50 users",
            "Yes, 2 AZs",
            "About $560 (vm), $620 (eks), $625 (ecs)",
          ],
          [
            <C key="s">medium</C>,
            "50 to 250 users",
            "Yes, 3 AZs",
            "About $1,050 (vm), $1,150 (ecs and eks)",
          ],
          [
            <C key="s">large</C>,
            "250 to 1,000 users",
            "Yes, 3 AZs",
            "About $1,800 (vm), $2,000 (eks), $2,100 (ecs)",
          ],
        ]}
      />
      <H3 id="regions">What it costs in your region</H3>
      <P>
        The same base in US dollars a month, on demand and before tax, from AWS&rsquo;s public price
        list on 22 December 2026.
      </P>
      <Table
        headers={[
          "Size",
          "Target",
          "N. Virginia",
          "London",
          "Ireland",
          "Frankfurt",
          "Mumbai",
          "Singapore",
        ]}
        rows={[
          [<C key="s">tiny</C>, "one machine", "$115", "$125", "$125", "$130", "$80", "$140"],
          [<C key="s">dev</C>, "vm", "$160", "$175", "$170", "$185", "$155", "$195"],
          [<C key="s">dev</C>, "ecs", "$170", "$190", "$180", "$195", "$155", "$210"],
          [<C key="s">dev</C>, "eks", "$240", "$260", "$255", "$265", "$220", "$285"],
          [<C key="s">xsmall</C>, "vm", "$270", "$300", "$295", "$310", "$260", "$340"],
          [<C key="s">xsmall</C>, "ecs", "$310", "$350", "$335", "$360", "$280", "$385"],
          [<C key="s">xsmall</C>, "eks", "$270", "$290", "$285", "$295", "$250", "$320"],
          [<C key="s">small</C>, "vm", "$560", "$635", "$605", "$655", "$600", "$750"],
          [<C key="s">small</C>, "ecs", "$625", "$710", "$670", "$730", "$645", "$835"],
          [<C key="s">small</C>, "eks", "$620", "$695", "$670", "$715", "$635", "$810"],
          [<C key="s">medium</C>, "vm", "$1,050", "$1,200", "$1,150", "$1,250", "$1,050", "$1,300"],
          [
            <C key="s">medium</C>,
            "ecs",
            "$1,150",
            "$1,300",
            "$1,250",
            "$1,350",
            "$1,150",
            "$1,450",
          ],
          [
            <C key="s">medium</C>,
            "eks",
            "$1,150",
            "$1,300",
            "$1,250",
            "$1,350",
            "$1,100",
            "$1,400",
          ],
          [<C key="s">large</C>, "vm", "$1,800", "$2,100", "$2,000", "$2,150", "$1,750", "$2,200"],
          [<C key="s">large</C>, "ecs", "$2,100", "$2,450", "$2,300", "$2,500", "$2,050", "$2,600"],
          [<C key="s">large</C>, "eks", "$2,000", "$2,350", "$2,250", "$2,400", "$1,900", "$2,450"],
        ]}
      />
      <P>
        In region codes: N. Virginia is <C>us-east-1</C>, London is <C>eu-west-2</C>, Ireland is{" "}
        <C>eu-west-1</C>, Frankfurt is <C>eu-central-1</C>, Mumbai is <C>ap-south-1</C>, Singapore
        is <C>ap-southeast-1</C>. For the prices of the day, or every item a size is made of, run{" "}
        <C>python deploy/aws/scripts/estimate.py --items</C>. It reads the price list and needs no
        AWS account.
      </P>
      <P>
        The base includes a private endpoint for Bedrock (about $15 in two zones;{" "}
        <C>bedrock_private_endpoint = false</C> leaves it out) and{" "}
        <DocLink to="/docs/self-hosting/aws" hash="monitoring">
          monitoring
        </DocLink>{" "}
        (at most $5). Sandboxes, data through the NAT, logs, S3 and model calls come on top. The
        costs are list prices, not a bill: the first week of a real install is the check.{" "}
        <C>monthly_budget_usd</C> adds an AWS Budget that e-mails <C>admin_email</C> at 80% spent
        and at 100% forecast. <C>deletion_protection=false</C> makes <C>terraform destroy</C> remove
        everything, the database and buckets included: use it for a test, not for anything you want
        to keep.
      </P>
      <H3 id="xsmall">The smallest highly available size</H3>
      <P>
        <C>xsmall</C> keeps everything that lets an install survive losing a machine or a whole
        Availability Zone: a load balancer, two of every service in two zones, and a database with a
        standby in the second zone. It saves on what does not change that:
      </P>
      <FieldList
        items={[
          {
            name: "NAT instances, not NAT gateways",
            body: (
              <>
                An AWS NAT gateway costs about $33 a month before any traffic, and HA needs one per
                zone. <C>xsmall</C> runs a <C>t4g.nano</C> NAT instance per zone instead, about $7
                each with its address. The app subnets route to a fixed network interface; an Auto
                Scaling group keeps one instance per zone, and a replacement takes that interface
                over when it boots. If one fails, outbound traffic from its zone (model calls, image
                pulls) pauses for the minute or two the replacement takes. Where a zone has no{" "}
                <C>t4g.nano</C> to give, the group takes the next size up by itself;{" "}
                <C>nat_instance_type</C> sets the first choice. Set <C>nat = &quot;gateway&quot;</C>{" "}
                to use gateways at any size.
              </>
            ),
          },
          {
            name: "A micro database",
            body: (
              <>
                <C>db.t4g.micro</C>, Multi-AZ: 1 GB of memory and about 100 connections, enough for
                a small team. If the logs show <em>too many connections</em>, move to <C>small</C>,
                or override the instance class.
              </>
            ),
          },
          {
            name: "Small machines",
            body: (
              <>
                VMs and EKS run on two <C>t4g.large</C>, ECS on two <C>m6g.large</C>. ECS gives each
                task a network interface of its own, and a <C>t</C> type holds two tasks whatever
                its memory, so a plan with one for <C>instance_type</C> is refused. The lakehouse
                engine in each web and analytics worker is held to 512 MB (
                <C>LAKEHOUSE_MEMORY_LIMIT</C>), and spills the rest of a big query to disk. On EKS
                the chart&apos;s resource requests are lowered to fit, and the sandbox node pool
                starts from none: the first notebook after a quiet spell waits the few minutes a
                node takes to join.
              </>
            ),
          },
        ]}
      />
      <H3 id="stand-ins">When AWS has none of a machine type</H3>
      <P>
        An Availability Zone can run out of one instance type for hours. A group that knows one type
        then has no machines, and nothing starts. So each group is given stand-ins and takes the
        first there is: the same architecture and vCPUs, at least the memory, never a burstable
        type, and only those the region offers. The type you asked for is always tried first.
      </P>
      <Table
        headers={["First choice", "Then, in order, a machine a month (us-east-1)"]}
        rows={[
          [
            "m6g.large, $56 (ECS at xsmall)",
            "m7g.large $60, m8g.large $66, r6g.large $74, r7g.large $78",
          ],
          [
            "t4g.large, $49 (VMs at xsmall)",
            "m6g.large $56, m7g.large $60, m8g.large $66, r6g.large $74, r7g.large $78",
          ],
          [
            "r7g.large, $78 (small)",
            "r6g.large $74, r8g.large $86, r6gd.large $84, r7gd.large $99",
          ],
          [
            "r7g.xlarge, $156 (medium)",
            "r6g.xlarge $147, r8g.xlarge $172, r6gd.xlarge $168, r7gd.xlarge $199",
          ],
          [
            "m7g.2xlarge, $238 (large)",
            "m6g.2xlarge $225, m8g.2xlarge $262, r6g.2xlarge $294, r7g.2xlarge $313",
          ],
        ]}
      />
      <P>
        A stand-in stays until it is replaced. <C>instance_type_fallbacks</C> is your own list, in
        order, and <C>[]</C> allows none. The database has one class and no stand-in: if AWS has
        none to give, apply again later or name another <C>db_instance_class</C>. On EKS a node
        group&apos;s types cannot change in place, so a cluster made by 2.2.1 or earlier keeps its
        one type until its nodes are made again (
        <C>terraform apply -replace=aws_eks_node_group.app</C>, some minutes offline).
      </P>

      <H3 id="capacity">What one extra small install carried</H3>
      <P>
        Measured on 22 December 2026 on one <C>xsmall</C> install on ECS in Mumbai, with release
        2.2.1 and two <C>c6g.large</C> hosts, which have half the memory of the size&apos;s own. A
        short load test, one kind of action at a time and no pause between them, so by our reckoning
        one of these callers is as busy as ten people or more:
      </P>
      <Table
        headers={[
          "At the same time",
          "Done",
          "Half took less than",
          "One in twenty took over",
          "CPU: web, Supabase, database",
        ]}
        rows={[
          ["8 running lakehouse SQL", "5.1 a second", "1.5 s", "2.1 s", "25%, 35%, 19%"],
          ["16 running lakehouse SQL", "9.7 a second", "1.5 s", "2.3 s", "44%, 59%, 28%"],
          ["32 running lakehouse SQL", "14.6 a second", "1.9 s", "4.5 s", "69%, 93%, 49%"],
          ["20 chatting with an agent", "0.84 a second", "22.8 s", "24.9 s", "17%, 25%, 14%"],
        ]}
      />
      <P>
        No request failed, and a chat&apos;s time is nearly all the model&apos;s. Supabase&apos;s
        task filled first: in 2.2.1 the quarter of a CPU reserved for it was also the most it could
        have. It may now use what its host has free, which has not been measured again. An ETL run
        hardly loads the hosts: each is a Fargate task of its own, and starting it takes 40 to 60
        seconds.
      </P>
      <Callout kind="info" title="Estimates, not measurements">
        From those figures: about 70 people working at the same moment if they read dashboards and
        ask now and then, 20 who work in it all day, or 8 who run tool-using agents, notebooks and
        pipelines without a pause. And up to about 250 MB in the database, datasets of 50,000 rows
        in a dashboard, and a million rows in a pipeline run. Beyond any of these, take <C>small</C>
        , or a larger <C>db_instance_class</C> first. The users the other sizes suit are estimates
        too: watch the first weeks on the{" "}
        <DocLink to="/docs/self-hosting/aws" hash="monitoring">
          dashboard
        </DocLink>
        .
      </Callout>

      <H3 id="the-apply">What an apply does</H3>
      <P>An apply takes 25 to 40 minutes, most of it RDS and, on EKS, the cluster. In order:</P>
      <Steps
        items={[
          {
            title: "The secrets are made, in AWS, by a Lambda",
            body: "Terraform's state holds the secret's ARN and the names it added, never a value.",
          },
          { title: "The database, the buckets and the load balancer come up" },
          {
            title: "A one-off deploy task prepares the database",
            body: "It lets GoTrue and storage-api install their schemas, applies the migrations, and creates the first admin with a confirmed address. On EKS this is a Helm hook Job.",
          },
          { title: "Only then do the app's services start" },
        ]}
      />
      <Code lang="bash">{`terraform output url
terraform output -raw admin_password_command | sh     # the admin's password`}</Code>
      <P>
        On Windows, without <C>sh</C> and <C>jq</C>, in PowerShell:
      </P>
      <Code lang="powershell">{`terraform output -raw admin_password_command_powershell | Invoke-Expression`}</Code>
      <P>
        Sign in as <C>admin_email</C> with that password, and change it.
      </P>

      <H3 id="https">HTTPS</H3>
      <UL>
        <li>
          <strong>Your domain</strong> (<C>domain_name</C>): give <C>route53_zone_id</C> and a
          certificate is made, validated and the name pointed at the load balancer; or give{" "}
          <C>certificate_arn</C> for a certificate you have, and point the name yourself.
        </li>
        <li>
          <strong>No domain</strong> (the default): CloudFront&apos;s <C>*.cloudfront.net</C> name
          and certificate, in front of a load balancer that answers only CloudFront. Between the two
          the traffic is plain HTTP, so this is for trying it out. CloudFront gives up on an answer
          whose first byte takes over 60 seconds, so a long chat turn or AI Analyst step sends its
          headers at 45 seconds and the rest when it is ready (<C>EARLY_HEADERS_AFTER_MS</C>, set
          for you). In 2.2.1 and earlier only chat did, and an analyst on a slow model failed with{" "}
          <em>BI call failed (504)</em>.
        </li>
      </UL>
      <H3 id="keys">Provider keys and other secrets</H3>
      <P>
        Keep a model provider&apos;s key, or any setting you would not want in Terraform&apos;s
        state, in a Secrets Manager secret of its own, made outside the stack, and name it. It
        survives <C>terraform destroy</C>.
      </P>
      <Code lang="bash">{`aws secretsmanager create-secret --name agentswarms-keys/openrouter --secret-string "<the key>"
terraform apply ... -var 'external_secrets={OPENROUTER_API_KEY="<the secret's ARN>"}'`}</Code>
      <P>
        ECS and EKS read it when a container starts, a VM when it boots. To rotate one, change the
        secret and start the services again. Leave it on the account&apos;s own{" "}
        <C>aws/secretsmanager</C> key: the stack&apos;s key is deleted with the stack.
      </P>

      <H3 id="bedrock">Amazon Bedrock with no keys to store</H3>
      <P>
        Every target connects Bedrock by itself. After an apply it is there for everyone as a model
        provider, in the deployment&apos;s own region, called with the app&apos;s own AWS role:
        nothing to create, no key to store. Each list of models shows what the region offers,
        cross-region inference profiles included (<C>eu.anthropic.…</C>, <C>global.anthropic.…</C>),
        which is the only way AWS offers some models.
      </P>
      <P>
        AWS lets an account use every model. Three things are left to settle once, by an
        administrator of the AWS account:
      </P>
      <Table
        headers={["What", "Why"]}
        rows={[
          [
            "Open each model you will use once",
            <>
              A model of another company&apos;s (Anthropic, Meta, Mistral and others) is a
              subscription in AWS Marketplace, which the first call takes out. The app&apos;s role
              may not, on purpose. Send one message to the model in the Bedrock console&apos;s
              playground; until then the app is told <C>AccessDeniedException</C>.
            </>,
          ],
          [
            "Fill in the first-use form, for some of Anthropic's",
            "Models earlier than Claude Opus 4.7 ask what you will use them for, once per account or organisation, in the same place.",
          ],
          [
            "Ask for quota",
            <>
              A new account may have few tokens a minute, or none, for a model:{" "}
              <em>Service Quotas → Amazon Bedrock</em>.
            </>,
          ],
        ]}
      />
      <Callout kind="warn" title="What people use is billed to the AWS account">
        Everyone who can sign in may use it, until you say otherwise. Limit it under Admin → IAM →
        Access: a model rule names the provider and a pattern (<C>anthropic.claude-haiku*</C>, or{" "}
        <C>*</C> for all), and <em>Deny by default</em> gives nobody a model until a rule does (
        <DocLink to="/docs/iam">Access control</DocLink>). <C>monthly_budget_usd</C> mails you
        before the bill does. Somebody who saves a Bedrock connection with keys of their own uses,
        and pays with, those.
      </Callout>
      <FieldList
        items={[
          {
            name: "What the role may do",
            body: (
              <>
                List the models, call foundation models, and call the inference profiles of this one
                region. A cross-region profile sends a request on to other regions, and a{" "}
                <C>global</C> one to any: prompts leave the region with it. Imported and custom
                models are not in it; add them with <C>app_policy_arns</C>.
              </>
            ),
          },
          {
            name: "How the calls travel",
            body: (
              <>
                On <C>ecs</C>, <C>vm</C> and <C>eks</C>, over a private endpoint that admits the
                app&apos;s role only, so a sandbox in the same network cannot use it. It costs about
                $15 a month in two zones; <C>bedrock_private_endpoint = false</C> leaves it out, and
                the calls go out through the NAT, over TLS.
              </>
            ),
          },
          {
            name: "Another region, or not at all",
            body: (
              <>
                <C>{`app_env = { BEDROCK_REGION = "us-east-1" }`}</C> calls that region instead. In
                Hong Kong, where AWS has no Bedrock, nothing is connected until you name one.{" "}
                <C>enable_bedrock = false</C> takes the permission, the endpoint and the connection
                away.
              </>
            ),
          },
          {
            name: "On tiny",
            body: (
              <>
                The containers still cannot use the machine&apos;s role. A small service on the
                machine hands the app, and nothing else, hour-long keys to a second role that may do
                only this. It is not made where <C>app_env</C> holds an <C>AWS_ACCESS_KEY_ID</C>:
                the app uses those keys first.
              </>
            ),
          },
        ]}
      />

      <H3 id="web-search">Web search with no key to buy</H3>
      <P>
        Agents search the web through Amazon Bedrock AgentCore by default, with the app&apos;s own
        role: nothing to create, no key to store. AWS gives an organisation 5,000 searches a month
        free, then charges $7 for 1,000.
      </P>
      <Table
        headers={["web_search_region", "What happens"]}
        rows={[
          [
            <C key="a">auto</C>,
            "The default. On, in this deployment's region, where AWS offers it; off elsewhere",
          ],
          [
            "A region",
            "On, in that region: what people search for leaves this one, so decide that first",
          ],
          [<C key="o">off</C>, "Off"],
        ]}
      />
      <P>
        AWS offers it in N. Virginia, Ohio, Oregon, Ireland, Sydney and Tokyo (December 2026), and
        not in London, Frankfurt, Mumbai or Singapore. Firecrawl and Tavily stay as alternatives
        under{" "}
        <DocLink to="/docs/integrations" hash="websearch">
          Integrations → Web search
        </DocLink>
        . The <C>tiny</C> size does not have it: its containers cannot use the machine&apos;s AWS
        role, on purpose, and the one lent to the app there is for Bedrock&apos;s models only.
        Connect Firecrawl or Tavily there.
      </P>

      <H3 id="sso">Single sign-on, with IAM Identity Center or another provider</H3>
      <P>
        SAML is on in every target, <C>tiny</C> included, with a signing key made once and kept with
        the install&apos;s other secrets. Nothing changes until you add a provider under Admin → IAM
        → SSO. Use your own domain first: a CloudFront name changes when a stack is made again.{" "}
        <C>terraform output single_sign_on</C> gives the two addresses every provider asks for:
      </P>
      <Table
        headers={["It asks for", "Give it"]}
        rows={[
          [
            "Identity Center: Application ACS URL. Okta: Single sign-on URL. Entra: Reply URL",
            <C key="a">acs_url</C>,
          ],
          [
            "Identity Center: Application SAML audience. Okta: Audience URI. Entra: Identifier",
            <C key="b">audience</C>,
          ],
        ]}
      />
      <P>
        <strong>With AWS IAM Identity Center</strong>, from an organization instance (an account
        instance does not offer customer managed SAML applications). AWS makes such an application
        in the console only, not by API, CloudFormation or Terraform, so this part is by hand:
      </P>
      <Steps
        items={[
          {
            title: "Add the application",
            body: "Applications → Customer managed → Add application, “I have an application I want to set up”, SAML 2.0.",
          },
          {
            title: "Give it the two addresses",
            body: "Under Application metadata, “Manually type your metadata values”. Download the IAM Identity Center SAML metadata file, then Submit.",
          },
          {
            title: "Map the attributes",
            body: (
              <>
                Actions → Edit attribute mappings: <C>Subject</C> to <C>{"${user:email}"}</C> as
                emailAddress; <C>email</C> to <C>{"${user:email}"}</C>, <C>name</C> to{" "}
                <C>{"${user:name}"}</C>, <C>given_name</C> to <C>{"${user:givenName}"}</C> and{" "}
                <C>family_name</C> to <C>{"${user:familyName}"}</C>, unspecified.
              </>
            ),
          },
          { title: "Assign users and groups", body: "Only they can sign in." },
          {
            title: "Add it in AgentSwarms",
            body: "Admin → IAM → SSO → Add provider → AWS IAM Identity Center: upload the metadata file and name your email domains. The dialog shows the same steps, with copy buttons.",
          },
          {
            title: "Sign in once through it",
            body: "Continue with single sign-on, on the sign-in page. Then turn on Require SSO if you want.",
          },
        ]}
      />
      <Shot
        src="/docs-shots/aws/identity-center-provider.png"
        alt="Admin → IAM → SSO → Add provider with AWS IAM Identity Center chosen: the seven console steps, then the Application ACS URL and Application SAML audience of this install, each with a copy button"
        width={513}
        height={704}
        caption="Admin → IAM → SSO → Add provider, on a test install. Below the addresses: the attribute mappings to set, the metadata file to upload and the email domains."
      />
      <Callout kind="info" title="Identity Center sends no SCIM">
        SCIM goes into Identity Center, from another directory, not out of it. People are made here
        the first time they sign in, and take a seat then. Someone who leaves is unassigned there,
        which stops new sign-ins, and deactivated in Admin → IAM → Users, which ends their sessions
        at once and frees the seat. Groups are not sent: put people in groups in the app. When its
        certificate is renewed, edit the provider and upload the new metadata file.
      </Callout>
      <FieldList
        items={[
          {
            name: "An account that already exists",
            body: "Made by an admin or by SCIM, on one of the provider's domains: it signs in through the provider into that account, with its groups, seat and work.",
          },
          {
            name: "An account somebody signed up",
            body: "Opened only if its address was confirmed from the mail. A deployment that sends no mail cannot confirm any, so those are listed under the provider (N accounts not linked → Review): link the ones you know. Until then their single sign-on is refused and their password still works.",
          },
          {
            name: "The root admin",
            body: "Keeps its password and is never signed in by single sign-on, so a provider that is down, or vouches for the wrong person, cannot lock the workspace or take it.",
          },
          {
            name: "An address off its domains",
            body: "Refused, whatever the provider says.",
          },
          {
            name: "Require SSO",
            body: "Refuses every other way in on the server: password and social sign-ins get no token, and a session begun with one ends at its next refresh, within the hour. Not the root admin (/login?native=1).",
          },
        ]}
      />
      <P>
        <strong>With Okta</strong>, the same two addresses and three more settings:{" "}
        <DocLink to="/docs/iam/okta">the Okta guide</DocLink> has every screen, provisioning
        included, from a real Okta org. <strong>With Auth0</strong>, the ACS URL alone:{" "}
        <DocLink to="/docs/iam/auth0">the Auth0 guide</DocLink>.{" "}
        <strong>With Active Directory or LDAP</strong>, a provider in front of it, which may run in
        the same network: <DocLink to="/docs/iam/active-directory">the directory guide</DocLink>.
        Microsoft Entra ID and Google Workspace take the same two addresses, and must send the email
        address. Okta and Entra can also push people and groups by SCIM: their servers call the app,
        so it must be reachable from the internet. <C>deploy/ci/sso-scim/run.sh</C> shows all of it
        on a real GoTrue with Keycloak as the provider, set to send what Identity Center sends; it
        has not been tried against a real Identity Center or Entra ID.
      </P>

      <H3 id="mail">Mail</H3>
      <P>
        One setting covers every message: the app&apos;s own (reports, alerts, approvals, budget
        warnings) and sign-in mail (confirmations, password resets, invitations), which the sign-in
        service hands to the app, signed. On <C>ecs</C>, <C>vm</C> and <C>eks</C> it is{" "}
        <strong>Amazon SES</strong> unless you say otherwise. The app calls SES with its own role,
        limited to one sender, so there is no password to make or store.
      </P>
      <Table
        headers={["What you pass", "The sender", "What is left to do"]}
        rows={[
          [
            <span key="a">
              <C>domain_name</C> and <C>route53_zone_id</C>
            </span>,
            "no-reply@ your domain",
            "Nothing: the DKIM records are made for you.",
          ],
          [
            <span key="b">
              <C>domain_name</C>, its DNS elsewhere
            </span>,
            "no-reply@ your domain",
            <span key="b3">
              Publish the three CNAME records in <C>terraform output mail_dns_records</C>.
            </span>,
          ],
          [
            "Neither",
            <span key="c">
              Your <C>admin_email</C>
            </span>,
            "Open the link AWS mails to that address. Fine for trying it; use a domain later.",
          ],
        ]}
      />
      <P>
        <C>terraform output mail</C> says which of these you have, and <C>email_from</C> names
        another sender.
      </P>
      <Callout kind="warn" title="A new SES account is in its sandbox">
        It delivers only to addresses verified in SES, at most 200 messages a day and one a second,
        so your colleagues&apos; sign-ups get nothing until AWS lifts it. Ask once for each account
        and region, in the SES console under{" "}
        <strong>Account dashboard → Request production access</strong>. AWS gives a first answer
        within 96 hours. Until then, verify a colleague&apos;s address in the console to let them
        sign up, or add them under Admin → IAM with a password.
      </Callout>
      <P>
        SES costs $0.10 for 1,000 messages and $0.12 for each GB attached (accounts new to SES since
        July 2026 start on a plan at $0.16 for 1,000), so it adds cents to the estimates above.
      </P>
      <P>
        Other ways to send, with <C>email_provider</C>:
      </P>
      <FieldList
        items={[
          {
            name: "smtp",
            body: (
              <>
                Any SMTP server. Pass <C>smtp</C> with its host, port, user, sender, and the ARN of
                a Secrets Manager secret holding the password. Setting <C>smtp</C> is enough, and an
                install that has it keeps it.
              </>
            ),
          },
          {
            name: "resend",
            body: (
              <>
                Put <C>RESEND_API_KEY</C> in <C>external_secrets</C>, and set <C>email_from</C> to
                an address on the domain verified with Resend. An install that has the key keeps
                using it.
              </>
            ),
          },
          {
            name: "none",
            body: "No mail. The admin can sign in, and people the admin adds can; sign-ups wait for a confirmation that never arrives.",
          },
        ]}
      />
      <Table
        headers={["You see", "Why, and what to do"]}
        rows={[
          [
            "apply stops: the email identity already exists",
            <span key="a">
              The account has verified that sender already, for another deployment or by hand. Set{" "}
              <C>email_identity_exists = true</C>.
            </span>,
          ],
          [
            "“The message could not be sent” when signing up",
            <span key="b">
              The app&apos;s log has the reason, in a line that starts with <C>[auth-email]</C>: the
              sandbox, a sender that is not verified, or a permission.
            </span>,
          ],
          [
            "The log says SES has not verified your domain",
            <span key="c">
              The DKIM records are missing, or not visible yet.{" "}
              <C>aws sesv2 get-email-identity --email-identity your-domain</C> shows their state.
            </span>,
          ],
          [
            "Messages arrive in spam",
            <span key="d">
              Send from a domain, not from a personal address, and publish a DMARC record: a TXT at{" "}
              <C>_dmarc.your-domain</C> reading <C>v=DMARC1; p=none</C>, then tighten it.
            </span>,
          ],
        ]}
      />
      <P>
        On <C>tiny</C> the app&apos;s containers cannot use the instance&apos;s role. Set{" "}
        <C>SMTP_*</C> or <C>RESEND_API_KEY</C> in <C>/opt/agentswarms/app/.env</C> on the machine
        and run <C>docker compose up -d</C> there (
        <DocLink to="/docs/self-hosting/configuration">Configuration</DocLink> has the variables);
        an upgrade keeps them.
      </P>

      <H2 id="tiny">One machine</H2>
      <P>
        For a team of a few, <C>deploy/aws/terraform/tiny</C> runs everything on one EC2 instance
        for about $115 a month: the same install a single VM or a laptop gets (
        <DocLink to="/docs/self-hosting">
          self-hosted Supabase and every AgentSwarms service
        </DocLink>
        ), from the release&apos;s published images, with HTTPS in front. It is not highly
        available; the sizes above are.
      </P>
      <H3 id="tiny-before">Before you begin</H3>
      <UL>
        <li>An AWS account and a role with administrator rights, and Terraform 1.6 or later.</li>
        <li>A published release, such as 2.2.1, and an e-mail address for the first admin.</li>
        <li>
          Optional: a domain. Without one, CloudFront&apos;s <C>*.cloudfront.net</C> name serves it.
        </li>
        <li>
          For a shell on the machine: the AWS CLI with its Session Manager plugin. No SSH port is
          open.
        </li>
      </UL>
      <H3 id="tiny-deploy">Deploy it</H3>
      <Code lang="bash">{`cd deploy/aws/terraform/tiny
terraform init
terraform apply -var release=2.2.1 -var admin_email=you@example.com`}</Code>
      <Steps
        items={[
          {
            title: "Terraform builds the machine",
            body: "A network with one public subnet, a t4g.xlarge (4 vCPU, 16 GB), a separate 100 GB data disk, a fixed address and, without a domain, a CloudFront distribution. Most of the 10 or so minutes is CloudFront.",
          },
          {
            title: "The machine installs itself",
            body: (
              <>
                At first boot: Docker on the data disk, then <C>scripts/setup-selfhosted.sh</C>,
                which starts Supabase, applies the migrations, creates the admin and starts every
                service. About 15 minutes more. To watch it, open a shell with{" "}
                <C>terraform output -raw connect</C> and run{" "}
                <C>sudo tail -f /var/log/agentswarms-boot.log</C>. The last line is{" "}
                <em>AgentSwarms 2.2.1 is running at</em> and the address.
              </>
            ),
          },
          {
            title: "Sign in",
            body: (
              <>
                <C>terraform output -raw admin_password_command | sh</C> prints the password the
                install made; it is kept only in Secrets Manager. Open <C>terraform output url</C>,
                sign in as <C>admin_email</C>, and change it.
              </>
            ),
          },
        ]}
      />
      <P>
        With <C>domain_name</C>, Caddy on the machine gets a certificate from Let&apos;s Encrypt
        once the name points at it: give <C>route53_zone_id</C> and the record is made, or point an
        A record at <C>terraform output public_ip</C> yourself. Without one, CloudFront serves
        HTTPS, and the machine answers only CloudFront: its address ranges, carrying a secret
        header.
      </P>
      <H3 id="tiny-trade-offs">What one machine gives up</H3>
      <FieldList
        items={[
          {
            name: "A hardware fault",
            body: "EC2 restarts the instance on healthy hardware with the same disks and address. Minutes of downtime, no data lost.",
          },
          {
            name: "A zone outage",
            body: "Down until the zone is back, or until you restore the latest snapshot in another zone (below).",
          },
          {
            name: "Upgrades",
            body: "A few minutes offline while the new release starts.",
          },
          {
            name: "Room",
            body: (
              <>
                16 GB for everything. A training job is held to 4 GB (<C>ML_TRAIN_MEM_LIMIT_MB</C>),
                and a few notebooks can run at once. Code sandboxes are containers beside the app,
                as on a single VM; the machine&apos;s AWS role is out of their reach, because its
                metadata answers one network hop only.
              </>
            ),
          },
        ]}
      />
      <H3 id="tiny-backups">Backups and restoring</H3>
      <P>
        Everything is on the data disk: Docker&apos;s images, containers and volumes (so the
        database and the lake), the checkout and every setting. It is snapshotted every day at 03:00
        UTC, and the last 7 are kept (<C>snapshot_time_utc</C>, <C>snapshot_days</C>). A snapshot is
        taken while the database runs, as if the power went: PostgreSQL replays its log when it next
        starts, as after a crash.
      </P>
      <P>
        To restore, make a new install from a snapshot, under a new name or after destroying the old
        one. It can be in any zone of the region:
      </P>
      <Code lang="bash">{`aws ec2 describe-snapshots --owner-ids self   --filters Name=tag:agentswarms:stack,Values=agentswarms   --query 'Snapshots[].[SnapshotId,StartTime,Description]' --output table
terraform apply -var release=2.2.1 -var admin_email=you@example.com   -var name=agentswarms-restored -var data_snapshot_id=snap-0123456789abcdef0`}</Code>
      <P>
        The new machine finds the install on the disk and starts it at its own address. The admin
        password is the one the old install had. Point your domain at the new address, then destroy
        the old stack.
      </P>
      <H3 id="tiny-stop">Stopping it for a while</H3>
      <P>
        Stop the instance, and start it again: everything on it starts by itself. While it is
        stopped you pay for its disks and its address, about $14 a month.
      </P>
      <Code lang="bash">{`aws ec2 stop-instances --instance-ids "$(terraform output -raw instance_id)"
aws ec2 start-instances --instance-ids "$(terraform output -raw instance_id)"`}</Code>
      <H3 id="tiny-upgrades">Upgrades and settings</H3>
      <P>
        Change <C>release</C> and apply. Session Manager runs <C>agentswarms-converge</C> on the
        machine: it snapshots the data disk (<em>before upgrading from 2.2.0 to 2.2.1</em>), checks
        out the new release and reruns the installer, which keeps every secret, applies the new
        migrations and pulls the new images. The run&apos;s output is under Systems Manager, State
        Manager, in the association&apos;s history. Changing <C>app_env</C> and applying runs the
        same way, and only restarts what changed.
      </P>
      <P>
        To roll back, apply the previous release: migrations are written so the release before them
        runs on the newer schema. For a migration that went wrong, restore the{" "}
        <em>before upgrading</em> snapshot. The daily rotation does not remove those snapshots;
        delete old ones yourself.
      </P>

      <H2 id="rehearse">Rehearse it locally first</H2>
      <P>
        Before an apply on a real account, run it against AWS Emulator on your own machine. Every
        call goes to an emulated account, nothing reaches AWS, and nothing costs anything:
      </P>
      <Code lang="bash">{`bash deploy/aws/emulator/run.sh ecs apply /tmp/emu-ecs      # or vm, eks or tiny; then destroy
SIZE=xsmall bash deploy/aws/emulator/run.sh ecs apply /tmp/emu-ecs   # a size other than dev`}</Code>
      <P>
        It needs Docker, Terraform, curl and Python 3.9 or later, and it applies a copy of the root:
        the repository is never changed. It finds what <C>terraform validate</C> cannot: a request
        AWS refuses, a plan that only works once something exists, an order that fails on the way up
        or down. Its first run found two such bugs, both fixed in R484. It cannot show containers
        starting, DNS, certificates or anything inside Kubernetes, and where the emulator differs
        from AWS the copy bends, never the roots; <C>docs/deploy/AWS.md</C> lists each difference.
      </P>

      <H2 id="after-apply">After the apply</H2>
      <UL>
        <li>
          Sign in, then open Admin, Developer runtime, and run the preflight: every check passes.
        </li>
        <li>A notebook runs a cell, and an ETL run on the Python engine succeeds.</li>
        <li>Upload a CSV to the lakehouse and query it.</li>
        <li>
          Put load on the web tier and watch it scale out: in ECS service events, or with{" "}
          <C>kubectl get hpa</C>.
        </li>
        <li>
          On a Multi-AZ size, reboot RDS with failover. Sign-ins resume within about two minutes,
          and no task is replaced.
        </li>
      </UL>

      <H2 id="day-two">Day two</H2>
      <FieldList
        items={[
          {
            name: "Upgrade",
            body: (
              <>
                <C>terraform apply -var release=&lt;new&gt;</C>. The deploy task migrates first,
                then the services roll. ECS rolls back by itself when new tasks fail their health
                checks, and EKS when the deploy Job or the pods fail. VMs are replaced by an
                instance refresh that keeps half of them serving.
              </>
            ),
          },
          {
            name: "Roll back",
            body: "Apply the previous release: migrations are written so the release before them can run on the newer schema. A migration that went wrong is a restore, RDS point-in-time recovery to just before the upgrade.",
          },
          {
            name: "Scale",
            body: "The web tier scales on CPU. ECS adds instances through its capacity provider; EKS adds nodes with Cluster Autoscaler, the app pool and the sandbox pool apart.",
          },
          {
            name: "Start the services again (ECS)",
            body: (
              <>
                <C>terraform apply -var redeploy=$(date +%s)</C>, with your other variables. For
                services ECS gave up on: when their first tasks fail, its circuit breaker stops
                them, and an apply with nothing else changed leaves them stopped.
              </>
            ),
          },
          {
            name: "Logs and shell",
            body: (
              <>
                CloudWatch Logs, under <C>/agentswarms/&lt;name&gt;/</C> on VMs and ECS; on EKS only
                the control plane&apos;s logs go there (read pod logs with <C>kubectl logs</C>). A
                shell is <C>aws ssm start-session</C>: no SSH port is open.
              </>
            ),
          },
          {
            name: "Tear down",
            body: (
              <>
                <C>terraform destroy</C>. With <C>deletion_protection</C> on, the database keeps a
                final snapshot and the buckets and the secret stay. It takes the services down
                first, then the hosts, and the way out to the internet last. (Releases up to 2.2.1
                could take the NAT away first and wait for ever; there, set each service&apos;s
                desired count to 0 and wait for its tasks to go before destroying.) If the install
                is stopped, start it first.
              </>
            ),
          },
        ]}
      />

      <H3 id="from-2-2-1">Coming from 2.2.1 or earlier</H3>
      <P>
        The first apply of a later release does this beside the upgrade itself. Read the plan; each
        has a switch.
      </P>
      <Table
        headers={["What changes", "The switch"]}
        rows={[
          [
            "Bedrock is connected: a permission for the app's role, and a private endpoint (about $15 a month). An install that had enable_bedrock on keeps its endpoint",
            <>
              <C>enable_bedrock = false</C>, <C>bedrock_private_endpoint = false</C>
            </>,
          ],
          [
            "Alarms, and a dashboard (at most $5 a month). AWS mails admin_email a link to confirm",
            <C key="m">monitoring = false</C>,
          ],
          [
            "The groups of machines take stand-ins when AWS has none of their type. Those running stay as they are",
            <C key="f">instance_type_fallbacks = []</C>,
          ],
          [
            "On ecs and vm, the app's server reaches Supabase inside the network, not through the public address. Browsers as before",
            "None",
          ],
        ]}
      />

      <H3 id="stopping">Stopping it for a while</H3>
      <P>
        On <C>ecs</C> and <C>vm</C>, one command stops what costs most and one starts it again. The
        database, the buckets, the key, the secrets and the address all stay. Run it where you run
        Terraform, with the same AWS sign-in, after one apply of a release that has it. It works in
        Git Bash on Windows.
      </P>
      <Code lang="bash">{`cd deploy/aws/terraform/ecs        # or vm
bash ../../../aws/scripts/power.sh stop
bash ../../../aws/scripts/power.sh start
bash ../../../aws/scripts/power.sh status`}</Code>
      <UL>
        <li>
          <strong>Stopping</strong> takes 10 to 20 minutes: the services, then the machines, the NAT
          and the database, each once the one before is gone. It ends running notebooks, sandboxes
          and pipeline runs, and schedules do not run until it is started.
        </li>
        <li>
          <strong>Starting</strong> takes 15 to 25 minutes, most of it the database. AWS gives a
          stopped database&apos;s machine to others, so now and then it has none for it (
          <C>InsufficientDBInstanceCapacity</C>). The script asks again every 45 seconds for half an
          hour; if it gives up, nothing is lost: run it again later.
        </li>
        <li>
          <strong>AWS starts a stopped database by itself after seven days.</strong> For longer, run{" "}
          <C>stop</C> again each week: it stops the database alone.
        </li>
        <li>
          <strong>Do not apply or destroy while it is stopped.</strong> A plan warns you. Start it
          first.
        </li>
      </UL>
      <P>
        The times are estimates, and the script has been tested against a stand-in for the AWS CLI,
        not yet on a real account. What is still billed on <C>xsmall</C>, about $100 of its $310 a
        month: the private endpoints, the load balancer, the public addresses, the database&apos;s
        disk, the alarms, the key and the secrets. NAT gateways (<C>small</C> and up), Valkey (
        <C>medium</C> and up) and the VMs&apos; internal load balancer stay too. EKS has no such
        command: its control plane is $73 a month whether or not anything runs on it.
      </P>

      <H2 id="monitoring">Monitoring and alarms</H2>
      <P>
        <C>ecs</C>, <C>vm</C> and <C>eks</C> come with CloudWatch alarms, which write to{" "}
        <C>admin_email</C>, and one dashboard (<C>terraform output monitoring</C> has its address).
        None of the alarms is on while a healthy install is at rest.
      </P>
      <Callout kind="warn" title="Confirm the first message">
        AWS mails <C>admin_email</C> a link to confirm. Until somebody follows it, no alarm is sent.
        An alarm writes when it starts, not when it is over.
      </Callout>
      <Table
        headers={["Alarm", "It writes when", "On xsmall", "Where"]}
        rows={[
          [
            <C key="a">db-memory</C>,
            "less than 7.5% of the database's memory is free, for 10 minutes",
            "under 77 MB",
            "all",
          ],
          [
            <C key="a">db-swap</C>,
            "it has more than a fifth of its memory in swap (512 MB at most), for 15 minutes",
            "over 205 MB",
            "all",
          ],
          [
            <C key="a">db-connections</C>,
            "it has over 80% of the connections its class allows, for 10 minutes",
            "over 67",
            "all",
          ],
          [
            <C key="a">db-write-latency</C>,
            "writing to its disk takes over 50 ms, for 10 minutes",
            "",
            "all",
          ],
          [
            <C key="a">db-credits</C>,
            "it has used six hours more CPU than its class earns (burstable classes, db.t…)",
            "72 credits",
            "all",
          ],
          [
            <C key="a">slow</C>,
            "one request in twenty to Supabase takes over 3 seconds, for 10 minutes",
            "",
            "all",
          ],
          [
            <C key="a">errors</C>,
            "over 1% of requests, and more than five, fail with a 5XX answer in 5 minutes",
            "",
            "all",
          ],
          [
            <C key="a">unhealthy-…</C>,
            "a copy of the app, Supabase or the notebook gateway fails its check for 10 minutes",
            "",
            "all",
          ],
          [
            <C key="a">app-hosts-cpu</C>,
            "the machines are over 80% busy, for 15 minutes",
            "",
            "all",
          ],
          [
            <C key="a">web-cpu</C>,
            "web is over 75% of the CPU reserved for it, for 10 minutes: it has no more to add",
            "",
            "ecs",
          ],
          [
            <C key="a">supabase-cpu</C>,
            "Supabase is over 100% of the CPU reserved for it, for 10 minutes",
            "over a quarter CPU",
            "ecs",
          ],
          [
            <C key="a">hosts-full</C>,
            "a task has waited 15 minutes for a host with room",
            "",
            "ecs",
          ],
          [
            <C key="a">fargate-quota</C>,
            "Fargate runs over 80% of the vCPUs the account may use",
            "",
            "ecs, vm",
          ],
        ]}
      />
      <P>
        The database&apos;s thresholds follow its class (<C>db_instance_class</C>). The dashboard
        shows the same figures over time, with memory, what the hosts have reserved, and what chats
        cost in models each hour. At list price it is up to $5 a month: $0.10 for each metric an
        alarm watches, and $3 for the dashboard. An account&apos;s first ten alarms and three
        dashboards are free. <C>monitoring = false</C> leaves all of it out.
      </P>

      <H2 id="what-it-builds">What it builds, and why</H2>
      <FieldList
        items={[
          {
            name: "Network",
            body: "Four subnets per AZ: public (the load balancer and NAT), app, sandbox (no route out at all; used on VMs and ECS) and data (RDS, and Valkey on ECS at medium and large). There a sandbox reaches the egress proxy, the app for its callbacks, and the VPC endpoints for ECR, Logs and S3. On EKS the sandbox pods run on a tainted node pool in the app subnets, and NetworkPolicy keeps them to the egress proxy and the app. On VMs and ECS the app's server calls Supabase inside the app subnets, and browsers through the load balancer. The app subnets reach the internet through a NAT gateway per AZ, or on dev and xsmall through a NAT instance per AZ that replaces itself.",
          },
          {
            name: "Sandboxes",
            body: (
              <>
                On VMs and ECS, a Fargate task per sandbox (<C>NOTEBOOK_RUNTIME_BACKEND=ecs</C>),
                with no IAM role, a read-only root and every capability dropped. It starts with a
                one-time nonce, never its secrets, and trades it at the app for its environment
                once. On EKS, a pod per sandbox on a tainted node pool, in a namespace with a quota,
                behind a NetworkPolicy the VPC CNI enforces.
              </>
            ),
          },
          {
            name: "Model serving",
            body: (
              <>
                By default a warm endpoint is sandboxes the app scales. On EKS,{" "}
                <C>serving_kserve = true</C> installs cert-manager and KServe v0.21.0 and makes each
                endpoint an InferenceService that a HorizontalPodAutoscaler scales, with the Cluster
                Autoscaler adding nodes. Predictor pods have no IAM role and no route to S3: each
                asks the app for its own model with its endpoint&apos;s token, because it runs the
                model&apos;s own code. See{" "}
                <DocLink to="/docs/ml/serving#kserve">ML Models · Serving</DocLink>.
              </>
            ),
          },
          {
            name: "Egress",
            body: (
              <>
                The proxy fetches the allow-list from the app (<C>NOTEBOOK_EGRESS_MODE=pull</C>)
                and, unlike the Docker Compose proxy, refuses private addresses unless they are
                listed by IP.
              </>
            ),
          },
          {
            name: "Scheduler",
            body: (
              <>
                On ECS and EKS the analytics tier runs it (<C>APP_ROLE=analytics</C>) and the web
                tier never does; VMs have no analytics tier, so each VM&apos;s app runs it. Either
                way a lease in the database keeps it to one at a time.
              </>
            ),
          },
          {
            name: "Health checks",
            body: (
              <>
                The load balancer asks the app <C>/api/health/ready?scope=local</C>, which does not
                depend on the database, so a failover does not empty the pool. It asks
                Supabase&apos;s gateway <C>/gateway/health</C>, answered only when GoTrue, PostgREST
                and storage-api each answer their own liveness check, also without the database: a
                VM, task or pod whose services died or hung leaves the rotation (and on VMs and ECS
                is replaced) instead of failing its share of sign-ins. On EKS every Supabase pod has
                its own readiness and liveness probes, and the gateway&apos;s readiness is the
                gateway alone, so one service down does not unready every gateway.
              </>
            ),
          },
          {
            name: "Zones",
            body: (
              <>
                Two or more copies of every service from <C>xsmall</C> up, spread over the zones: on
                ECS with EC2 capacity one task per zone before any zone gets a second (Fargate
                spreads by itself); on EKS pods spread over zones, then nodes, with a disruption
                budget keeping one of each through a node drain.
              </>
            ),
          },
          {
            name: "Database TLS",
            body: (
              <>
                RDS refuses unencrypted connections. storage-api also checks the certificate against
                Amazon&apos;s authority for the region, which Terraform reads from AWS&apos;s trust
                store; on VMs GoTrue and PostgREST check it too. On ECS and EKS those two are
                encrypted without that check.
              </>
            ),
          },
          {
            name: "What RDS does without",
            body: (
              <>
                RDS&apos;s admin is not a superuser. The bootstrap creates the <C>postgres</C> role
                GoTrue&apos;s migrations name; PostgREST is told to refuse the tokens of ended
                sessions (<C>PGRST_DB_PRE_REQUEST</C>), which a superuser would set in the database;
                and migrations skip <C>pg_cron</C>, <C>pgmq</C> and <C>supabase_vault</C>, which
                nothing needs: the app&apos;s scheduler does every purge and clean-up.
              </>
            ),
          },
          {
            name: "Lakehouse",
            body: "The DuckLake catalog is a second database on the same RDS, with its own role. The data is in the lake bucket, signed with the app's role: no access keys.",
          },
        ]}
      />
      <Callout kind="info">
        The sandbox, egress and node-pool settings these targets set for you are listed with the
        rest on <DocLink to="/docs/self-hosting/settings">All settings</DocLink>.
      </Callout>

      <NextPrev current="/docs/self-hosting/aws" />
    </>
  );
}
