"""The AWS architecture diagrams in docs/deploy/AWS.md, one per Terraform root.

    bash deploy/aws/diagrams/render.sh

Drawn from what deploy/aws/terraform builds (read 2026-12-16), not from the
plan: change a root, change its drawing here, and render again. The images go
to public/docs-shots/aws/, where the AWS guide and the in-app docs read them.
The icons are the AWS Architecture Icons that the diagrams library bundles;
the software inside the machines uses the library's generic icons.
"""
import os

from diagrams import Cluster, Diagram, Edge
from diagrams.aws.compute import (
    EC2,
    ECR,
    ECS,
    EKS,
    EC2AutoScaling,
    EC2ElasticIpAddress,
    ElasticContainerServiceContainer as Container,
    Fargate,
    Lambda,
)
from diagrams.aws.cost import Budgets
from diagrams.aws.database import RDSPostgresqlInstance, ElasticacheForRedis
from diagrams.aws.general import Users
from diagrams.aws.management import CloudwatchLogs, SystemsManager
from diagrams.aws.network import (
    ALB,
    CloudFront,
    CloudMap,
    Endpoint,
    InternetGateway,
    NATGateway,
    Route53,
)
from diagrams.aws.security import ACM, KMS, SecretsManager
from diagrams.aws.storage import (
    ElasticBlockStoreEBSSnapshot as Snapshot,
    ElasticBlockStoreEBSVolume as Volume,
    SimpleStorageServiceS3Bucket as Bucket,
)
from diagrams.k8s.compute import Pod
from diagrams.onprem.analytics import Spark
from diagrams.onprem.container import Docker
from diagrams.onprem.database import Postgresql
from diagrams.onprem.inmemory import Redis
from diagrams.onprem.network import Caddy, Kong, Nginx

OUT = os.path.join(os.path.dirname(__file__), "..", "..", "..", "public", "docs-shots", "aws")

FONT = "DejaVu Sans"
GRAPH = {
    "fontname": FONT,
    "fontsize": "26",
    "labelloc": "t",
    "pad": "0.5",
    "nodesep": "0.55",
    "ranksep": "0.9",
    "splines": "spline",
    "compound": "true",
    # The default ranking fails ("trouble in init_rank") on edges that may not
    # bend the layout between clusters; newrank handles them.
    "newrank": "true",
    "dpi": "80",
}
NODE = {"fontname": FONT, "fontsize": "14"}
EDGE = {"fontname": FONT, "fontsize": "13", "color": "#545B64", "penwidth": "1.6"}

# What a line carries, by colour; the AWS guide says so under each drawing.
REQUEST = "#2E73B8"  # people's requests, in through the edge
DATA = "#3F8624"  # the app's and Supabase's reads and writes
CODE = "#DD344C"  # people's code: sandboxes and their way out
CONTROL = "#7D8998"  # deploy, images, secrets, logs


def req(text=""):
    return Edge(label=text, color=REQUEST, fontcolor=REQUEST)


def data(text=""):
    return Edge(label=text, color=DATA, fontcolor=DATA)


def code(text="", both=False):
    return Edge(label=text, color=CODE, fontcolor=CODE, forward=True, reverse=both)


def control(text=""):
    # Beside the main flow: drawn, but never allowed to bend the layout.
    return Edge(label=text, color=CONTROL, fontcolor=CONTROL, style="dashed", constraint="false")


def style(color, fill, dashed=False):
    return {
        "fontname": FONT,
        "fontsize": "16",
        "labeljust": "l",
        "pencolor": color,
        "bgcolor": fill,
        "style": "dashed,rounded" if dashed else "rounded",
        "penwidth": "1.4",
    }


# The colours AWS's own architecture diagrams use for these groups.
CLOUD = style("#232F3E", "#FFFFFF")
REGION = style("#00A4A6", "#FFFFFF", dashed=True)
VPC = style("#8C4FFF", "#FFFFFF")
PUBLIC = style("#7AA116", "#F2F6E8")
PRIVATE = style("#00A4A6", "#E6F6F7")
ISOLATED = style("#DD344C", "#FDEDEF")
GROUP = style("#7D8998", "#FAFAFA", dashed=True)
BOX = style("#ED7100", "#FFF8F0")


