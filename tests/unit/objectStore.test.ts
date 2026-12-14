// The bundled object store: SeaweedFS behind a TCP forwarder (docker/object-store).
//
// It replaced SILO, a fork of MinIO (AGPL-3.0), so that everything the install
// runs is permissively licensed. What was measured against it is in
// docs/LAKEHOUSE.md and the live suites (objectStoreLakeLive,
// objectStoreParquet, objectStoreDuckLakeLive, lakeCredentialChainLive); this
// file holds what must not drift: only the S3 API is reachable, the store runs
// with nothing it does not need, an existing install keeps its name and its
// old data, and the old store appears only where the copy needs it.
import { readFileSync } from "node:fs";

import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const rd = (p: string) => readFileSync(p, "utf8");
type Service = {
  build?: { context?: string };
  image?: string;
  entrypoint?: string[];
  environment?: Record<string, string>;
  volumes?: string[];
  ports?: string[];
  cap_drop?: string[];
  security_opt?: string[];
  depends_on?: Record<string, { condition: string }>;
};
const compose = yaml.load(rd("docker-compose.yml")) as {
  services: Record<string, Service>;
  volumes: Record<string, unknown>;
};
const store = compose.services.minio!;
const init = compose.services["minio-init"]!;
const dockerfile = rd("docker/object-store/Dockerfile");
const start = rd("docker/object-store/start.sh");
const nginx = rd("docker/object-store/nginx.conf");
const k8s = rd("deploy/k8s/app/services.yaml");

