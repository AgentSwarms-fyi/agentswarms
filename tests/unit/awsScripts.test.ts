// The scripts a person runs against their own account, with a stand-in for the
// AWS CLI and docker that writes down what it was asked.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const bash = ["bash"].find((c) => spawnSync(c, ["--version"], { encoding: "utf8" }).status === 0);
const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function tools(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "aws-scripts-"));
  made.push(dir);
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), text.replace(/\r/g, ""));
    chmodSync(path.join(dir, name), 0o755);
  }
  return dir;
}

function run(script: string, args: string[], dir: string, env: Record<string, string | undefined>) {
  const r = spawnSync(bash!, [path.resolve("deploy/aws/scripts", script), ...args], {
    encoding: "utf8",
    timeout: 120_000,
    env: {
      ...process.env,
      STATE: dir.replaceAll("\\", "/"),
      ...env,
      PATH: `${dir}${path.delimiter}${process.env.PATH ?? ""}`,
    } as NodeJS.ProcessEnv,
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

const read = (dir: string, name: string) =>
  existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), "utf8") : "";

describe.skipIf(!bash)("copy-image.sh", () => {
  const docker = `#!/usr/bin/env bash
printf '%s' "$DOCKER_CONFIG" >"$STATE/config-dir"
cat "$DOCKER_CONFIG/config.json" >"$STATE/config.json"
printf '%s\\n' "$*" >"$STATE/docker-args"
`;
  const aws = `#!/usr/bin/env bash
case "$2" in describe-images) exit 1 ;; get-login-password) echo TOKEN ;; esac
`;
  // Where there is no Git Bash, a stand-in for the one tool of it that counts:
  // it answers the same folder by another name, as cygpath answers C:/... .
  const cygpath = `#!/usr/bin/env bash
printf '/.%s\\n' "$2"
`;
  const windows = process.platform === "win32";

  for (const [how, value] of [
    ["unset", undefined],
    ["set", "1"],
  ] as const) {
    it(`gives docker a configuration it can read, with MSYS_NO_PATHCONV ${how}`, () => {
      const dir = tools({ aws, docker, ...(windows ? {} : { cygpath }) });
      const r = run("copy-image.sh", ["ghcr.io/x/y:1", "acct.ecr/y:1", "us-east-1"], dir, {
        MSYS_NO_PATHCONV: value,
      });
      expect(r.code, r.out).toBe(0);
      const at = read(dir, "config-dir");
      // Not Git Bash's own /tmp/..., which docker for Windows cannot open.
      expect(at).toMatch(windows ? /^[A-Z]:\// : /^\/\.\//);
      const config = JSON.parse(read(dir, "config.json"));
      expect(config.auths["acct.ecr"].auth).toBe(Buffer.from("AWS:TOKEN").toString("base64"));
      expect(read(dir, "docker-args").trim()).toBe(
        "buildx imagetools create --tag acct.ecr/y:1 ghcr.io/x/y:1",
      );
      // The token does not outlive the copy.
      expect(existsSync(at)).toBe(false);
    });
  }
});

// An account as the power script sees it: counts and states in files, and every
// change written to a log in the order it was asked for.
const ACCOUNT = `#!/usr/bin/env bash
get() { cat "$STATE/$1" 2>/dev/null || printf '%s' "$2"; }
put() { printf '%s' "$2" >"$STATE/$1"; }
opt() { local want=$1; shift; while [ $# -gt 0 ]; do [ "$1" = "$want" ] && { printf '%s' "$2"; return; }; shift; done; }
note() { printf '%s\\n' "$*" >>"$STATE/log"; }
case "$1 $2" in
  "rds describe-db-instances")
    s=$(get db available)
    [ "$s" = starting ] && put db available
    [ "$s" = stopping ] && put db stopped
    printf '%s\\r\\n' "$s" ;;
  "rds stop-db-instance") put db stopping; note db stop ;;
  "rds start-db-instance")
    n=$(get refusals 0)
    if [ "$n" -gt 0 ]; then
      put refusals $((n - 1)); note db refused
      echo "An error occurred (InsufficientDBInstanceCapacity) when calling the StartDBInstance operation" >&2; exit 254
    fi
    [ -f "$STATE/denied" ] && { echo "An error occurred (AccessDenied)" >&2; exit 254; }
    put db starting; note db start ;;
  "autoscaling describe-auto-scaling-groups")
    g=$(opt --auto-scaling-group-names "$@")
    case "$*" in
      *ProtectedFromScaleIn*) [ -f "$STATE/protected-$g" ] && printf 'i-1\\ti-2\\r\\n' || printf '\\r\\n' ;;
      *) printf '%s\\r\\n' "$(get "group-$g" 2)" ;;
    esac ;;
  "autoscaling update-auto-scaling-group")
    g=$(opt --auto-scaling-group-name "$@"); d=$(opt --desired-capacity "$@")
    note group "$g" "$(opt --min-size "$@")" "$(opt --max-size "$@")" "$d"
    [ -f "$STATE/protected-$g" ] && [ "$d" = 0 ] || put "group-$g" "$d" ;;
  "autoscaling set-instance-protection")
    g=$(opt --auto-scaling-group-name "$@"); rm -f "$STATE/protected-$g"; put "group-$g" 0; note unprotect "$g" ;;
  "ecs describe-services") printf '%s\\r\\n' "$(get "service-$(opt --services "$@")" 2)" ;;
  "ecs update-service")
    s=$(opt --service "$@"); d=$(opt --desired-count "$@"); put "service-$s" "$d"; note service "$s" "$d" ;;
  "ecs list-tasks") printf 'arn:aws:ecs:r:1:task/c/sandbox1\\tarn:aws:ecs:r:1:task/c/supabase1\\r\\n' ;;
  "ecs describe-tasks") case "$*" in *supabase1*) printf 'service:supabase\\r\\n' ;; *) printf 'family:notebook\\r\\n' ;; esac ;;
  "ecs stop-task") note task "$(opt --task "$@")" ;;
  "application-autoscaling register-scalable-target") note scaling "$(opt --suspended-state "$@")" ;;
  "cloudwatch disable-alarm-actions" | "cloudwatch enable-alarm-actions") shift; note alarms "$*" ;;
  *) echo "unexpected: $*" >&2; exit 2 ;;
esac
`;

const PLAN = `url=https://example.test
region=us-east-1
cluster=demo
database=demo
hosts=demo-ecs-1 2 3 2
nat=demo-nat-a
nat=demo-nat-b
service=web 2 first
service=analytics 2 first
service=supabase 2 last
scaling=service/demo/web
alarm=demo-db-memory
alarm=demo-web-cpu
`;

describe.skipIf(!bash)("power.sh", () => {
  const account = (state: Record<string, string> = {}) => {
    const dir = tools({ aws: ACCOUNT });
    writeFileSync(path.join(dir, "plan"), PLAN);
    for (const [k, v] of Object.entries(state)) writeFileSync(path.join(dir, k), v);
    return dir;
  };
  const power = (dir: string, action: string) =>
    run("power.sh", [action, path.join(dir, "plan").replaceAll("\\", "/")], dir, {
      POWER_POLL_S: "0",
      POWER_RETRY_S: "0",
    });
  const log = (dir: string) => read(dir, "log").trim().split("\n");

  it("stops in the one order that is safe: tasks, hosts, the NAT, the database", () => {
    const dir = account({ "protected-demo-ecs-1": "" });
    const r = power(dir, "stop");
    expect(r.code, r.out).toBe(0);
    expect(log(dir)).toEqual([
      "alarms disable-alarm-actions --alarm-names demo-db-memory demo-web-cpu --region us-east-1 --output text",
      "scaling DynamicScalingInSuspended=true,DynamicScalingOutSuspended=true,ScheduledScalingSuspended=true",
      "service web 0",
      "service analytics 0",
      // The sandbox, and not Supabase's own task.
      "task arn:aws:ecs:r:1:task/c/sandbox1",
      "service supabase 0",
      "group demo-ecs-1 0 0 0",
      "unprotect demo-ecs-1",
      "group demo-nat-a 0 0 0",
      "group demo-nat-b 0 0 0",
      "db stop",
    ]);
  }, 120_000);

  it("starts the other way round, with the numbers the size has", () => {
    const zero = { db: "stopped", "group-demo-ecs-1": "0", "group-demo-nat-a": "0" };
    const dir = account({ ...zero, "service-web": "0", "service-supabase": "0" });
    const r = power(dir, "start");
    expect(r.code, r.out).toBe(0);
    expect(log(dir)).toEqual([
      "db start",
      "group demo-nat-a 1 1 1",
      "group demo-nat-b 1 1 1",
      "group demo-ecs-1 2 3 2",
      "service supabase 2",
      "service web 2",
      "service analytics 2",
      "scaling DynamicScalingInSuspended=false,DynamicScalingOutSuspended=false,ScheduledScalingSuspended=false",
      "alarms enable-alarm-actions --alarm-names demo-db-memory demo-web-cpu --region us-east-1 --output text",
    ]);
  }, 120_000);

  it("asks again while AWS has no machine for the database, and only for that", () => {
    const dir = account({ db: "stopped", refusals: "3" });
    const r = power(dir, "start");
    expect(r.code, r.out).toBe(0);
    expect(log(dir).slice(0, 4)).toEqual(["db refused", "db refused", "db refused", "db start"]);
    expect(r.out).toContain("trying again");
    const denied = account({ db: "stopped", denied: "" });
    const d = power(denied, "start");
    expect(d.code).toBe(1);
    expect(d.out).toContain("AccessDenied");
    expect(read(denied, "log")).toBe("");
  }, 120_000);

  it("keeps asking for longer than a quarter of an hour, 45 seconds apart", () => {
    const text = readFileSync("deploy/aws/scripts/power.sh", "utf8");
    const every = Number(text.match(/POWER_RETRY_S:-(\d+)/)![1]);
    const tries = Number(text.match(/local out tries=(\d+)/)![1]);
    expect(every).toBe(45);
    expect((every * tries) / 60).toBeGreaterThanOrEqual(15);
  });

  it("stops the database again after AWS has started it by itself", () => {
    const nothing = { "group-demo-ecs-1": "0", "group-demo-nat-a": "0", "group-demo-nat-b": "0" };
    const dir = account({ ...nothing, "service-web": "0", "service-supabase": "0" });
    expect(power(dir, "stop").code).toBe(0);
    expect(log(dir).at(-1)).toBe("db stop");
    const again = power(dir, "stop");
    expect(again.code).toBe(0);
    expect(again.out).toMatch(/the database is stop(ping|ped) already/);
  }, 120_000);

  it("says where to run it when there is nothing to read", () => {
    const dir = tools({ aws: ACCOUNT, terraform: "#!/usr/bin/env bash\nexit 1\n" });
    const r = run("power.sh", ["stop"], dir, {});
    expect(r.code).toBe(1);
    expect(r.out).toContain("no output named 'power' here");
  });
});
