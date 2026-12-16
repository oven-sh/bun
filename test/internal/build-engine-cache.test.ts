import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { generateKeyPairSync, hash, verify } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { uploadRelease } from "../../.buildkite/scripts/engine-release.ts";
import { signedFiles } from "../../.buildkite/scripts/engine.ts";
import { resolveConfig, type Config, type PartialConfig, type Toolchain } from "../../scripts/build/config.ts";
import { sha256OfFile } from "../../scripts/build/download.ts";
import { emitEngineCache } from "../../scripts/build/engine-cache.ts";
import { lookUpEngine } from "../../scripts/build/engine-lookup.ts";
import {
  assetUrl,
  cachedRecord,
  readStore,
  releaseTag,
  signRecord,
  unusableFile,
  unusableKey,
} from "../../scripts/build/engine-store.ts";
import { computeDepFlags } from "../../scripts/build/flags.ts";
import { Graph } from "../../scripts/build/graph.ts";

const toolchain = {
  cc: "/fake/clang",
  cxx: "/fake/clang++",
  clangVersion: "23.1.1",
  rustLlvmVersion: "23.1.1",
  jsRuntime: "bun",
} as Toolchain;
const linux = (partial: PartialConfig) =>
  resolveConfig({ os: "linux", arch: "x64", abi: "gnu", linuxSysroot: "/fake/sysroot", ...partial }, toolchain);
const base = linux({});

const defaults = {
  build: "build",
  jscHash: "a",
  flags: "-DA",
  compiler: "23.1.1",
  config: "#define A 1",
  sysroot: "/sysroot",
  bunFlags: "-O2",
};

function graphOf(cwd: string, options: Partial<Config>, changes: Partial<typeof defaults> = {}) {
  const { build, jscHash, flags, compiler, config, sysroot, bunFlags } = { ...defaults, ...changes };
  const buildDir = join(cwd, build);
  const cfg: Config = { ...base, cwd, buildDir, cacheDir: join(cwd, "cache"), jscHash, sysroot, ...options };
  const n = new Graph({ buildDir });
  n.rule("cc", { command: "cc $cflags $in -o $out", description: "cc" });
  n.rule("dep_gen", { command: "$cmd", description: "$desc", cwd: "$cwd", stream: { name: "$name" } });
  const inputs = [join(cwd, "vendor/jsc/VM.cpp"), n.file("cc.txt", compiler)];
  const cflags = [...computeDepFlags(cfg).cflags, flags, `-I"${buildDir}"`].join(" ");
  n.build({ rule: "cc", outputs: ["VM.o"], inputs, vars: { cflags } });
  const part = { edges: [...n.edges], files: [n.file("cmakeconfig.h", config)] };
  n.build({ rule: "cc", outputs: ["bun"], inputs: ["VM.o"], vars: { cflags: bunFlags } });
  return { n, cfg, ...emitEngineCache(n, cfg, part) };
}

describe("the key", () => {
  test.each([
    ["jscHash", true, true],
    ["flags", true, true],
    ["config", true, true],
    ["compiler", true, false],
    ["sysroot", true, false],
    ["bunFlags", false, false],
    ["build", false, false],
  ])("another %s changes CI's: %p, a developer's: %p", (name, ofCi, ofDeveloper) => {
    using dir = tempDir("engine-key", {});
    const differs = (ci: boolean) =>
      graphOf(String(dir), { ci }).key !== graphOf(String(dir), { ci }, { [name]: "other" }).key;
    expect([differs(true), differs(false)]).toEqual([ofCi, ofDeveloper]);
  });

  test("a developer's has the options that change the layout of types", () => {
    using dir = tempDir("engine-key", {});
    expect(graphOf(String(dir), { asan: true }).key).not.toBe(graphOf(String(dir), { asan: false }).key);
  });
});