describe("only the S3 API is reachable", () => {
  it("binds every SeaweedFS listener to loopback, and turns off what is not S3", () => {
    // Its parts answer without authentication, and the S3 gateway's gRPC port
    // takes PutIdentity: anyone who reached it could add an S3 user.
    for (const flag of [
      "-ip=127.0.0.1",
      "-ip.bind=127.0.0.1",
      "-s3.ip.bind=127.0.0.1",
      "-s3.port=8333",
      "-s3.port.iceberg=0",
      "-s3.port.lance=0",
      "-webdav=false",
      "-mq.broker=false",
    ]) {
      expect(start.split(/\s+/), flag).toContain(flag);
    }
    expect(start).not.toMatch(/0\.0\.0\.0/);
  });

  it("forwards port 9000 to the S3 API alone, at the TCP level", () => {
    expect(nginx).toContain("load_module /usr/lib/nginx/modules/ngx_stream_module.so;");
    expect(nginx).toMatch(
      /stream \{\s+server \{\s+listen 9000;\s+listen \[::\]:9000;\s+proxy_pass 127\.0\.0\.1:8333;/,
    );
    // A TCP forwarder, not an HTTP proxy: no http block to rewrite a request,
    // so the Host header S3 signatures cover arrives unchanged.
    expect(nginx).not.toMatch(/^\s*http\s*\{/m);
    expect([...nginx.matchAll(/^\s*listen /gm)]).toHaveLength(2);
  });

  it("publishes the S3 port on loopback only, as before", () => {
    expect(store.ports).toEqual(["127.0.0.1:9000:9000"]);
  });
});

describe("it runs with nothing it does not need", () => {
  it("is built here on a pinned SeaweedFS, as its own unprivileged user", () => {
    expect(store.build?.context).toBe("./docker/object-store");
    expect(store.image).toBe(
      "${AGENTSWARMS_REGISTRY:-ghcr.io/agentswarms-fyi}/object-store:${AGENTSWARMS_VERSION:-local}",
    );
    expect(dockerfile).toMatch(/^FROM chrislusf\/seaweedfs:4\.56@sha256:[0-9a-f]{64}$/m);
    expect(dockerfile).toContain("apk add --no-cache nginx nginx-mod-stream curl");
    // The image's seaweed user, by number so runAsNonRoot can check it.
    expect(dockerfile).toMatch(/^USER 1000:1000$/m);
    expect(store.cap_drop).toEqual(["ALL"]);
    expect(store.security_opt).toEqual(["no-new-privileges:true"]);
  });

  it("grows a bucket one 1 GB volume at a time, so a few buckets cannot fill every slot", () => {
    // Measured: with 30 GB volumes made seven at a time, a few buckets used
    // every slot on a 766 GB disk and the next upload failed.
    expect(start).toContain("-master.volumeSizeLimitMB=1024");
    expect(dockerfile).toContain("COPY master.toml /etc/seaweedfs/master.toml");
    expect(rd("docker/object-store/master.toml")).toMatch(
      /\[master\.volume_growth\]\s+copy_1 = 1\n/,
    );
  });

  it("derives the STS signing key from the lake secret and never prints it", () => {
    expect(start).toContain(
      `signing="$(printf 'agentswarms-sts:%s' "$AWS_SECRET_ACCESS_KEY" | sha256sum`,
    );
    expect(start).toContain("umask 077");
    expect(start).not.toMatch(/echo[^\n]*(SECRET|signing)/);
  });
});

describe("an existing install keeps its name and its old data", () => {
  it("keeps the service name and port, so minio:9000 in an .env still reaches it", () => {
    expect(store.environment).toEqual({
      AWS_ACCESS_KEY_ID: "${LAKEHOUSE_S3_KEY_ID:-agentswarms}",
      AWS_SECRET_ACCESS_KEY: "${LAKEHOUSE_S3_SECRET:-agentswarms-lake-dev}",
    });
    expect(rd(".env.example")).toContain('LAKEHOUSE_S3_ENDPOINT="minio:9000"');
  });

  it("writes to a new volume and keeps the old one declared, never mounted", () => {
    expect(store.volumes).toEqual(["object-data:/data"]);
    expect(compose.volumes).toHaveProperty("object-data");
    expect(compose.volumes).toHaveProperty("lake-data");
    const mounting = Object.entries(compose.services)
      .filter(([, s]) => (s.volumes ?? []).some((v) => v.startsWith("lake-data:")))
      .map(([n]) => n);
    expect(mounting).toEqual([]);
  });

  it("creates the bucket once, with the store's own image, after it is healthy", () => {
    expect(init.image).toBe(store.image);
    expect(init.entrypoint).toEqual(["/bin/sh", "/etc/agentswarms/objectstore/create-bucket.sh"]);
    expect(init.depends_on).toEqual({ minio: { condition: "service_healthy" } });
    const script = rd("docker/object-store/create-bucket.sh");
    expect(script).toContain("--aws-sigv4 'aws:amz:us-east-1:s3'");
    expect(script).toMatch(/200\) echo "Created bucket/);
    expect(script).toMatch(/409\) echo "Bucket \$bucket is already there/);
  });

  it("copies the old tables with a script that checks every byte and deletes nothing", () => {
    const migrate = rd("scripts/migrate-object-store.sh");
    expect(migrate).toContain("rclone check old: new: --one-way --download");
    expect(migrate).toContain("rclone copy old: new:");
    // The old volume is only ever named in advice, never removed.
    expect(migrate).not.toMatch(/^\s*docker volume rm/m);
    expect(migrate).toContain(
      'say "reads its tables, you may remove it with: docker volume rm $OLD_VOLUME"',
    );
    // Credentials in a file only this user reads, removed on exit.
    expect(migrate).toContain('chmod 600 "$creds"');
    expect(migrate).toContain('rm -f -- "$creds"');
    expect(migrate).toMatch(/^export MSYS_NO_PATHCONV=1/m);
  });
});

describe("Kubernetes runs the same build", () => {
  it("uses the same image, on a new claim, with the store's health path", () => {
    expect(k8s).toContain("image: ghcr.io/agentswarms-fyi/object-store:local");
    expect(k8s).toMatch(/kind: StatefulSet\nmetadata:\n {2}name: minio\n/);
    expect(k8s).toContain("httpGet: { path: /healthz, port: s3 }");
    expect(k8s).toMatch(/volumeClaimTemplates:\n {4}- metadata:\n {8}name: objects\n/);
    expect(k8s).not.toContain("containerPort: 9001");
    expect(rd("scripts/setup-k8s.sh")).toContain(
      '-e "s#image: ghcr.io/agentswarms-fyi/object-store:local#image: ${OBJECT_STORE_IMAGE}#g"',
    );
  });

  it("names the old store only where the copy needs it", () => {
    for (const [name, text] of [
      ["docker-compose.yml", rd("docker-compose.yml")],
      ["deploy/k8s/app/services.yaml", k8s],
    ] as const) {
      expect(text, name).not.toMatch(/pgsty\/(silo|mc)|minio\/(minio|mc)\b/);
    }
    const job = rd("deploy/k8s/app/migrate-object-store.yaml");
    expect(job).toMatch(/image: pgsty\/silo:RELEASE\.[\dT-]+Z@sha256:[0-9a-f]{64}/);
    expect(job).toContain("claimName: data-minio-0");
    expect(job).toContain("rclone check old: new: --one-way --download");
  });
});

describe("it says so where people look", () => {
  it("credits SeaweedFS, nginx and rclone with their licences", () => {
    const ack = rd("ACKNOWLEDGEMENTS.md");
    expect(ack).toMatch(
      /\[SeaweedFS\]\(https:\/\/github\.com\/seaweedfs\/seaweedfs\)[^\n]*Apache-2\.0/,
    );
    expect(ack).toMatch(/\[nginx\][^\n]*BSD-2-Clause/);
    expect(ack).toMatch(/\[rclone\][^\n]*MIT/);
    // The old store appears only as what the one-off copy starts.
    expect(ack).toMatch(/SILO \(`pgsty\/silo`\)[^\n]*Not part of an install/);
  });

  it("names the store on Monitoring, under the id saved state already uses", async () => {
    const { SERVICE_CATALOGUE } = await import("@/lib/serviceHealth");
    const row = SERVICE_CATALOGUE.find((s) => s.id === "minio");
    expect(row?.label).toBe("Object store (SeaweedFS)");
    expect(row?.path).toBe("/healthz");
  });

  it("documents the switch, the copy and what was measured", () => {
    const lake = rd("docs/LAKEHOUSE.md");
    expect(lake).toContain("### The bundled object store is SeaweedFS");
    expect(lake).toContain("bash scripts/migrate-object-store.sh");
    expect(rd("docs/DEPLOYMENT.md")).toContain(
      "**The object store moves to SeaweedFS; copy your tables once.**",
    );
    for (const live of [
      "tests/unit/objectStoreLakeLive.test.ts",
      "tests/unit/objectStoreParquet.test.ts",
      "tests/unit/objectStoreDuckLakeLive.test.ts",
      "tests/unit/lakeCredentialChainLive.test.ts",
    ]) {
      const text = rd(live);
      expect(text, live).toContain("liveStoreAnswers");
      expect(text, live).not.toContain("pgsty/silo");
    }
  });
});