def label(*lines):
    return "\n".join(lines)


def ingress(users, edge_label="HTTPS"):
    """Route 53 and ACM with a domain, CloudFront without: the same on every root."""
    with Cluster("Edge", graph_attr=GROUP):
        dns = Route53(label("Route 53", "alias to the load balancer", "(with domain_name)"))
        cert = ACM(label("ACM certificate", "(with domain_name)"))
        cdn = CloudFront(label("CloudFront", "without a domain:", "*.cloudfront.net, origin", "locked by header + prefix list"))
    users >> req(edge_label) >> dns
    users >> req("or") >> cdn
    cert >> control() >> dns
    return dns, cert, cdn


def tiny():
    with Diagram(
        "AgentSwarms on AWS: one machine (tiny/)",
        filename=os.path.join(OUT, "aws-tiny"),
        outformat="png",
        show=False,
        direction="LR",
        graph_attr=GRAPH,
        node_attr=NODE,
        edge_attr=EDGE,
    ):
        users = Users("People")
        with Cluster("AWS Cloud", graph_attr=CLOUD):
            dns = Route53(label("Route 53", "A record to the Elastic IP", "(with domain_name)"))
            cdn = CloudFront(label("CloudFront", "without a domain;", "X-Origin-Verify header"))
            with Cluster("Region · one Availability Zone", graph_attr=REGION):
                with Cluster("VPC 10.42.0.0/16", graph_attr=VPC):
                    with Cluster("Public subnet 10.42.0.0/24 · no NAT", graph_attr=PUBLIC):
                        eip = EC2ElasticIpAddress("Elastic IP")
                        with Cluster(
                            label("EC2 t4g.xlarge · AL2023 arm64", "auto-recovery · no SSH · Docker"),
                            graph_attr=BOX,
                        ):
                            caddy = Caddy(label("Caddy :80 / :443", "Let's Encrypt with a domain"))
                            app = Container(label("AgentSwarms app", ":8080"))
                            nbgw = Container(label("Notebook gateway", ":8090  (/nbgw)"))
                            with Cluster("Self-hosted Supabase", graph_attr=GROUP):
                                kong = Kong(label("Supabase gateway", ":8000"))
                                sb = Container(label("GoTrue · PostgREST", "Storage · Realtime"))
                                pg = Postgresql("Postgres")
                            with Cluster("Data services", graph_attr=GROUP):
                                cat = Postgresql(label("Lakehouse catalog", "Postgres 16"))
                                obj = Container(label("Object store", "S3 API: the lake"))
                                cache = Redis("Valkey")
                                spark = Spark("Spark Connect")
                            with Cluster("People's code", graph_attr=ISOLATED):
                                sbx = Docker(label("Sandbox containers", "internal network only"))
                                egress = Container(label("Egress proxy", "allow-lists"))
                        disk = Volume(label("Data volume 100 GB gp3", "/opt/agentswarms: Docker data,", "Postgres, the lake, settings"))
            snaps = Snapshot(label("Daily snapshots (DLM)", "last 7 kept; one before", "each upgrade"))
            secret = SecretsManager(label("Secrets Manager", "the admin's password"))
            ssm = SystemsManager(label("Systems Manager", "converges on a new release"))
            budget = Budgets(label("AWS Budgets", "(optional)"))

        users >> req("HTTPS") >> dns >> req() >> eip
        users >> req("or") >> cdn >> req() >> eip
        eip >> req() >> caddy
        caddy >> req("/auth /rest /storage /realtime") >> kong
        kong >> data() >> sb >> data() >> pg
        caddy >> req("/nbgw") >> nbgw
        caddy >> req("everything else") >> app
        app >> data() >> [cat, obj, cache, spark]
        app >> code("starts, through a socket proxy") >> sbx
        sbx >> code("out only through") >> egress
        disk >> control("daily") >> snaps
        ssm >> control() >> caddy
        app >> control() >> secret
        budget


