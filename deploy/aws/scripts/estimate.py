#!/usr/bin/env python3
"""What each size costs a month, in each region, from AWS's own price list.

    python deploy/aws/scripts/estimate.py                     # the guide's regions
    python deploy/aws/scripts/estimate.py ap-northeast-1      # any others
    python deploy/aws/scripts/estimate.py --write             # and keep the result

It reads what the Terraform builds from deploy/aws/spec/sizes.json and the prices
from https://pricing.us-east-1.amazonaws.com, which is public: no AWS account, no
keys, nothing sent. The EC2 file is about 300 MB a region and is read as it
arrives, never stored; expect a few minutes.

--write puts the totals in deploy/aws/spec/estimates.json, which the guides' tables
are held to by tests/unit/awsDeploy.test.ts.

On demand, Graviton, 730 hours, before tax. NOT in it: data (through the NAT, the
load balancer's capacity units, between zones), S3, logs, sandboxes while they run,
snapshots beyond the first copy, and what models cost.
"""

import concurrent.futures
import csv
import datetime
import io
import json
import pathlib
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[3]
SPEC = ROOT / "deploy/aws/spec"
OFFERS = "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws"
HOURS = 730
REGIONS = {
    "us-east-1": "US East (N. Virginia)",
    "eu-west-2": "UK (London)",
    "eu-west-1": "Europe (Ireland)",
    "eu-central-1": "Europe (Frankfurt)",
    "ap-south-1": "India (Mumbai)",
    "ap-southeast-1": "Singapore",
}


def rows(service, region, keep):
    """The on-demand rows of a price file whose raw line `keep` accepts."""
    url = f"{OFFERS}/{service}/current/{region}/index.csv"
    with urllib.request.urlopen(url, timeout=600) as r:
        lines = io.TextIOWrapper(r, encoding="utf-8", newline="")
        header = None
        for line in lines:
            if header is None:
                # Five lines about the file come before the column names.
                if line.startswith('"SKU"'):
                    header = next(csv.reader([line]))
                continue
            if '"OnDemand"' in line and keep(line):
                row = dict(zip(header, next(csv.reader([line]))))
                # A reserved price names OnDemand too, in another column.
                if row["TermType"] == "OnDemand":
                    yield row


def usage(row):
    """The usage type without its region's prefix: EUW2-BoxUsage:x is BoxUsage:x."""
    u = row["usageType"]
    head, _, tail = u.partition("-")
    # TS is a load balancer's trust store, priced apart, and not a region.
    region = head.isupper() and head.isalnum() and len(head) <= 5 and head != "TS"
    return tail if tail and region else u


def one(prices, name, value):
    value = float(value)
    if value <= 0:
        return
    if name in prices and abs(prices[name] - value) > 1e-9:
        raise SystemExit(f"two prices for {name}: {prices[name]} and {value}; the filter is too wide")
    prices[name] = value


