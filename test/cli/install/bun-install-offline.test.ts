import { spawn } from "bun";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { readFile, rm, writeFile } from "fs/promises";
import { bunExe, compileFixture, bunEnv as env, isLinux, isMusl, readdirSorted, tempDir } from "harness";
import { join } from "path";
import { pathToFileURL } from "url";
import {
  dummyAfterAll,
  dummyAfterEach,
  dummyBeforeAll,
  dummyBeforeEach,
  dummyRegistry,
  package_dir,
  root_url,
  setHandler,
} from "./dummy.registry";

beforeAll(dummyBeforeAll);
afterAll(dummyAfterAll);

let cache_dir: string;
// temp dirs created by a test; removed after it
let dirs: { [Symbol.dispose](): void }[] = [];
function mkdtemp(): string {
  const d = tempDir("offline", {});
  dirs.push(d);
  return String(d);
}

beforeEach(async () => {
  await dummyBeforeEach({ linker: "hoisted" });
  cache_dir = mkdtemp();
  // dummyBeforeEach disables the cache; these tests are about the cache
  await writeFile(
    join(package_dir, "bunfig.toml"),
    Bun.TOML.stringify({
      install: { cache: { dir: cache_dir }, registry: root_url + "/", saveTextLockfile: true, linker: "hoisted" },
    }),
  );
});
afterEach(async () => {
  await dummyAfterEach();
  for (const d of dirs) d[Symbol.dispose]();
  dirs = [];
});

// the CI runner exports BUN_INSTALL_CACHE_DIR, which would override the per-project
// bunfig cache dirs these tests populate and inspect
const { BUN_INSTALL_CACHE_DIR: _ciCacheDir, ...installEnv } = env;

async function install(cwd: string, args: string[], extraEnv: Record<string, string> = {}) {
  await using proc = spawn({
    cmd: [bunExe(), "install", ...args],
    cwd,
    env: { ...installEnv, ...extraEnv },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { out, err, code };
}

async function newProject(deps: Record<string, string>, cache = cache_dir, linker: "hoisted" | "isolated" = "hoisted") {
  const dir = mkdtemp();
  await writeFile(
    join(dir, "bunfig.toml"),
    Bun.TOML.stringify({
      install: { cache: { dir: cache }, registry: root_url + "/", saveTextLockfile: true, linker },
    }),
  );
  await writeFile(join(dir, "package.json"), JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }));
  return dir;
}

it("--prefer-offline resolves from cached manifests without touching the network", async () => {
  const urls: string[] = [];
  setHandler(dummyRegistry(urls, { "0.0.3": {}, "0.0.5": {} }));
  await writeFile(
    join(package_dir, "package.json"),
    JSON.stringify({ name: "foo", version: "0.0.1", dependencies: { baz: "0.0.3" } }),
  );
  // 1. online install populates the manifest + tarball cache
  let r = await install(package_dir, []);
  expect(r.err).not.toContain("error:");
  expect(r.code).toBe(0);
  const before = urls.length;
  expect(before).toBeGreaterThan(0);

  // 2. a fresh project without a lockfile: the (possibly stale) cached manifest satisfies
  //    the range and the tarball comes from the cache: zero requests
  const dir2 = await newProject({ baz: "<=0.0.3" });
  r = await install(dir2, ["--prefer-offline"]);
  expect(r.err).not.toContain("error:");
  expect(r.code).toBe(0);
  expect(urls.slice(before)).toEqual([]);
  expect(await readdirSorted(join(dir2, "node_modules", "baz"))).toContain("package.json");
});

