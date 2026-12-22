#!/usr/bin/env bash
# Stop an install's compute and start it again, keeping everything it holds: the
# database, the buckets, the key, the secrets, the address people use.
#
#   cd deploy/aws/terraform/ecs        (or vm)
#   bash ../../scripts/power.sh stop
#   bash ../../scripts/power.sh start
#   bash ../../scripts/power.sh status
#
# It reads what to stop from `terraform output -raw power`, so run it where you
# run terraform, with the same AWS sign-in. Nothing in Terraform's configuration
# changes, and no apply is needed on either side; do not apply while it is
# stopped. Stopping ends running notebooks, sandboxes and pipeline runs.
#
# Why a script and not a variable: an apply sets the counts to zero and takes
# the hosts and the NAT away in no order that is safe. Tasks still stopping when
# the NAT goes cannot tell ECS so, and the services hang. Here each step waits
# for the one before: tasks, then hosts, then the NAT, then the database, and
# the other way round to start.
#
# Both can be run again: each does what is left to do. AWS starts a stopped
# database by itself after seven days, so `stop` again then stops it again.
#
# A second argument is a file holding that output, for a machine that has the
# AWS CLI and not terraform.
set -euo pipefail

usage() {
  echo "Usage: power.sh stop|start|status [file with the output 'power']" >&2
  exit 2
}
ACTION="${1:-}"
case "$ACTION" in stop | start | status) ;; *) usage ;; esac
command -v aws >/dev/null 2>&1 || { echo "power: the AWS CLI is not installed here." >&2; exit 1; }

if [ -n "${2:-}" ]; then
  PLAN="$(cat "$2")"
elif ! PLAN="$(terraform output -raw power 2>/dev/null)"; then
  echo "power: no output named 'power' here. Run this in deploy/aws/terraform/ecs or vm, where the install was applied (once with this release)." >&2
  exit 1
fi
PLAN="$(printf '%s\n' "$PLAN" | tr -d '\r')"

# plan KEY: the values of that key, a line each.
plan() { printf '%s\n' "$PLAN" | sed -n "s/^$1=//p"; }
REGION="$(plan region)"
CLUSTER="$(plan cluster)"
DATABASE="$(plan database)"
[ -n "$REGION" ] && [ -n "$DATABASE" ] || { echo "power: that is not the output 'power'." >&2; exit 1; }

# Seconds between two looks, and between two tries of a database start.
POLL="${POWER_POLL_S:-15}"
RETRY="${POWER_RETRY_S:-45}"

say() { printf '%s  %s\n' "$(date +%H:%M:%S)" "$*"; }
# On Windows the CLI's text answers end their lines as Windows does. Its input
# is empty, so that it never takes a line from the loops below.
ask() { aws "$@" --region "$REGION" --output text </dev/null | tr -d '\r'; }
act() { aws "$@" --region "$REGION" --output text </dev/null >/dev/null; }

# until_true MINUTES WHAT COMMAND...: look every POLL seconds.
until_true() {
  local tries=$(($1 * 60 / (POLL > 0 ? POLL : 1))) what="$2"
  shift 2
  while ! "$@"; do
    tries=$((tries - 1))
    if [ "$tries" -le 0 ]; then
      echo "power: gave up waiting for $what. Run the same command again: it goes on from here." >&2
      exit 1
    fi
    sleep "$POLL"
  done
}

# ── The pieces ──────────────────────────────────────────────────────────────

db_status() { ask rds describe-db-instances --db-instance-identifier "$DATABASE" --query 'DBInstances[0].DBInstanceStatus'; }
db_is() { [ "$(db_status)" = "$1" ]; }