test("a program that the engine runs is not in the archive, also with a linker script in src/", () => {
  using dir = tempDir("engine-link", {});
  const cwd = String(dir);
  const buildDir = join(cwd, "build");
  const n = new Graph({ buildDir });
  n.rule("cc", { command: "cc $cflags $in -o $out", description: "cc" });
  n.rule("link", { command: "ld $ldflags $in $lazy -o $out", description: "link" });
  n.rule("dep_gen", { command: "$cmd", description: "$desc", cwd: "$cwd", stream: { name: "$name" } });
  const cc = (output: string, input: string) =>
    n.build({ rule: "cc", outputs: [output], inputs: [input], vars: { cflags: "" } });
  cc("extractor.o", join(cwd, "vendor/jsc/extractor.cpp"));
  const inputs = ["extractor.o", join(cwd, "src/bti.lds")];
  n.build({ rule: "link", outputs: ["extractor"], inputs, vars: { ldflags: "", lazy: "" } });
  cc("LLInt.o", "extractor");
  const part = { edges: [...n.edges], files: [] };
  cc("bun", "LLInt.o");
  emitEngineCache(n, { ...base, cwd, buildDir, ci: false }, part);
  expect(JSON.parse(n.files.get(n.abs("engine-list.json"))!)).toMatchObject({ files: ["LLInt.o"], compiledWith: [] });
});

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeys: [publicKey.export({ format: "der", type: "spki" }).toString("base64")],
    privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
  };
}
const serve = (fetch: () => Response) => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });

describe("the store", () => {
  const { publicKeys, privateKey } = keyPair();
  const sha256 = Buffer.alloc(64, "a").toString();

  test("a signed archive takes the place of the engine's edges alone, until its public key is removed", async () => {
    using dir = tempDir("engine-hit", {});
    const miss = graphOf(String(dir), {});
    using server = serve(() => Response.json(signRecord(miss.key, sha256, privateKey)));
    const engineStore = { url: server.url.origin, publicKeys };
    expect(await lookUpEngine(engineStore, miss.cfg.cacheDir, miss.key, expect.unreachable)).toBe(true);
    const hit = graphOf(String(dir), { engineStore });
    expect([miss, hit].map(({ n }) => n.description(n.target("VM.o")))).toEqual(["cc", "engine unpack"]);
    expect(hit.n.commandLine(hit.n.target("VM.o"))).toContain(`${engineStore.url}/engine-${hit.key}/${sha256}.tar.gz`);
    expect(hit.n.target("bun")).toEqual(miss.n.target("bun"));
    expect(graphOf(String(dir), { engineStore: { ...engineStore, publicKeys: [] } }).fromArchive).toBe(false);

    await Bun.write(join(hit.cfg.buildDir, unusableFile), hit.key);
    expect(graphOf(String(dir), { engineStore }).fromArchive).toBe(false);
  });

  test("a release takes nothing from it", () => {
    const store = { url: "https://store.invalid", publicKeys };
    using dir = tempDir("engine-release", { "store.json": JSON.stringify(store) });
    const storeOf = (partial: PartialConfig) =>
      linux({ webkit: "vendored", ci: true, engineStore: join(String(dir), "store.json"), ...partial }).engineStore;
    expect([{ canary: true }, { canary: false }, { engineStore: "off" }].map(storeOf)).toEqual([
      store,
      undefined,
      undefined,
    ]);
  });

  test("it is off without a public key", () => {
    using dir = tempDir("engine-off", {
      "store.json": JSON.stringify({ url: "https://store.invalid", publicKeys: [] }),
    });
    expect(readStore(join(String(dir), "store.json"))).toBeUndefined();
  });

  test.each([
    [[503, 429, 200], true],
    [[503, 503, 503], false],
    [[404], false],
  ])("a build with three attempts asks until it has an answer: %j", async (statuses, found) => {
    using dir = tempDir("engine-retry", {});
    let requests = 0;
    using server = serve(() => Response.json(signRecord("k", sha256, privateKey), { status: statuses[requests++] }));
    const store = { url: server.url.origin, publicKeys };
    const retry = { attempts: 3, backoffMs: () => 0 };
    expect([await lookUpEngine(store, String(dir), "k", () => {}, retry), requests]).toEqual([found, statuses.length]);
  });

  const invalid = [" has no valid signature"];
  test.each([
    ["no record", () => new Response(null, { status: 404 }), []],
    ["an error", () => new Response(null, { status: 503 }), [": HTTP 503"]],
    ["no JSON", () => new Response("<html>"), invalid],
    ["no signature", () => Response.json({ sha256 }), invalid],
    ["another signer", () => Response.json(signRecord("k", sha256, keyPair().privateKey)), invalid],
    ["another key's record", () => Response.json(signRecord("other", sha256, privateKey)), invalid],
    [
      "another archive",
      () => Response.json({ ...signRecord("k", sha256, privateKey), sha256: sha256.replace("a", "b") }),
      invalid,
    ],
  ])("%s is a miss, and the next build does not ask again", async (_, respond, expected) => {
    using dir = tempDir("engine-miss", {});
    let requests = 0;
    using server = serve(() => (requests++, respond()));
    const store = { url: server.url.origin, publicKeys };
    const warnings: string[] = [];
    const lookUp = () => lookUpEngine(store, String(dir), "k", text => warnings.push(text));
    expect([await lookUp(), await lookUp(), requests, cachedRecord(store, String(dir), "k")]).toEqual([
      false,
      false,
      1,
      undefined,
    ]);
    expect(warnings).toEqual(expected.map(text => `${store.url}/engine-k/k.json${text}`));
  });
});