// Enough names for the manifests to be read on another thread.
it("--prefer-offline with many dependencies requests only the manifests that the cache cannot serve", async () => {
  const urls: string[] = [];
  setHandler(dummyRegistry(urls, { "0.0.3": {}, "0.0.5": {} }));
  const names = Array.from({ length: 70 }, (_, i) => `package-${String(i).padStart(3, "0")}`);
  const dependencies = Object.fromEntries(names.map(name => [name, "<=0.0.3"]));
  const first = await newProject(dependencies);
  expect(await install(first, ["--lockfile-only"])).toMatchObject({ code: 0 });

  const files = new Map<string, string>();
  for (const entry of await readdirSorted(cache_dir)) {
    if (!entry.endsWith(".npm")) continue;
    const path = join(cache_dir, entry);
    files.set((await readFile(path, "latin1")).match(/package-\d{3}/)![0], path);
  }
  expect([...files.keys()].sort()).toEqual(names);
  await rm(files.get("package-000")!);
  await writeFile(files.get("package-032")!, (await readFile(files.get("package-032")!)).subarray(0, 100));
  await writeFile(files.get("package-069")!, await readFile(files.get("package-068")!));

  urls.length = 0;
  const second = await newProject(dependencies);
  expect(await install(second, ["--lockfile-only", "--prefer-offline"])).toMatchObject({ code: 0 });
  expect(urls.sort()).toEqual(["package-000", "package-032", "package-069"].map(name => `${root_url}/${name}`));
  expect(await readFile(join(second, "bun.lock"), "utf8")).toBe(await readFile(join(first, "bun.lock"), "utf8"));
});

// bun-musl is statically linked: LD_PRELOAD cannot load the shim.
it.skipIf(!isLinux || isMusl || !(Bun.which("cc") || Bun.which("clang") || Bun.which("gcc")))(
  "an install does not exit before the manifests it fetched are in the cache",
  async () => {
    const source = join(mkdtemp(), "slow-manifest-cache.c");
    // The file gets its name in the cache long after everything else the install has to do is done.
    await writeFile(
      source,
      /* c */ `
#define _GNU_SOURCE
#include <dlfcn.h>
#include <string.h>
#include <unistd.h>

static void slow(const char *to) {
  size_t len = strlen(to);
  if (len > 4 && strcmp(to + len - 4, ".npm") == 0) usleep(300 * 1000);
}

int linkat(int from_dir, const char *from, int to_dir, const char *to, int flags) {
  slow(to);
  return ((int (*)(int, const char *, int, const char *, int))dlsym(RTLD_NEXT, "linkat"))(from_dir, from, to_dir, to, flags);
}

int renameat(int from_dir, const char *from, int to_dir, const char *to) {
  slow(to);
  return ((int (*)(int, const char *, int, const char *))dlsym(RTLD_NEXT, "renameat"))(from_dir, from, to_dir, to);
}
`,
    );
    const shim = compileFixture(source, { flags: ["-ldl"] });
    setHandler(dummyRegistry([], { "0.0.3": {} }));
    await writeFile(
      join(package_dir, "package.json"),
      JSON.stringify({ name: "foo", version: "0.0.1", dependencies: { baz: "0.0.3" } }),
    );
    let r = await install(package_dir, [], { LD_PRELOAD: [shim, env.LD_PRELOAD].filter(Boolean).join(":") });
    expect(r.err).not.toContain("error:");
    expect(r.code).toBe(0);

    r = await install(await newProject({ baz: "<=0.0.3" }), ["--offline"]);
    expect(r.err).not.toContain("error:");
    expect(r.code).toBe(0);
  },
);