def shared_data(group_label="Data subnets · no route out"):
    with Cluster(group_label, graph_attr=ISOLATED):
        db = RDSPostgresqlInstance(
            label("RDS PostgreSQL 17", "Multi-AZ from xsmall", "postgres: Supabase + the app", "lakehouse_catalog: the lake's catalog")
        )
    return db


def regional(extra=None, kms_text=("RDS, S3, secrets, ECR",), logs_text=("/agentswarms/<name>/",)):
    with Cluster("Regional services", graph_attr=GROUP):
        lake = Bucket(label("S3 lake bucket", "Parquet, the lakehouse"))
        files = Bucket(label("S3 storage bucket", "uploads, chat files"))
        kms = KMS(label("KMS key", *kms_text))
        secrets = SecretsManager(label("Secrets Manager", "<name>/app, filled by", "a bootstrap Lambda"))
        logs = CloudwatchLogs(label("CloudWatch Logs", *logs_text))
        budget = Budgets(label("AWS Budgets", "(optional)"))
        nodes = {"lake": lake, "files": files, "kms": kms, "secrets": secrets, "logs": logs, "budget": budget}
        if extra:
            nodes.update(extra())
    return nodes


def vm():
    with Diagram(
        "AgentSwarms on AWS: VMs behind a load balancer (vm/)",
        filename=os.path.join(OUT, "aws-vm"),
        outformat="png",
        show=False,
        direction="LR",
        graph_attr=GRAPH,
        node_attr=NODE,
        edge_attr=EDGE,
    ):
        users = Users("People")
        with Cluster("AWS Cloud", graph_attr=CLOUD):
            dns, cert, cdn = ingress(users)
            with Cluster("Region", graph_attr=REGION):
                with Cluster("VPC 10.40.0.0/16 · 2 or 3 Availability Zones", graph_attr=VPC):
                    igw = InternetGateway("Internet gateway")
                    with Cluster("Public subnets", graph_attr=PUBLIC):
                        alb = ALB(label("Application Load Balancer", "app 8080 · Supabase 8000", "notebooks 8090"))
                        nat = NATGateway(label("NAT, one per zone", "(instances on dev/xsmall)"))
                    with Cluster("App subnets", graph_attr=PRIVATE):
                        asg = EC2AutoScaling(label("Auto Scaling group", "2–10 VMs across the zones", "CPU 60% target · rolling refresh"))
                        with Cluster("Each VM (Docker)", graph_attr=BOX):
                            app = Container(label("AgentSwarms app :8080  (/*)", "runs the scheduler", "under a database lease"))
                            gw = Nginx(label("Supabase gateway :8000", "(/auth /rest /storage)", "health asks all three"))
                            sb = Container(label("GoTrue · PostgREST", "storage-api"))
                            nbgw = Container(label("Notebook gateway", ":8090  (/nbgw)"))
                            tools = Container(label("docgen · js-sandbox", "internal network only"))
                        ilb = ALB(label("Internal load balancer", "sandbox callbacks"))
                        egress = Fargate(label("Egress proxy", "Fargate service"))
                    with Cluster("Sandbox subnets · no route out", graph_attr=ISOLATED):
                        sbx = Fargate(label("Sandboxes: one Fargate", "task each (Spot for batch)", "no task role, read-only root"))
                        vpce = Endpoint(label("Interface endpoints", "ECR · CloudWatch Logs"))
                    db = shared_data()
                    s3e = Endpoint(label("S3 gateway endpoint"))
                with Cluster("Deploy, once per release", graph_attr=GROUP):
                    runner = Lambda(label("run-task Lambda"))
                    deploy = Fargate(label("Deploy task: bootstrap,", "migrations, first admin"))
                ecr = ECR(label("ECR", "the sandbox image"))
                reg = regional()

        dns >> req() >> alb
        cdn >> req() >> alb
        alb >> req() >> [app, gw, nbgw]
        gw >> req() >> sb
        asg >> control("runs") >> app
        app >> req() >> tools
        app >> code("RunTask") >> sbx
        sbx >> code("callbacks") >> ilb >> code() >> app
        sbx >> code(":3128") >> egress >> code() >> nat >> code() >> igw
        egress >> control("allow-list") >> ilb
        sbx >> control() >> vpce
        [app, sb] >> data() >> db
        [app, sb] >> data() >> s3e
        s3e >> data() >> [reg["lake"], reg["files"]]
        runner >> control() >> deploy >> control() >> db
        ecr >> control() >> sbx
        app >> control() >> reg["secrets"]