describe.concurrent("publishing", () => {
  const appKeys = generateKeyPairSync("rsa", { modulusLength: 1024 });
  const appKey = Buffer.from(appKeys.privateKey.export({ format: "pem", type: "pkcs1" }));
  const archiveName = `${hash("sha256", "archive")}.tar.gz`;

  /** `fault` spoils the first upload. */
  function fakeGithub(fault?: "502" | "truncated") {
    const dir = tempDir("engine-publish", { "k.tar.gz": "archive" });
    const assets = new Map<string, string>();
    const writes: string[] = [];
    let tag: string | undefined;
    const status = (status: number) => new Response(null, { status });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const { origin, pathname, searchParams } = new URL(request.url);
        const name = searchParams.get("name") ?? pathname.split("/").at(-1)!;
        const route = `${request.method} ${pathname}`;
        const body = await request.text();
        if (route === `GET /download/${tag}/${name}` && assets.get(name)) return Response.redirect(`/blob/${name}`);
        if (route === `GET /blob/${name}`) return new Response(assets.get(name));
        if (pathname.startsWith("/download/")) return status(404);

        const bearer = request.headers.get("authorization")!.slice("Bearer ".length);
        if (bearer !== "token") {
          const [header, claims, signature] = bearer.split(".");
          const signed = Buffer.from(`${header}.${claims}`);
          if (!verify("sha256", signed, appKeys.publicKey, Buffer.from(signature, "base64url"))) return status(401);
          if (JSON.parse(Buffer.from(claims, "base64url").toString()).iss !== "client") return status(401);
          if (route === "GET /repos/o/r/installation") return Response.json({ id: 7 });
          const isScoped = body === `{"repositories":["r"],"permissions":{"contents":"write"}}`;
          if (route === "POST /app/installations/7/access_tokens" && isScoped) return Response.json({ token: "token" });
          return status(403);
        }

        const release = Response.json({ assets_url: `${origin}/assets`, upload_url: `${origin}/upload{?name,label}` });
        const asset = (name: string) => ({
          name,
          url: `${origin}/assets/${name}`,
          digest: assets.get(name) ? `sha256:${hash("sha256", assets.get(name)!)}` : null,
        });
        if (request.method !== "GET") writes.push(`${request.method} ${name}`);
        switch (route) {
          case `GET /repos/o/r/releases/tags/${tag}`:
            return release;
          case "POST /repos/o/r/releases":
            if (tag !== undefined) return status(422);
            tag = JSON.parse(body).tag_name;
            return release;
          case "GET /assets":
            return Response.json([...assets.keys()].map(asset));
          case `DELETE /assets/${name}`:
            return status(assets.delete(name) ? 204 : 404);
          case "POST /upload": {
            if (assets.has(name) || !request.headers.has("content-length")) return status(422);
            const spoiled = fault;
            fault = undefined;
            assets.set(name, spoiled === "502" ? "" : spoiled === "truncated" ? body.slice(1) : body);
            return spoiled === "502" ? status(502) : Response.json(asset(name));
          }
          default:
            return status(404);
        }
      },
    });
    const storeOf = ({ publicKeys }: { publicKeys: string[] }) => ({
      url: `${server.url.origin}/download`,
      publicKeys,
    });
    return {
      assets,
      /** Resolves to the requests that changed something. */
      async publish(signer: ReturnType<typeof keyPair>) {
        writes.length = 0;
        const files = signedFiles(
          { key: "k", path: join(String(dir), "k.tar.gz") },
          storeOf(signer),
          signer.privateKey,
        );
        await uploadRelease(
          { api: server.url.origin, clientId: "client", privateKey: appKey },
          { repository: "o/r", tag: releaseTag("k"), name: "name", body: "body", files },
        );
        return [...writes];
      },
      async download(signer: ReturnType<typeof keyPair>) {
        const store = storeOf(signer);
        expect(await lookUpEngine(store, String(dir), "k", expect.unreachable)).toBe(true);
        const { sha256 } = cachedRecord(store, String(dir), "k")!;
        return await (await fetch(assetUrl(store, "k", `${sha256}.tar.gz`))).text();
      },
      [Symbol.dispose]() {
        server.stop(true);
        dir[Symbol.dispose]();
      },
    };
  }

  test("a build finds what was published, and a new signing key replaces only the record", async () => {
    using github = fakeGithub();
    const [first, second] = [keyPair(), keyPair()];
    expect(await github.publish(first)).toEqual(["POST releases", `POST ${archiveName}`, "POST k.json"]);
    expect(await github.download(first)).toBe("archive");
    expect(await github.publish(first)).toEqual([]);
    expect(await github.publish(second)).toEqual(["DELETE k.json", "POST k.json"]);
    expect(await github.download(second)).toBe("archive");
  });

  test.each([
    ["502", "HTTP 502"],
    ["truncated", `GitHub has ${archiveName} as`],
  ] as const)("a failed upload (%s) gets no record, and the next attempt replaces it", async (fault, message) => {
    using github = fakeGithub(fault);
    const signer = keyPair();
    await expect(github.publish(signer)).rejects.toThrow(message);
    expect([...github.assets.keys()]).toEqual([archiveName]);
    expect(await github.publish(signer)).toEqual([`DELETE ${archiveName}`, `POST ${archiveName}`, "POST k.json"]);
    expect(await github.download(signer)).toBe("archive");
  });
});