describe.each(["hoisted", "isolated"] as const)("--offline (%s linker)", linker => {
  it("never issues a request and fails cleanly on a cache miss", async () => {
    const urls: string[] = [];
    setHandler(dummyRegistry(urls, { "0.0.3": {}, "0.0.5": {} }));
    await writeFile(
      join(package_dir, "package.json"),
      JSON.stringify({ name: "foo", version: "0.0.1", dependencies: { baz: "0.0.3" } }),
    );
    let r = await install(package_dir, []);
    expect(r.code).toBe(0);
    const before = urls.length;

    // everything cached → works
    const dir2 = await newProject({ baz: "0.0.3" }, cache_dir, linker);
    r = await install(dir2, ["--offline"]);
    expect(r.err).not.toContain("error:");
    expect(r.code).toBe(0);
    expect(urls.length).toBe(before);

    // manifest for `bar` was never fetched → clean error, still no request
    const dir3 = await newProject({ bar: "0.0.2" }, cache_dir, linker);
    r = await install(dir3, ["--offline"]);
    expect(r.err).toContain("--offline");
    expect(r.code).not.toBe(0);
    expect(urls.length).toBe(before);

    // manifest cached but that version's tarball evicted → clean error, no request
    for (const entry of await readdirSorted(cache_dir)) {
      if (entry.startsWith("baz@0.0.3")) await rm(join(cache_dir, entry), { recursive: true, force: true });
    }
    const dir4 = await newProject({ baz: "0.0.3" }, cache_dir, linker);
    r = await install(dir4, ["--offline"]);
    expect(r.err).toContain("--offline");
    expect(r.code).not.toBe(0);
    expect(urls.length).toBe(before);
  });
});

// Regression: with an *expired* cached manifest (here forced via --force, which turns off
// the max-age check) --prefer-offline / --offline must still resolve from it, not spin.
describe.each(["--prefer-offline", "--offline"])("%s with an expired cached manifest", flag => {
  it("resolves a range from it instead of spinning", async () => {
    const urls: string[] = [];
    setHandler(dummyRegistry(urls, { "0.0.3": {}, "0.0.5": {} }));
    // each mode gets its own warmed cache so one cannot pre-fetch for the other
    const cache = mkdtemp();
    const warm = await newProject({ baz: "0.0.3" }, cache);
    const w = await install(warm, []);
    expect(w.err).not.toContain("error:");
    expect(w.code).toBe(0);
    const before = urls.length;
    const dir = await newProject({ baz: "^0.0.3" }, cache);
    const r = await install(dir, ["--force", flag]);
    expect(r.err).not.toContain("error:");
    expect(r.code).toBe(0);
    if (flag === "--offline") {
      // never any request
      expect(urls.slice(before)).toEqual([]);
    } else {
      // resolved the range from the cached manifest: no *manifest* request (a missing
      // tarball may still be fetched in this mode)
      expect(urls.slice(before).filter(u => !u.endsWith(".tgz"))).toEqual([]);
    }
  });
});

it("--offline leaves a cached manifest that another version of bun wrote where it is", async () => {
  setHandler(dummyRegistry([], { "0.0.3": {} }));
  const warm = await install(await newProject({ baz: "0.0.3" }), []);
  expect(warm.err).not.toContain("error:");
  expect(warm.code).toBe(0);

  const names = (await readdirSorted(cache_dir)).filter(name => name.endsWith(".npm"));
  expect(names).toHaveLength(1);
  const path = join(cache_dir, names[0]);
  const own = await readFile(path);
  // The header ends with the number of the format and a line feed.
  const header = own.indexOf("\n", own.indexOf("\n") + 1);
  expect(own.subarray(0, header).toString()).toMatch(/^#!\/usr\/bin\/env bun\nbun-npm-manifest-cache-v0\.0\.\d$/);
  const other = Buffer.from(own);
  other[header - 1] = own[header - 1] === 0x39 ? 0x30 : own[header - 1] + 1;
  await writeFile(path, other);

  const r = await install(await newProject({ baz: "<=0.0.3" }), ["--offline"]);
  expect(r.err).toContain('--offline: no cached manifest for "baz"');
  expect(r.code).toBe(1);
  expect(await readdirSorted(cache_dir)).toContain(names[0]);
  expect((await readFile(path)).equals(other)).toBe(true);
});

it("--offline skips an optional dependency that is not in the cache", async () => {
  const urls: string[] = [];
  setHandler(dummyRegistry(urls, { "0.0.3": {}, "0.0.5": {} }));
  const warm = await newProject({ baz: "0.0.3" });
  const w = await install(warm, []);
  expect(w.err).not.toContain("error:");
  expect(w.code).toBe(0);
  const before = urls.length;
  // `bar` was never fetched: as an optionalDependency it is skipped, not an error
  const dir = mkdtemp();
  await writeFile(
    join(dir, "bunfig.toml"),
    Bun.TOML.stringify({
      install: { cache: { dir: cache_dir }, registry: root_url + "/", saveTextLockfile: true, linker: "hoisted" },
    }),
  );
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({
      name: "app",
      version: "1.0.0",
      dependencies: { baz: "0.0.3" },
      optionalDependencies: { bar: "0.0.2" },
    }),
  );
  const r = await install(dir, ["--offline"]);
  expect(r.err).not.toContain("error:");
  expect(r.code).toBe(0);
  expect(urls.slice(before)).toEqual([]);
  expect(await readdirSorted(join(dir, "node_modules"))).toContain("baz");
});