def prices_of(region, tiers):
    ec2, rds, cache = set(), set(), set()
    for t in tiers.values():
        if "machine" in t:
            ec2.add(t["machine"]["instance_type"])
            continue
        ec2 |= {t["ecs"]["instance_type"], t["vm"]["instance_type"]}
        ec2 |= {t["eks"]["instance_type"], t["eks"]["sandbox_instance_type"]}
        rds.add(t["rds"]["instance_class"])
        if t.get("valkey"):
            cache.add(t["valkey"]["node_type"])
    ec2.add("t4g.nano")
    p = {}

    # By instance type: the usage type shortens db.r7g.xlarge to db.r7g.xl.
    db = [f'"{x}"' for x in rds] + ["GP3-Storage\""]
    for r in rows("AmazonRDS", region, lambda s: any(w in s for w in db)):
        u = usage(r)
        if u.startswith(("InstanceUsage:", "Multi-AZUsage:")) and r.get("Database Engine") == "PostgreSQL":
            one(p, r["Instance Type"] + ("+standby" if u.startswith("Multi") else ""), r["PricePerUnit"])
        elif u in ("RDS:GP3-Storage", "RDS:Multi-AZ-GP3-Storage") and r.get("Database Engine") in (
            "PostgreSQL",
            "Any",
        ):
            one(p, "db-gp3+standby" if "Multi" in u else "db-gp3", r["PricePerUnit"])

    for r in rows("AWSELB", region, lambda s: "LoadBalancerUsage" in s):
        if usage(r) == "LoadBalancerUsage" and r.get("operation") == "LoadBalancing:Application":
            one(p, "alb", r["PricePerUnit"])
    for r in rows("AmazonVPC", region, lambda s: "VpcEndpoint-Hours" in s or "InUseAddress" in s):
        if usage(r) == "VpcEndpoint-Hours" and r.get("operation") == "VpcEndpoint":
            one(p, "endpoint", r["PricePerUnit"])
        elif usage(r) == "PublicIPv4:InUseAddress":
            one(p, "ipv4", r["PricePerUnit"])
    for r in rows("AmazonECS", region, lambda s: "Fargate-ARM" in s):
        if usage(r) == "Fargate-ARM-vCPU-Hours:perCPU":
            one(p, "fargate-vcpu", r["PricePerUnit"])
        elif usage(r) == "Fargate-ARM-GB-Hours":
            one(p, "fargate-gb", r["PricePerUnit"])
    for r in rows("AmazonElastiCache", region, lambda s: any(f"NodeUsage:{x}\"" in s for x in cache)):
        if usage(r).startswith("NodeUsage:") and r.get("Cache Engine") == "Valkey":
            one(p, usage(r)[len("NodeUsage:") :], r["PricePerUnit"])
    for r in rows("AmazonEKS", region, lambda s: "AmazonEKS-Hours:perCluster" in s):
        if usage(r) == "AmazonEKS-Hours:perCluster":
            one(p, "eks", r["PricePerUnit"])
    wanted = [f"BoxUsage:{x}\"" for x in ec2] + ["NatGateway-Hours\"", "EBS:VolumeUsage.gp3\""]
    for r in rows("AmazonEC2", region, lambda s: any(w in s for w in wanted)):
        u = usage(r)
        if u.startswith("BoxUsage:"):
            if (
                r.get("Operating System") == "Linux"
                and r.get("Tenancy") == "Shared"
                and r.get("CapacityStatus") == "Used"
                and r.get("Pre Installed S/W") == "NA"
                and r.get("operation") == "RunInstances"
            ):
                one(p, u[len("BoxUsage:") :], r["PricePerUnit"])
        elif u == "NatGateway-Hours" and r.get("operation") == "NatGateway":
            one(p, "nat-gateway", r["PricePerUnit"])
        elif u == "EBS:VolumeUsage.gp3":
            one(p, "gp3", r["PricePerUnit"])
    return p


def fargate(p, size, count):
    return count * HOURS * (size["cpu"] / 1024 * p["fargate-vcpu"] + size["memory"] / 1024 * p["fargate-gb"])


def monitoring(t, target):
    """The alarms and the dashboard (modules/monitoring), at the same price in every region.

    An account's first ten alarms and three dashboards are free, so a small one
    pays less than this.
    """
    alarms = 4 + (1 if t["rds"]["instance_class"].startswith("db.t") else 0)  # the database
    alarms += 1 + 3 + 3  # slow, unhealthy (three target groups), errors (made of three metrics)
    alarms += 1  # the machines' CPU
    alarms += {"ecs": 4, "vm": 1, "eks": 0}[target]  # two services, a full cluster, Fargate's quota
    return 0.10 * alarms + 3.00