group_size() { ask autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$1" --query 'length(AutoScalingGroups[0].Instances)'; }
group_ready() { ask autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$1" --query "length(AutoScalingGroups[0].Instances[?LifecycleState=='InService'])"; }
group_empty() { [ "$(group_size "$1")" = 0 ]; }
group_has() { [ "$(group_ready "$1")" -ge "$2" ]; }
group_set() {
  act autoscaling update-auto-scaling-group --auto-scaling-group-name "$1" \
    --min-size "$2" --max-size "$3" --desired-capacity "$4"
}
group_stop() {
  local ids
  group_set "$1" 0 0 0
  # New ECS hosts are protected from being scaled in, which would keep them.
  ids="$(ask autoscaling describe-auto-scaling-groups --auto-scaling-group-names "$1" \
    --query "AutoScalingGroups[0].Instances[?ProtectedFromScaleIn&&LifecycleState=='InService'].InstanceId")"
  if [ -n "$ids" ] && [ "$ids" != None ]; then
    # shellcheck disable=SC2086 # one argument each
    act autoscaling set-instance-protection --auto-scaling-group-name "$1" \
      --no-protected-from-scale-in --instance-ids $ids
  fi
}

service_running() { ask ecs describe-services --cluster "$CLUSTER" --services "$1" --query 'services[0].runningCount'; }
service_at() { [ "$(service_running "$1")" = "$2" ]; }
service_has() { [ "$(service_running "$1")" -ge "$2" ]; }
service_set() { act ecs update-service --cluster "$CLUSTER" --service "$1" --desired-count "$2"; }

# While the web tier is at zero, nothing may scale it back.
scaling() {
  local id
  for id in $(plan scaling); do
    act application-autoscaling register-scalable-target --service-namespace ecs \
      --resource-id "$id" --scalable-dimension ecs:service:DesiredCount \
      --suspended-state "DynamicScalingInSuspended=$1,DynamicScalingOutSuspended=$1,ScheduledScalingSuspended=$1"
  done
}

# The alarms mail nobody about an install that is stopped on purpose.
alarms() { # disable or enable
  local names
  names="$(plan alarm)"
  # shellcheck disable=SC2086 # one argument each
  [ -z "$names" ] || act cloudwatch "$1-alarm-actions" --alarm-names $names
}

# ── Stop ────────────────────────────────────────────────────────────────────

stop_services() { # first or last: Supabase stops after what calls it
  local name count when
  while read -r name count when; do
    [ "$when" = "$1" ] || continue
    say "stopping the service $name"
    service_set "$name" 0
  done <<<"$(plan service)"
  while read -r name count when; do
    [ "$when" = "$1" ] || continue
    until_true 15 "$name to stop" service_at "$name" 0
  done <<<"$(plan service)"
}

stop() {
  local name min max desired tasks task status
  alarms disable
  scaling true
  stop_services first
  # What is left in the cluster are sandboxes: notebooks, pipelines, training.
  tasks="$(ask ecs list-tasks --cluster "$CLUSTER" --desired-status RUNNING --query 'taskArns[]')"
  for task in $tasks; do
    case "$task" in arn:*) ;; *) continue ;; esac
    # Supabase's own are still running, and stop in their turn.
    case "$(ask ecs describe-tasks --cluster "$CLUSTER" --tasks "$task" --query 'tasks[0].group')" in service:*) continue ;; esac
    say "stopping the sandbox ${task##*/}"
    act ecs stop-task --cluster "$CLUSTER" --task "$task" --reason "the install is being stopped"
  done
  stop_services last
  while read -r name min max desired; do
    [ -n "$name" ] || continue
    say "stopping the machines of $name"
    group_stop "$name"
    until_true 20 "the machines of $name to go" group_empty "$name"
  done <<<"$(plan hosts)"
  while read -r name; do
    [ -n "$name" ] || continue
    say "stopping the NAT instance of $name"
    group_stop "$name"
  done <<<"$(plan nat)"
  status="$(db_status)"
  case "$status" in
    stopped | stopping) say "the database is $status already" ;;
    *)
      [ "$status" = available ] || say "the database is $status; waiting until it can be stopped"
      until_true 60 "the database to be available" db_is available
      say "stopping the database"
      act rds stop-db-instance --db-instance-identifier "$DATABASE"
      ;;
  esac
  say "Stopped. The database takes some minutes to finish, and AWS starts it again after seven days: run this again then."
}

# ── Start ───────────────────────────────────────────────────────────────────

# RDS gives the machine back when it stops a database, so a start can find none
# of that class in the zone. It comes back within minutes, now and then longer.
db_start() {
  local out tries=40
  while ! out="$(aws rds start-db-instance --db-instance-identifier "$DATABASE" --region "$REGION" --output text 2>&1 </dev/null)"; do
    case "$out" in
      *InsufficientDBInstanceCapacity*) ;;
      *)
        printf '%s\n' "$out" >&2
        exit 1
        ;;
    esac
    tries=$((tries - 1))
    if [ "$tries" -le 0 ]; then
      echo "power: AWS had no machine of the database's class for $((40 * RETRY / 60)) minutes. Nothing is lost: run this again later, or give the database another class (db_instance_class)." >&2
      exit 1
    fi
    say "AWS has no machine of the database's class to give just now; trying again in ${RETRY}s"
    sleep "$RETRY"
  done
}

start_services() {
  local name count when
  while read -r name count when; do
    [ "$when" = "$1" ] || continue
    say "starting the service $name ($count)"
    service_set "$name" "$count"
  done <<<"$(plan service)"
  while read -r name count when; do
    [ "$when" = "$1" ] || continue
    until_true 20 "$name to start" service_has "$name" "$count"
  done <<<"$(plan service)"
}

start() {
  local name min max desired status
  status="$(db_status)"
  if [ "$status" = stopping ]; then
    say "the database is still stopping; waiting"
    until_true 60 "the database to stop" db_is stopped
    status=stopped
  fi
  if [ "$status" = stopped ]; then
    say "starting the database; this takes several minutes"
    db_start
  fi
  until_true 60 "the database to be available" db_is available
  while read -r name; do
    [ -n "$name" ] || continue
    say "starting the NAT instance of $name"
    group_set "$name" 1 1 1
  done <<<"$(plan nat)"
  while read -r name; do
    [ -n "$name" ] || continue
    until_true 20 "the NAT instance of $name" group_has "$name" 1
  done <<<"$(plan nat)"
  while read -r name min max desired; do
    [ -n "$name" ] || continue
    say "starting the machines of $name ($desired)"
    group_set "$name" "$min" "$max" "$desired"
    until_true 20 "the machines of $name" group_has "$name" "$desired"
  done <<<"$(plan hosts)"
  start_services last
  start_services first
  scaling false
  alarms enable
  say "Started: $(plan url)"
}

# ── Status ──────────────────────────────────────────────────────────────────

status() {
  local name rest
  echo "database   $DATABASE: $(db_status)"
  while read -r name rest; do
    if [ -n "$name" ]; then echo "machines   $name: $(group_ready "$name") in service"; fi
  done <<<"$(plan hosts)"
  while read -r name; do
    if [ -n "$name" ]; then echo "NAT        $name: $(group_ready "$name") in service"; fi
  done <<<"$(plan nat)"
  while read -r name rest; do
    if [ -n "$name" ]; then echo "service    $name: $(service_running "$name") running"; fi
  done <<<"$(plan service)"
}

"$ACTION"