it("--offline refuses an uncached git dependency without running git", async () => {
  const dir = await newProject({ dep: `git+${pathToFileURL(join(cache_dir, "no-such-repo.git"))}#deadbeef` });
  const r = await install(dir, ["--offline"]);
  expect(r.err).toContain("--offline");
  expect(r.err).not.toContain('"git clone"');
  expect(r.code).not.toBe(0);

  // …but an *optional* uncached git dependency is just skipped
  const dir2 = mkdtemp();
  await writeFile(
    join(dir2, "bunfig.toml"),
    Bun.TOML.stringify({
      install: { cache: { dir: cache_dir }, registry: root_url + "/", saveTextLockfile: true, linker: "hoisted" },
    }),
  );
  await writeFile(
    join(dir2, "package.json"),
    JSON.stringify({
      name: "app",
      version: "1.0.0",
      optionalDependencies: { dep: `git+${pathToFileURL(join(cache_dir, "no-such-repo.git"))}#deadbeef` },
    }),
  );
  const r2 = await install(dir2, ["--offline"]);
  expect(r2.err).not.toContain("error:");
  expect(r2.code).toBe(0);
});

it("--offline reports an uncached tarball-URL / github dependency once, and skips optional ones", async () => {
  const req = await newProject({ dep: `${root_url}/never-fetched-1.0.0.tgz` });
  const r = await install(req, ["--offline"]);
  expect(r.err).toContain("--offline");
  expect(r.err).not.toContain("TarballFailedToDownload");
  expect(r.code).not.toBe(0);

  const opt = mkdtemp();
  await writeFile(
    join(opt, "bunfig.toml"),
    Bun.TOML.stringify({
      install: { cache: { dir: cache_dir }, registry: root_url + "/", saveTextLockfile: true, linker: "hoisted" },
    }),
  );
  await writeFile(
    join(opt, "package.json"),
    JSON.stringify({
      name: "app",
      version: "1.0.0",
      optionalDependencies: { dep: `${root_url}/never-fetched-1.0.0.tgz`, gh: "github:nobody-xyz/nothing#deadbeef" },
    }),
  );
  const r2 = await install(opt, ["--offline"]);
  expect(r2.err).not.toContain("error:");
  expect(r2.code).toBe(0);
});