// Each of its five processes needs what the one before left, and takes two seconds in a debug build.
test("unpacking restores what changed, and refuses other bytes and other generated sources", async () => {
  using dir = tempDir("engine-archive", {
    "engine-list.json": JSON.stringify({ key: "k", files: ["VM.o"], directories: ["icu"], compiledWith: ["ids.h"] }),
    "VM.o": "object",
    "icu/a.h": "header",
    "ids.h": "ids",
  });
  const at = (path: string) => join(String(dir), path);
  const run = async (...args: string[]) => {
    const cmd = [bunExe(), join(import.meta.dirname, "../../scripts/build/engine-cli.ts"), ...args];
    await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stdout: "ignore", stderr: "pipe" });
    return await Promise.all([proc.stderr.text(), proc.exited]);
  };
  expect(await run("manifest")).toEqual(["", 0]);
  expect(await run("pack", at("k.tar.gz"))).toEqual(["", 0]);
  let served = "ids.h";
  using server = serve(() => new Response(readFileSync(at(served))));
  const unpack = () => run("unpack", at("cache/k.tar.gz"), server.url.href, sha256OfFile(at("k.tar.gz")));

  rmSync(at("VM.o"));
  expect([...(await unpack()), existsSync(at("VM.o"))]).toEqual([expect.stringContaining("sha256"), 1, false]);

  expect(unusableKey(String(dir))).toBe("k");

  served = "k.tar.gz";
  const { mtimeMs } = statSync(at("icu/a.h"));
  expect(await unpack()).toEqual(["", 0]);
  expect([readFileSync(at("VM.o"), "utf8"), statSync(at("icu/a.h")).mtimeMs]).toEqual(["object", mtimeMs]);

  writeFileSync(at("ids.h"), "other");
  expect(await unpack()).toEqual([expect.stringContaining("was compiled with another ids.h"), 1]);
}, 60_000);