def month(p, t):
    """{target: {item: dollars a month}} for a size, as the Terraform builds it."""
    if "machine" in t:
        m = t["machine"]
        return {
            "tiny": {
                "machine": p[m["instance_type"]] * HOURS,
                "disks": (30 + m["data_gb"]) * p["gp3"],
                "address": p["ipv4"] * HOURS,
                "secrets and keys": 0.40,
            }
        }
    nats = 1 if t["single_nat"] else t["azs"]
    shared = {
        "database": HOURS * p[t["rds"]["instance_class"] + ("+standby" if t["rds"]["multi_az"] else "")]
        + t["rds"]["storage_gb"] * p["db-gp3+standby" if t["rds"]["multi_az"] else "db-gp3"],
        "load balancer": p["alb"] * HOURS,
        # One for the load balancer in each zone, one for each NAT.
        "public addresses": (t["azs"] + nats) * p["ipv4"] * HOURS,
        "nat": nats * (p["nat-gateway"] * HOURS if t["nat"] == "gateway" else p["t4g.nano"] * HOURS + 8 * p["gp3"]),
        # The app's secret and the database's, and the key they share.
        "secrets and keys": 2 * 0.40 + 1.00,
    }
    # ECR (two), CloudWatch Logs and Bedrock.
    endpoints = {"private endpoints": 4 * t["interface_endpoint_azs"] * p["endpoint"] * HOURS}
    egress = fargate(p, {"cpu": 256, "memory": 512}, t["ecs"]["egress_count"])
    ecs, vm, eks = t["ecs"], t["vm"], t["eks"]
    out = {
        "ecs": {
            **shared,
            **endpoints,
            "hosts": ecs["instances"]["desired"] * (p[ecs["instance_type"]] * HOURS + 40 * p["gp3"]),
            "fargate": egress + sum(fargate(p, s, ecs["internal_count"]) for s in ecs["internal"].values()),
            "monitoring": monitoring(t, "ecs"),
        },
        "vm": {
            **shared,
            **endpoints,
            "hosts": vm["desired"] * (p[vm["instance_type"]] * HOURS + VM_DISK * p["gp3"]),
            "fargate": egress,
            # The second one, inside the network, that sandboxes call back on.
            "internal load balancer": p["alb"] * HOURS,
            "monitoring": monitoring(t, "vm"),
        },
        "eks": {
            **shared,
            "control plane": p["eks"] * HOURS,
            # Bedrock's; pods reach the rest through the NAT.
            "private endpoints": t["azs"] * p["endpoint"] * HOURS,
            "monitoring": monitoring(t, "eks"),
            "hosts": eks["desired"] * (p[eks["instance_type"]] * HOURS + 60 * p["gp3"])
            + eks["sandbox_min"] * (p[eks["sandbox_instance_type"]] * HOURS + 60 * p["gp3"]),
        },
    }
    if t.get("valkey"):
        # ECS only (modules/data), with its address in a secret of its own.
        out["ecs"]["valkey"] = (1 + t["valkey"]["replicas"]) * p[t["valkey"]["node_type"]] * HOURS + 0.40
    return out


def vm_disk():
    """The VMs' disk, from their module's default."""
    text = (ROOT / "deploy/aws/terraform/modules/app-vm/variables.tf").read_text(encoding="utf-8")
    block = text[text.index('variable "disk_gb"') :]
    return int(block[block.index("default") :].split("=", 1)[1].split()[0])


VM_DISK = vm_disk()


def rounded(x):
    """To $5 under $1,000 and $50 above: an estimate that says it is one."""
    step = 5 if x < 1000 else 50
    return int(step * round(x / step))


def main():
    write = "--write" in sys.argv
    regions = [a for a in sys.argv[1:] if not a.startswith("--")] or list(REGIONS)
    tiers = json.loads((SPEC / "sizes.json").read_text(encoding="utf-8"))["tiers"]
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        prices = dict(zip(regions, pool.map(lambda r: prices_of(r, tiers), regions)))
    result = {}
    for r in regions:
        result[r] = {
            size: {target: sum(items.values()) for target, items in month(prices[r], t).items()}
            for size, t in tiers.items()
        }
    print("size target".ljust(14) + "".join(r.rjust(16) for r in regions))
    for size, t in tiers.items():
        for target in month(prices[regions[0]], t):
            print(f"{size} {target}".ljust(14) + "".join(f"{result[r][size][target]:,.0f}".rjust(16) for r in regions))
    if "--items" in sys.argv:
        for size, t in tiers.items():
            for target, items in month(prices[regions[0]], t).items():
                print(f"\n{size} {target} in {regions[0]}")
                for k, v in sorted(items.items(), key=lambda kv: -kv[1]):
                    print(f"  {k:24}{v:10,.2f}")
    if write:
        out = {
            "$comment": "Base cost a month in USD, written by deploy/aws/scripts/estimate.py from AWS's public price list: on demand, Graviton, 730 hours, before tax, data, S3, logs, sandboxes and models. Run it again with --write to refresh; the guides' tables are held to this file.",
            "read": datetime.date.today().isoformat(),
            "regions": {r: REGIONS.get(r, r) for r in regions},
            "monthly_usd": {
                size: {
                    target: {r: rounded(result[r][size][target]) for r in regions}
                    for target in month(prices[regions[0]], t)
                }
                for size, t in tiers.items()
            },
        }
        (SPEC / "estimates.json").write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8", newline="\n")
        print("\nwrote deploy/aws/spec/estimates.json")


if __name__ == "__main__":
    main()