def ecs():
    with Diagram(
        "AgentSwarms on AWS: Amazon ECS (ecs/)",
        filename=os.path.join(OUT, "aws-ecs"),
        outformat="png",
        show=False,
        direction="LR",
        graph_attr=GRAPH,
        node_attr=NODE,
        edge_attr=EDGE,
    ):
        users = Users("People")
        with Cluster("AWS Cloud", graph_attr=CLOUD):
            dns, cert, cdn = ingress(users)
            with Cluster("Region", graph_attr=REGION):
                with Cluster("VPC 10.40.0.0/16 · 2 or 3 Availability Zones", graph_attr=VPC):
                    igw = InternetGateway("Internet gateway")
                    with Cluster("Public subnets", graph_attr=PUBLIC):
                        alb = ALB(label("Application Load Balancer", "IP targets: app 8080", "Supabase 8000 · notebooks 8090"))
                        nat = NATGateway(label("NAT, one per zone", "(instances on dev/xsmall)"))
                    with Cluster("App subnets", graph_attr=PRIVATE):
                        with Cluster(
                            label("ECS cluster · EC2 capacity provider", "Auto Scaling group, tasks spread over zones"),
                            graph_attr=BOX,
                        ):
                            web = ECS(label("web  (/*)", "autoscaled on CPU"))
                            analytics = ECS(label("analytics", "runs the scheduler"))
                            supa = ECS(label("supabase  (/auth /rest /storage)", "nginx gateway, GoTrue,", "PostgREST, storage-api"))
                            nbgw = ECS(label("notebook-gateway  (/nbgw)"))
                        with Cluster("On Fargate", graph_attr=GROUP):
                            tools = Fargate(label("docgen · js-sandbox", "only the app reaches them"))
                            egress = Fargate(label("Egress proxy", "egress.<name>.internal"))
                        cmap = CloudMap(label("Cloud Map", "<name>.internal"))
                    with Cluster("Sandbox subnets · no route out", graph_attr=ISOLATED):
                        sbx = Fargate(label("Sandboxes: one Fargate", "task each (Spot for batch)", "no task role, read-only root"))
                        vpce = Endpoint(label("Interface endpoints", "ECR · CloudWatch Logs"))
                    with Cluster("Data subnets · no route out", graph_attr=ISOLATED):
                        db = RDSPostgresqlInstance(
                            label("RDS PostgreSQL 17", "Multi-AZ from xsmall", "postgres: Supabase + the app", "lakehouse_catalog")
                        )
                        cache = ElasticacheForRedis(label("ElastiCache Valkey", "TLS + AUTH", "(medium and large)"))
                    s3e = Endpoint(label("S3 gateway endpoint"))
                with Cluster("Deploy, once per release", graph_attr=GROUP):
                    runner = Lambda(label("run-task Lambda"))
                    deploy = Fargate(label("Deploy task: bootstrap,", "migrations, first admin"))
                ecr = ECR(label("ECR", "the sandbox image"))
                reg = regional()

        dns >> req() >> alb
        cdn >> req() >> alb
        alb >> req() >> [web, supa, nbgw]
        [web, analytics] >> req() >> tools
        web >> code("starts (RunTask) · callbacks :8080", both=True) >> sbx
        sbx >> code(":3128") >> egress >> code() >> nat >> code() >> igw
        egress >> control("allow-list") >> web
        sbx >> control() >> vpce
        [web, analytics, supa] >> data() >> db
        [web, analytics] >> data() >> cache
        [web, analytics, supa] >> data() >> s3e
        s3e >> data() >> [reg["lake"], reg["files"]]
        cmap >> control("names") >> egress
        runner >> control() >> deploy >> control() >> db
        ecr >> control() >> sbx
        web >> control() >> reg["secrets"]


