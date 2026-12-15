// R406 (VA-2026-10-25-25): the five images this repository builds start from
// a base pinned by digest, Dependabot proposes the next digest, and the Node
// images drop npm once the build no longer needs it. Measured before: every
// first-party image was built on a node:22-slim or python:3.12-slim pulled two
// months earlier, because a bare tag is only resolved when nothing is cached.
// R407 (VA-39) added a sixth: the Docker socket proxy, built from its upstream
// release with Alpine's security updates applied. R469 added a seventh, the
// db-migrate image, which a release publishes and Compose does not build: the
// list is now the release's (deploy/release/images.json).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import yaml from "js-yaml";

const compose = yaml.load(readFileSync("docker-compose.yml", "utf8")) as {
  services: Record<string, { build?: string | { context: string }; image?: string }>;
};
const release = JSON.parse(readFileSync("deploy/release/images.json", "utf8")) as {
  images: { name: string; dockerfile: string }[];
};
const composeContexts = Object.values(compose.services)
  .map((s) => (typeof s.build === "string" ? s.build : s.build?.context))
  .filter((c): c is string => !!c)
  .map((c) => c.replace(/^\.\//, "").replace(/\/$/, "") || ".");
/** Each image's Dockerfile, by its directory ("." for the root one). */
const contexts = release.images.map((i) => i.dockerfile.replace(/\/?Dockerfile$/, "") || ".");
const dockerfile = (ctx: string) => readFileSync(`${ctx}/Dockerfile`, "utf8");
const froms = (text: string) =>
  text
    .split("\n")
    .filter((l) => /^FROM\s/i.test(l))
    .map((l) => l.split(/\s+/)[1]);

describe("first-party image bases", () => {
  it("covers the eight images a release publishes, the six compose builds among them", () => {
    expect([...contexts].sort()).toEqual(
      [
        ".",
        "docgen-service",
        "docker/db-migrate",
        "docker/egress-proxy",
        "docker/notebook-runtime",
        "docker/object-store",
        "services/js-sandbox",
        "services/notebook-gateway",
      ].sort(),
    );
    for (const ctx of composeContexts) expect(contexts, ctx).toContain(ctx);
  });

  it("pins every FROM as tag@sha256, one digest per base across the Dockerfiles", () => {
    const byTag = new Map<string, Set<string>>();
    for (const ctx of contexts) {
      for (const ref of froms(dockerfile(ctx))) {
        expect(ref, `${ctx}/Dockerfile`).toMatch(/^[a-z0-9./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/);
        const [tag, digest] = ref.split("@");
        byTag.set(tag, (byTag.get(tag) ?? new Set()).add(digest));
      }
    }
    for (const [tag, digests] of byTag) expect(digests.size, tag).toBe(1);
  });

  it("has Dependabot propose the next digest for each of them", () => {
    const cfg = yaml.load(readFileSync(".github/dependabot.yml", "utf8")) as {
      updates: { "package-ecosystem": string; directories?: string[]; directory?: string }[];
    };
    const dirs = cfg.updates
      .filter((u) => u["package-ecosystem"] === "docker")
      .flatMap((u) => u.directories ?? [u.directory ?? ""]);
    for (const ctx of contexts) expect(dirs, ctx).toContain(ctx === "." ? "/" : `/${ctx}`);
  });

  it("removes npm from the Node images after its last use and before dropping root", () => {
    for (const ctx of [".", "services/notebook-gateway", "services/js-sandbox"]) {
      const lines = dockerfile(ctx).split("\n");
      const rm = lines.findIndex((l) =>
        /^RUN rm -rf \/usr\/local\/lib\/node_modules\/npm \/usr\/local\/bin\/npm \/usr\/local\/bin\/npx$/.test(
          l,
        ),
      );
      const user = lines.findIndex((l) => /^USER\s/.test(l));
      const lastNpm = lines.reduce(
        (at, l, i) => (/^RUN\s.*\bnpm\b/.test(l) && i !== rm ? i : at),
        -1,
      );
      expect(rm, `${ctx}: npm removed`).toBeGreaterThan(-1);
      expect(rm, `${ctx}: after the last npm step`).toBeGreaterThan(lastNpm);
      expect(rm, `${ctx}: while still root`).toBeLessThan(user);
      expect(
        lines.slice(rm + 1).some((l) => /^(RUN|CMD|ENTRYPOINT)\b.*\bnp[mx]\b/.test(l)),
        ctx,
      ).toBe(false);
    }
  });

  it("upgrades the base's pip to 26.2 or later before installing the requirements", () => {
    // python:3.12-slim ships pip 25.0.1; grype found six advisories in it, all
    // fixed by 26.2 (R406). Kernels run `pip install` on this pip at run time.
    for (const ctx of ["docgen-service", "docker/notebook-runtime"]) {
      const lines = dockerfile(ctx).split("\n");
      const up = lines.findIndex((l) => /^RUN pip install .*--upgrade "pip>=([\d.]+)"$/.test(l));
      const req = lines.findIndex((l) => /^RUN pip install .*-r requirements\.txt/.test(l));
      expect(up, `${ctx}: pip upgraded`).toBeGreaterThan(-1);
      const floor = /"pip>=([\d.]+)"/.exec(lines[up])![1].split(".").map(Number);
      expect(floor[0] * 100 + (floor[1] ?? 0), `${ctx}: floor`).toBeGreaterThanOrEqual(2602);
      expect(up, `${ctx}: before the requirements`).toBeLessThan(req);
    }
  });

  it("runs a permissively licensed Docker API proxy, pinned, with no capabilities", () => {
    // socket-proxy (MIT) replaced an HAProxy-based image (GPL-2.0): a static
    // binary on an empty base, so there is nothing to patch in between.
    const service = compose.services["notebook-docker-proxy"] as Record<string, unknown>;
    expect(service.image).toMatch(/^wollomatic\/socket-proxy:1\.14\.0@sha256:[0-9a-f]{64}$/);
    expect(service.build).toBeUndefined();
    expect(service.cap_drop).toEqual(["ALL"]);
    expect(service.read_only).toBe(true);
    expect(service.security_opt).toEqual(["no-new-privileges:true"]);
    expect(service.env_file).toBe("./deploy/docker-proxy/rules.env");
    expect(service.environment).toEqual({ SP_ALLOWFROM: "agentswarms" });
  });

  it("gives the object store and the egress proxy numeric users Kubernetes can check", () => {
    // runAsNonRoot refuses to start an image whose USER is a name ("image has
    // non-numeric user"): the chart's egress proxy carried that flag over an
    // image that said `USER squid`.
    for (const [ctx, user] of [
      ["docker/egress-proxy", "10002:10002"],
      ["docker/object-store", "1000:1000"],
    ] as const) {
      const users = readFileSync(`${ctx}/Dockerfile`, "utf8").match(/^USER .+$/gm) ?? [];
      expect(users.at(-1), ctx).toBe(`USER ${user}`);
    }
  });

  it("ships no copyleft tool the app does not run", () => {
    // lightningcss (MPL-2.0) is a build-time CSS compiler that a production
    // dependency (the framework's build plugin) brings in: removed after the
    // prune and before the import check, which then proves the server did
    // not need it.
    const app = readFileSync("Dockerfile", "utf8");
    const prune = app.indexOf("npm prune --omit=dev");
    const strip = app.indexOf("-name lightningcss -o -name 'lightningcss-*'");
    const verify = app.indexOf("check-runtime-imports.mjs --verify");
    expect(prune).toBeGreaterThan(-1);
    expect(strip).toBeGreaterThan(prune);
    expect(verify).toBeGreaterThan(strip);
    // The document renderer draws slides with Pillow and diagrams with resvg:
    // not CairoSVG (LGPL-3.0), poppler (GPL-2.0) or LibreOffice (MPL-2.0).
    const docgen = readFileSync("docgen-service/Dockerfile", "utf8")
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");
    const reqs = readFileSync("docgen-service/requirements.txt", "utf8");
    expect(docgen).not.toMatch(/poppler|libcairo|libpango|libreoffice/i);
    expect(docgen).toMatch(/\bresvg\b/);
    expect(reqs).not.toMatch(/^(cairosvg|pdf2image|pypdfium2)\b/im);
    expect(reqs).toMatch(/^pillow==/m);
  });

  it("has scan.sh scan every image compose builds, and every base", () => {
    const scanSh = readFileSync("docs/security/scripts/scan.sh", "utf8");
    const basesLine = /^ {2}BASES=.*$/m.exec(scanSh)![0];
    for (const ctx of contexts) {
      expect(basesLine, ctx).toContain(ctx === "." ? " Dockerfile " : ` ${ctx}/Dockerfile`);
    }
    const images = /^ {2}IMAGES="([^"]*)"/m.exec(scanSh)![1].split(/\s+/).filter(Boolean);
    // Compose names them from .env settings (R470); with none set, each
    // ${VAR:-default} is its default, nested ones included.
    const withDefaults = (s: string): string => {
      let prev = "";
      while (prev !== s) {
        prev = s;
        s = s.replace(/\$\{[A-Z_]+:-([^${}]*)\}/g, "$1");
      }
      return s;
    };
    for (const [name, s] of Object.entries(compose.services)) {
      if (s.build && s.image) expect(images, name).toContain(withDefaults(s.image));
    }
  });
});