it('install.prefer = "offline" and install.offline = true in bunfig.toml behave like the flags', async () => {
  const urls: string[] = [];
  setHandler(dummyRegistry(urls, { "0.0.3": {} }));
  await writeFile(
    join(package_dir, "package.json"),
    JSON.stringify({ name: "foo", version: "0.0.1", dependencies: { baz: "0.0.3" } }),
  );
  {
    const w = await install(package_dir, []);
    expect(w.err).not.toContain("error:");
    expect(w.code).toBe(0);
  }
  const before = urls.length;
  const dir2 = mkdtemp();
  await writeFile(
    join(dir2, "bunfig.toml"),
    Bun.TOML.stringify({
      install: { cache: { dir: cache_dir }, registry: root_url + "/", prefer: "offline", linker: "hoisted" },
    }),
  );
  await writeFile(join(dir2, "package.json"), JSON.stringify({ name: "app", dependencies: { baz: "^0.0.3" } }));
  let r = await install(dir2, []);
  expect(r.err).not.toContain("error:");
  expect(r.code).toBe(0);
  expect(urls.length).toBe(before);

  const dir3 = mkdtemp();
  await writeFile(
    join(dir3, "bunfig.toml"),
    Bun.TOML.stringify({
      install: { cache: { dir: cache_dir }, registry: root_url + "/", offline: true, linker: "hoisted" },
    }),
  );
  await writeFile(join(dir3, "package.json"), JSON.stringify({ name: "app", dependencies: { bar: "0.0.2" } }));
  r = await install(dir3, []);
  expect(r.err).toContain("--offline");
  expect(r.code).not.toBe(0);
  expect(urls.length).toBe(before);
});

const gitEnv = {
  ...installEnv,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

it.skipIf(!Bun.which("git"))(
  "--offline installs a git dependency from the cached clone without touching the repository",
  async () => {
    // a local bare repository with one package
    const work = mkdtemp();
    const bare = join(mkdtemp(), "repo.git");
    await writeFile(join(work, "package.json"), JSON.stringify({ name: "gitpkg", version: "1.0.0" }));
    await writeFile(join(work, "index.js"), "module.exports = 1;");
    for (const cmd of [
      ["init", "-q"],
      ["add", "-A"],
      ["commit", "-q", "-m", "init", "--no-gpg-sign"],
      ["clone", "-q", "--bare", ".", bare],
    ]) {
      await using p = spawn({ cmd: ["git", ...cmd], cwd: work, env: gitEnv, stdout: "ignore", stderr: "pipe" });
      const [gitErr, gitCode] = await Promise.all([p.stderr.text(), p.exited]);
      expect(gitErr).not.toContain("fatal:");
      expect(gitCode).toBe(0);
    }
    const url = `git+${pathToFileURL(bare)}`;
    // online install populates the git cache
    const warm = await newProject({ gitpkg: url });
    const w = await install(warm, []);
    expect(w.err).not.toContain("error:");
    expect(w.code).toBe(0);
    // the repository disappears; --offline must use the cached clone (no fetch) and succeed
    await rm(bare, { recursive: true, force: true });
    const dir = await newProject({ gitpkg: url });
    const r = await install(dir, ["--offline"]);
    expect(r.err).not.toContain("error:");
    expect(r.code).toBe(0);
    expect(await readdirSorted(join(dir, "node_modules", "gitpkg"))).toContain("index.js");

    // and from an existing lockfile with the git cache gone: a required one errors, an
    // optional one is skipped — either way the install finishes (no queued-forever task)
    for (const entry of await readdirSorted(cache_dir)) {
      if (entry.endsWith(".git") || entry.startsWith("@G@"))
        await rm(join(cache_dir, entry), { recursive: true, force: true });
    }
    await rm(join(dir, "node_modules"), { recursive: true, force: true });
    const again = await install(dir, ["--offline"]);
    expect(again.err).toContain("--offline");
    expect(again.code).not.toBe(0);
    const opt = mkdtemp();
    await writeFile(join(opt, "bunfig.toml"), await Bun.file(join(dir, "bunfig.toml")).text());
    await writeFile(
      join(opt, "package.json"),
      JSON.stringify({ name: "app", version: "1.0.0", optionalDependencies: { gitpkg: url } }),
    );
    await writeFile(join(opt, "bun.lock"), await Bun.file(join(dir, "bun.lock")).text());
    const optr = await install(opt, ["--offline"]);
    expect(optr.err).not.toContain("error:");
    expect(optr.code).toBe(0);
  },
);