def eks():
    with Diagram(
        "AgentSwarms on AWS: Amazon EKS (eks/)",
        filename=os.path.join(OUT, "aws-eks"),
        outformat="png",
        show=False,
        direction="LR",
        graph_attr=GRAPH,
        node_attr=NODE,
        edge_attr=EDGE,
    ):
        users = Users("People")
        with Cluster("AWS Cloud", graph_attr=CLOUD):
            dns, cert, cdn = ingress(users)
            with Cluster("Region", graph_attr=REGION):
                with Cluster("VPC 10.40.0.0/16 · 2 or 3 Availability Zones", graph_attr=VPC):
                    igw = InternetGateway("Internet gateway")
                    with Cluster("Public subnets", graph_attr=PUBLIC):
                        alb = ALB(label("Application Load Balancer", "TargetGroupBinding to pods", "app 8080 · Supabase 8000 · 8090"))
                        nat = NATGateway(label("NAT, one per zone", "(instances on dev/xsmall)"))
                    with Cluster("App subnets", graph_attr=PRIVATE):
                        cp = EKS(label("EKS 1.35 control plane", "secrets encrypted with KMS", "Pod Identity · access entries"))
                        with Cluster("App node pool (managed node group)", graph_attr=BOX):
                            web = Pod(label("web  (/*)", "autoscaled (HPA)"))
                            analytics = Pod(label("analytics", "runs the scheduler"))
                            supa = Pod(label("Supabase  (/auth /rest /storage)", "nginx gateway, GoTrue, PostgREST,", "storage-api; spread over zones, nodes"))
                            nbgw = Pod("notebook-gateway  (/nbgw)")
                            tools = Pod(label("docgen · js-sandbox", "NetworkPolicy: no egress"))
                            egress = Pod(label("Egress proxy"))
                            addons = Pod(label("Load Balancer Controller", "External Secrets", "Cluster Autoscaler"))
                        with Cluster("Sandbox node pool · tainted (from zero on dev/xsmall)", graph_attr=ISOLATED):
                            sbx = Pod(label("Sandboxes: pods and Jobs", "NetworkPolicy: out only to the", "egress proxy and the app"))
                        with Cluster("GPU node pool · optional, from zero", graph_attr=GROUP):
                            gpu = Pod(label("Training on NVIDIA GPUs"))
                    db = shared_data()
                    s3e = Endpoint(label("S3 gateway endpoint"))
                deployjob = Pod(label("Helm hook Job: bootstrap,", "migrations, first admin"))
                # On EKS only the control plane's logs reach CloudWatch; the
                # key also encrypts Kubernetes secrets, and there is no ECR.
                reg = regional(
                    kms_text=("RDS, S3, secrets,", "Kubernetes secrets"),
                    logs_text=("EKS control-plane logs;", "pod logs stay in the cluster"),
                )

        dns >> req() >> alb
        cdn >> req() >> alb
        alb >> req() >> [web, supa, nbgw]
        [web, analytics] >> req() >> tools
        web >> code("starts pods and Jobs · callbacks", both=True) >> sbx
        web >> code("training") >> gpu
        sbx >> code(":3128") >> egress >> code() >> nat >> code() >> igw
        [web, analytics, supa] >> data() >> db
        [web, analytics, supa] >> data() >> s3e
        s3e >> data() >> [reg["lake"], reg["files"]]
        addons >> control("copies secrets") >> reg["secrets"]
        cp >> control("control-plane logs") >> reg["logs"]
        deployjob >> control() >> db


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for draw in (tiny, vm, ecs, eks):
        draw()
        print("drew", draw.__name__)
