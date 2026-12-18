import { spawn } from "bun";
import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { copyFile, mkdir, writeFile } from "fs/promises";
import {
  bunEnv,
  bunExe,
  type DirectoryTree,
  githubTarball,
  isDebug,
  isLinux,
  isWindows,
  readdirSorted,
  tempDir,
  tmpdirSync,
  unprivilegedSpawnOptions,
} from "harness";
import {
  chmodSync,
  chownSync,
  copyFileSync,
  existsSync,
  lutimesSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "path";
import { dummyAfterAll, dummyBeforeAll, dummyBeforeEach, dummyRegistry, getPort, setHandler } from "./dummy.registry";

setDefaultTimeout(1000 * 60 * 5);

let x_dir: string;
let env = { ...bunEnv } as Record<string, string>;

// Each test that hits the network gets its own isolated tmpdir + install cache
// so the network-heavy tests can run concurrently without sharing bunx cache state.
function setup() {
  const install_cache_dir = tmpdirSync();
  const current_tmpdir = tmpdirSync();
  const x_dir = tmpdirSync();
  return {
    x_dir,
    env: {
      ...bunEnv,
      TEMP: current_tmpdir,
      BUN_TMPDIR: current_tmpdir,
      TMPDIR: current_tmpdir,
      BUN_INSTALL_CACHE_DIR: install_cache_dir,
    } as Record<string, string>,
  };
}

// Drop every PATH entry that already provides `name`, so `bunx <name>` cannot
// short-circuit to a binary that happens to be installed on this machine.
// Bun.which does the resolving, so Windows' .exe/.cmd lookup matches bunx's.
function pathWithout(name: string, PATH: string | undefined): string {
  return (PATH ?? "")
    .split(delimiter)
    .filter(dir => dir && !Bun.which(name, { PATH: dir }))
    .join(delimiter);
}

// Cases that need bunx to install something get a per-test in-process registry
// serving throwaway packages: what they assert is bunx's own behavior (name ->
// bin resolution, the bunx cache, argument passthrough), and installing real
// packages made the file's cost scale with their dependency trees instead
// (@angular/cli alone was ~21k files per run to extract and, once the CI runner
// removes TMPDIR, delete again). dummy.registry's per-test contexts only serve
// the .tgz files checked in next to it, answer every package name with the same
// version list, and have no GitHub shape; these generate the tarballs instead,
// and `requests` lets a case prove that a second run came from the bunx cache.

type FixturePackage = {
  name: string;
  version: string;
  bin?: Record<string, string>;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  os?: string[];
  cpu?: string[];
  scripts?: Record<string, string>;
  deprecated?: string;
  /** How long ago the version was published. Years, unless given. */
  daysOld?: number;
  /** Contents of the package besides its generated package.json. */
  files: Record<string, string>;
};

/** What makes a package a platform package, on every platform that runs these tests. */
const anyPlatform = { os: ["darwin", "linux", "win32"], cpu: ["arm64", "x64"] };

/** A bin script that prints `<label>` followed by the arguments it was invoked with. */
function echoBin(label: string): string {
  return `#!/usr/bin/env node\nconsole.log(${JSON.stringify(label)}, ...process.argv.slice(2));\n`;
}

function fixturePackage(
  name: string,
  version: string,
  binName: string,
  binScript: string = echoBin(`${binName} ${version}`),
): FixturePackage {
  return { name, version, bin: { [binName]: "cli.js" }, files: { "cli.js": binScript } };
}

type FixtureBody = Uint8Array<ArrayBuffer> | object | undefined;

function fixtureServer(handler: (pathname: string) => FixtureBody | Promise<FixtureBody>) {
  const requests: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      requests.push(pathname);
      const body = await handler(pathname);
      if (body === undefined) return new Response(`no fixture for ${pathname}`, { status: 404 });
      if (body instanceof Response) return body;
      return body instanceof Uint8Array ? new Response(body) : Response.json(body);
    },
  });
  return {
    /** Every request path received so far, in order. */
    requests,
    url: server.url.origin,
    [Symbol.dispose]() {
      server.stop(true);
    },
  };
}

/**
 * An npm registry serving `packages` (the last version listed for a name is its
 * `latest`); point bunx at it with `npm_config_registry: registry.url`.
 */
async function localRegistry(...packages: FixturePackage[]) {
  const manifests = new Map<
    string,
    { name: string; versions: Record<string, object>; time: Record<string, string>; "dist-tags": { latest: string } }
  >();
  const tarballs = new Map<string, Uint8Array<ArrayBuffer>>();
  const down = new Map<string, number>();
  const held = new Map<string, () => Promise<void>>();
  const registry = fixtureServer(async pathname => {
    await held.get(pathname)?.();
    return down.has(pathname)
      ? new Response(null, { status: down.get(pathname) })
      : (tarballs.get(pathname) ?? manifests.get(decodeURIComponent(pathname.slice(1))));
  });
  for (const { deprecated, daysOld = 3650, files, ...packageJson } of packages) {
    const { name, version } = packageJson;
    const tarballPath = `/${name}/-/${name.slice(name.lastIndexOf("/") + 1)}-${version}.tgz`;
    tarballs.set(
      tarballPath,
      await githubTarball("package", { "package.json": JSON.stringify(packageJson), ...files }),
    );
    const manifest = manifests.get(name) ?? { name, versions: {}, time: {}, "dist-tags": { latest: version } };
    manifest.versions[version] = { ...packageJson, deprecated, dist: { tarball: `${registry.url}${tarballPath}` } };
    manifest.time[version] = new Date(Date.now() - daysOld * 24 * 60 * 60 * 1000).toISOString();
    manifest["dist-tags"].latest = version;
    manifests.set(name, manifest);
  }
  return Object.assign(registry, {
    /** Request path -> the status it is answered with instead. */
    down,
    /** Moves the `latest` tag of `name`. */
    tagLatest(name: string, version: string) {
      manifests.get(name)!["dist-tags"].latest = version;
    },
    /** Requests for `path` get no answer before `release()`. `arrived` settles with the first of them. */
    hold(path: string) {
      const arrived = Promise.withResolvers<void>();
      const released = Promise.withResolvers<void>();
      held.set(path, () => {
        arrived.resolve();
        return released.promise;
      });
      return { arrived: arrived.promise, release: () => released.resolve() };
    },
  });
}

/**
 * A world of its own for one test. `cwd`, `tmp` ($TMPDIR) and `home` ($HOME) are
 * siblings, as /tmp and a home directory are: nothing in `tmp` is above what bunx
 * keeps below `home`. No variable names the install cache, so it is
 * `home/.bun/install/cache`, as for a real user.
 */
function sandbox(registry?: { url: string; requests: string[] }, files: DirectoryTree = {}) {
  const dir = tempDir("bunx", { cwd: {}, tmp: {}, home: {}, ...files });
  const [cwd, tmp, home] = ["cwd", "tmp", "home"].map(name => join(String(dir), name));
  const cache = join(home, ".bun", "install", "cache");
  const env: Record<string, string | undefined> = {
    ...bunEnv,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    BUN_TMPDIR: tmp,
    HOME: home,
    USERPROFILE: home,
    BUN_INSTALL_CACHE_DIR: undefined,
    BUN_INSTALL: undefined,
    XDG_CACHE_HOME: undefined,
    XDG_CONFIG_HOME: undefined,
    BUN_OPTIONS: undefined,
    npm_config_registry: registry?.url,
  };
  return {
    dir: String(dir),
    cwd,
    tmp,
    home,
    cache,
    env,
    /** `.bunx-<uid>` in the install cache: what holds every tree on POSIX. */
    root: join(cache, `.bunx-${process.getuid?.()}`),
    /** The directory bunx installs `spec` (`<package>@<version>`) into. */
    tree(spec: string) {
      if (!isWindows) return join(this.root, spec);
      // Found by its name, so that the test does not depend on how the uid is derived.
      const found = readdirSync(tmp).filter(name => name.startsWith("bunx-") && name.endsWith(`-${spec}`));
      expect(found).toHaveLength(1);
      return join(tmp, found[0]);
    },
    /** `bun x ...args` (or `...bunx ...args`). `requests` is what the registry was asked for meanwhile. */
    async run(
      args: string[],
      {
        bunx = [bunExe(), "x"],
        ...options
      }: {
        bunx?: string[];
        cwd?: string;
        env?: Record<string, string | undefined>;
        uid?: number;
        gid?: number;
      } = {},
    ) {
      const first = registry?.requests.length ?? 0;
      await using proc = spawn({
        cmd: [...bunx, ...args],
        cwd,
        env,
        ...options,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode, requests: registry?.requests.slice(first) ?? [] };
    },
    [Symbol.dispose]() {
      dir[Symbol.dispose]();
    },
  };
}

/** `tool`, whose bin needs its dependency `dep`. 1.1.0 is `latest`. */
function toolWithDep(): FixturePackage[] {
  const tool = (version: string): FixturePackage => ({
    name: "tool",
    version,
    bin: { tool: "cli.js" },
    dependencies: { dep: "1.0.0" },
    files: { "cli.js": `#!/usr/bin/env node\nconsole.log("tool ${version} with " + require("dep"));\n` },
  });
  return [
    { name: "dep", version: "1.0.0", files: { "index.js": `module.exports = "dep 1.0.0";\n` } },
    tool("1.0.0"),
    tool("1.1.0"),
  ];
}

/** Puts a bin called `name` that runs `script` with node into `dir`/node_modules/.bin. */
function addLocalBin(dir: string, name: string, script: string) {
  const bin = join(dir, "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  if (isWindows) {
    writeFileSync(join(bin, `${name}.js`), script);
    writeFileSync(join(bin, `${name}.cmd`), `@echo off\r\nnode "%~dp0${name}.js" %*\r\n`);
  } else {
    writeFileSync(join(bin, name), `#!/usr/bin/env node\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  }
}

/** What an install leaves of `name` in `dir`/node_modules: its package.json and, in .bin, its `bin`, which says whose it is. */
function addLocalPackage(dir: string, name: string, version: string, bin?: string) {
  const packageDir = join(dir, "node_modules", name);
  mkdirSync(packageDir, { recursive: true });
  writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name, version, bin: bin && { [bin]: "cli.js" } }));
  if (!bin) return;
  const script = `console.log(${JSON.stringify(`${bin} of ${name} ${version}`)});`;
  if (isWindows) return addLocalBin(dir, bin, script);
  writeFileSync(join(packageDir, "cli.js"), `#!/usr/bin/env node\n${script}\n`);
  chmodSync(join(packageDir, "cli.js"), 0o755);
  mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
  // If two packages have a bin with the same name, the first one keeps the entry.
  const entry = join(dir, "node_modules", ".bin", bin);
  if (!existsSync(entry)) symlinkSync(join(packageDir, "cli.js"), entry);
}

/** Makes everything below `dir`, and what it shares with the install cache through hard links, `hours` old. */
function age(dir: string, hours = 25) {
  const then = new Date(Date.now() - hours * 60 * 60 * 1000);
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    (isWindows ? utimesSync : lutimesSync)(join(entry.parentPath, entry.name), then, then);
  }
}

/**
 * An install with `--force` removes each package directory and links it again, so
 * a file added to a package tells whether that happened. Returns which are left.
 */
function plantMarkers(tree: string, ...packages: string[]) {
  const markers = packages.map(name => join(tree, "node_modules", name, "MARKER"));
  for (const marker of markers) writeFileSync(marker, "");
  return () => markers.map(marker => existsSync(marker));
}

/**
 * Stands in for api.github.com (bun install honors `GITHUB_API_URL`): every
 * `/repos/<owner>/<repo>/tarball/<ref>` request gets the one fixture repository.
 */
async function localGithub(owner: string, repo: string, files: Record<string, string>) {
  const bytes = await githubTarball(`${owner}-${repo}-0123abc`, files);
  return fixtureServer(pathname => (pathname.startsWith(`/repos/${owner}/${repo}/tarball/`) ? bytes : undefined));
}

beforeEach(() => {
  // Sequential tests (the mock-registry suites below) still read these module-level vars.
  ({ x_dir, env } = setup());
});

it.concurrent("should choose the tagged versions instead of the PATH versions when a tag is specified", async () => {
  const { x_dir, env } = setup();
  let semverVersions = [
    "7.0.0",
    "7.1.0",
    "7.1.1",
    "7.1.2",
    "7.1.3",
    "7.2.0",
    "7.2.1",
    "7.2.2",
    "7.2.3",
    "7.3.0",
    "7.3.1",
    "7.3.2",
    "7.3.3",
    "7.3.4",
    "7.3.5",
    "7.3.6",
    "7.3.7",
    "7.3.8",
    "7.4.0",
    "7.5.0",
    "7.5.1",
    "7.5.2",
    "7.5.3",
    "7.5.4",
    "7.6.0",
  ].sort();
  if (isWindows) {
    // Windows does not support race-free installs.
    semverVersions = semverVersions.slice(0, 2);
  }

  // Like the real 7.5+ versions (which share lru-cache), every version depends
  // on one shared package, so the simultaneous installs below also race to
  // extract the same dependency into the shared install cache. Not on Windows:
  // two installs extracting the same package there fail with "ENOENT: failed
  // opening cache/package/version dir" roughly half the time, and the real
  // 7.0.0 and 7.1.0 that Windows runs have no dependencies either.
  using registry = await localRegistry(
    { name: "lru-cache", version: "1.0.0", files: { "index.js": "" } },
    ...semverVersions.map(version => ({
      ...fixturePackage("semver", version, "semver"),
      ...(!isWindows && { dependencies: { "lru-cache": "1.0.0" } }),
    })),
  );

  // A `semver` that is first in PATH must lose to the explicitly requested versions.
  using decoyBinDir = tempDir(
    "bunx-decoy-bin",
    isWindows ? { "semver.cmd": "@echo semver from PATH\r\n" } : { "semver": '#!/bin/sh\necho "semver from PATH"\n' },
  );
  if (!isWindows) chmodSync(join(String(decoyBinDir), "semver"), 0o755);

  const processes = semverVersions.map(version => {
    return spawn({
      cmd: [bunExe(), "x", "semver@" + version, "--help"],
      cwd: x_dir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env: {
        ...env,
        npm_config_registry: registry.url,
        PATH: `${decoyBinDir}${delimiter}${env.PATH}`,
      },
    });
  });

  const results = await Promise.all(
    processes.map(async (subprocess, i) => {
      const [stdout, stderr, exitCode] = await Promise.all([
        subprocess.stdout.text(),
        subprocess.stderr.text(),
        subprocess.exited,
      ]);
      return { version: semverVersions[i], stdout: stdout.trim(), stderr, exitCode };
    }),
  );
  expect(results).toEqual(
    semverVersions.map(version => ({
      version,
      stdout: `semver ${version} --help`,
      stderr: expect.not.stringContaining("error:"),
      exitCode: 0,
    })),
  );
});

// Two versions of a package whose bin (`uglifyjs`, as in the real uglify-js) is
// not named after the package, so bunx has to read the installed package.json to
// find it. 3.19.3 is `latest`; `latestBin` replaces its bin script.
function uglifyJs(latestBin?: string): FixturePackage[] {
  return [
    fixturePackage("uglify-js", "3.14.1", "uglifyjs"),
    fixturePackage("uglify-js", "3.19.3", "uglifyjs", latestBin),
  ];
}

it.concurrent("should install and run default (latest) version", async () => {
  const { x_dir, env } = setup();
  using registry = await localRegistry(
    ...uglifyJs(
      `#!/usr/bin/env node\nconsole.log("uglifyjs 3.19.3", ...process.argv.slice(2), "stdin:", require("fs").readFileSync(0, "utf8"));\n`,
    ),
  );
  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "x", "uglify-js", "--compress"],
    cwd: x_dir,
    stdout: "pipe",
    stdin: new TextEncoder().encode("console.log(6 * 7);"),
    stderr: "pipe",
    env: { ...env, npm_config_registry: registry.url },
  });
  const [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);
  expect(err).not.toContain("error:");
  expect(out.trim()).toBe("uglifyjs 3.19.3 --compress stdin: console.log(6 * 7);");
  expect(registry.requests).toEqual(["/uglify-js", "/uglify-js/-/uglify-js-3.19.3.tgz"]);
  expect(exitCode).toBe(0);
});

it.concurrent("should install and run specified version", async () => {
  const { x_dir, env } = setup();
  using registry = await localRegistry(...uglifyJs());
  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "x", "uglify-js@3.14.1", "-v"],
    cwd: x_dir,
    stdout: "pipe",
    stdin: "inherit",
    stderr: "pipe",
    env: { ...env, npm_config_registry: registry.url },
  });
  const [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);
  expect(err).not.toContain("error:");
  expect(out.trim()).toBe("uglifyjs 3.14.1 -v");
  expect(registry.requests).toEqual(["/uglify-js", "/uglify-js/-/uglify-js-3.14.1.tgz"]);
  expect(exitCode).toBe(0);
});

it.concurrent("should output usage if no arguments are passed", async () => {
  const { x_dir, env } = setup();
  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "x"],
    cwd: x_dir,
    stdout: "pipe",
    stdin: "inherit",
    stderr: "pipe",
    env,
  });

  const err = await stderr.text();
  expect(err).not.toContain("error:");
  expect(err).toContain("Usage: ");
  const out = await stdout.text();
  expect(out).toHaveLength(0);
  expect(await exited).toBe(1);
});

it.concurrent("should work for @scoped packages", async () => {
  const { x_dir, env } = setup();
  // Like @babel/cli -> `babel`: the bin is named after neither the scope nor the
  // package, so bunx has to read the installed package.json to find it.
  using registry = await localRegistry(fixturePackage("@bunx-fixture/cli", "1.2.3", "scoped-cli"));
  const run = () => {
    const subprocess = spawn({
      cmd: [bunExe(), "--bun", "x", "@bunx-fixture/cli", "--help"],
      cwd: x_dir,
      stdout: "pipe",
      stdin: "inherit",
      stderr: "pipe",
      env: { ...env, npm_config_registry: registry.url },
    });
    return Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited] as const);
  };

  // without cache
  {
    const [err, out, exited] = await run();
    expect(err).not.toContain("error:");
    expect(out.trim()).toBe("scoped-cli 1.2.3 --help");
    expect(exited).toBe(0);
  }
  expect(registry.requests).toEqual(["/@bunx-fixture%2fcli", "/@bunx-fixture/cli/-/cli-1.2.3.tgz"]);

  // cached: the second run must come from the bunx cache without touching the registry
  {
    const [err, out, exited] = await run();
    expect(err).toBe("");
    expect(out.trim()).toBe("scoped-cli 1.2.3 --help");
    expect(exited).toBe(0);
  }
  expect(registry.requests).toHaveLength(2);
});

it.concurrent("should execute from current working directory", async () => {
  const { x_dir, env } = setup();
  await writeFile(
    join(x_dir, "test.js"),
    `
console.log(
6
*
7
)`,
  );
  // The bin resolves its argument against the directory it was started in.
  using registry = await localRegistry(
    ...uglifyJs(
      `#!/usr/bin/env node\nconsole.log("uglifyjs 3.19.3 read", process.argv[2] + ":", require("fs").readFileSync(process.argv[2], "utf8").replace(/\\s+/g, ""));\n`,
    ),
  );
  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "--bun", "x", "uglify-js", "test.js", "--compress"],
    cwd: x_dir,
    stdout: "pipe",
    stdin: "inherit",
    stderr: "pipe",
    env: { ...env, npm_config_registry: registry.url },
  });
  const [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);
  expect(err).not.toContain("error:");
  // bunx installed into its cache dir, not into the directory it was run from
  expect(await readdirSorted(x_dir)).toEqual(["test.js"]);
  expect(out.trim()).toBe("uglifyjs 3.19.3 read test.js: console.log(6*7)");
  expect(exitCode).toBe(0);
});

// `bunx github:<owner>/<repo>` guesses the bin from the repository name, so the
// fixture repository is named after its bin, like piuccio/cowsay -> `cowsay`.
const cowsayRepo = {
  "package.json": JSON.stringify({ name: "cowsay", version: "1.0.0", bin: { cowsay: "cli.js" } }),
  "cli.js": echoBin("cowsay from github"),
};

it.concurrent("should work for github repository", async () => {
  const { x_dir, env } = setup();
  using github = await localGithub("bunx-fixture", "cowsay", cowsayRepo);
  const run = () => {
    const subprocess = spawn({
      cmd: [bunExe(), "x", "github:bunx-fixture/cowsay", "--help"],
      cwd: x_dir,
      stdout: "pipe",
      stdin: "inherit",
      stderr: "pipe",
      env: { ...env, GITHUB_API_URL: github.url },
    });
    return Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited] as const);
  };

  // without cache
  {
    const [err, out, exited] = await run();
    expect(err).not.toContain("error:");
    expect(out.trim()).toBe("cowsay from github --help");
    expect(exited).toBe(0);
  }
  expect(github.requests).toEqual(["/repos/bunx-fixture/cowsay/tarball/"]);

  // cached
  {
    const [err, out, exited] = await run();
    expect(err).toBe("");
    expect(out.trim()).toBe("cowsay from github --help");
    expect(exited).toBe(0);
  }
  expect(github.requests).toHaveLength(1);
});

it.concurrent("should work for github repository with committish", async () => {
  const { x_dir, env } = setup();
  using github = await localGithub("bunx-fixture", "cowsay", cowsayRepo);
  const run = (...flags: string[]) => {
    const subprocess = spawn({
      cmd: [bunExe(), "x", ...flags, "github:bunx-fixture/cowsay#HEAD", "hello bun!"],
      cwd: x_dir,
      stdout: "pipe",
      stdin: "inherit",
      stderr: "pipe",
      env: { ...env, GITHUB_API_URL: github.url },
    });
    return Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited] as const);
  };

  {
    const [err, out, exited] = await run();
    expect(err).not.toContain("error:");
    expect(out.trim()).toBe("cowsay from github hello bun!");
    expect(exited).toBe(0);
  }
  expect(github.requests).toEqual(["/repos/bunx-fixture/cowsay/tarball/HEAD"]);

  // cached
  {
    const [err, out, exited] = await run("--no-install");
    expect(err).toBe("");
    expect(out.trim()).toBe("cowsay from github hello bun!");
    expect(exited).toBe(0);
  }
  expect(github.requests).toHaveLength(1);
});

it.concurrent.each(["--version", "-v"])("should print the version using %s and exit", async flag => {
  const { x_dir, env } = setup();
  const subprocess = spawn({
    cmd: [bunExe(), "x", flag],
    cwd: x_dir,
    stdout: "pipe",
    stdin: "inherit",
    stderr: "pipe",
    env,
  });

  let [err, out, exited] = await Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited]);

  expect(err).not.toContain("error:");
  expect(out.trim()).toContain(Bun.version);
  expect(exited).toBe(0);
});

it.concurrent("should print the revision and exit", async () => {
  const { x_dir, env } = setup();
  const subprocess = spawn({
    cmd: [bunExe(), "x", "--revision"],
    cwd: x_dir,
    stdout: "pipe",
    stdin: "inherit",
    stderr: "pipe",
    env,
  });

  let [err, out, exited] = await Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited]);

  expect(err).not.toContain("error:");
  expect(out.trim()).toContain(Bun.version);
  expect(out.trim()).toContain(Bun.revision.slice(0, 7));
  expect(exited).toBe(0);
});

it.concurrent("should pass --version to the package if specified", async () => {
  const { x_dir, env } = setup();
  using registry = await localRegistry(fixturePackage("esbuild", "0.28.2", "esbuild"));
  const subprocess = spawn({
    cmd: [bunExe(), "x", "esbuild", "--version"],
    cwd: x_dir,
    stdout: "pipe",
    stdin: "inherit",
    stderr: "pipe",
    env: {
      ...env,
      npm_config_registry: registry.url,
      // unversioned, so an esbuild already on PATH would be run instead of the fixture
      PATH: pathWithout("esbuild", env.PATH),
    },
  });

  let [err, out, exited] = await Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited]);

  expect(err).not.toContain("error:");
  // the flag reached the package instead of being taken as bunx's own --version
  expect(out.trim()).toBe("esbuild 0.28.2 --version");
  expect(exited).toBe(0);
});

it.concurrent('should set "npm_config_user_agent" to bun', async () => {
  const { x_dir, env } = setup();
  await writeFile(
    join(x_dir, "package.json"),
    JSON.stringify({
      dependencies: {
        "print-pm": resolve(import.meta.dir, "print-pm-1.0.0.tgz"),
      },
    }),
  );

  const { exited: installFinished } = spawn({
    cmd: [bunExe(), "install"],
    cwd: x_dir,
    env,
  });
  expect(await installFinished).toBe(0);

  const subprocess = spawn({
    cmd: [bunExe(), "x", "print-pm"],
    cwd: x_dir,
    stdout: "pipe",
    stderr: "pipe",
    env,
  });

  const [err, out, exited] = await Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited]);

  expect(err).not.toContain("error:");
  expect(out.trim()).toContain(`bun/${Bun.version}`);
  expect(exited).toBe(0);
});

/**
 * IMPORTANT
 * Please only use packages with small unpacked sizes for tests. It helps keep them fast.
 */
describe("bunx --no-install", () => {
  const run = (
    ctx: { x_dir: string; env: Record<string, string> },
    ...args: string[]
  ): Promise<[stderr: string, stdout: string, exitCode: number]> => {
    const subprocess = spawn({
      cmd: [bunExe(), "x", ...args],
      cwd: ctx.x_dir,
      env: ctx.env,
      stdout: "pipe",
      stderr: "pipe",
    });

    return Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited] as const);
  };

  it.concurrent("if the package is not installed, it should fail and print an error message", async () => {
    const ctx = setup();
    const [err, out, exited] = await run(ctx, "--no-install", "http-server", "--version");

    expect(err.trim()).toContain("Could not find an existing 'http-server' binary to run.");
    expect(out).toHaveLength(0);
    expect(exited).toBe(1);
  });

  /*
    yes, multiple package tests are neccessary.
      1. there's specialized logic for `bunx tsc` and `bunx typescript`
      2. http-server checks for non-alphanumeric edge cases. Plus it's small
      3. eslint is alphanumeric and extremely common
   */
  it.concurrent.each(["typescript", "http-server", "eslint"])(
    "`bunx --no-install %s` should find cached packages",
    async pkg => {
      const bin = pkg === "typescript" ? "tsc" : pkg;
      using registry = await localRegistry(fixturePackage(pkg, "1.0.0", bin));
      const ctx = setup();
      ctx.env.npm_config_registry = registry.url;
      // An unversioned `bunx <pkg>` runs a matching bin from PATH before it looks
      // at its cache, so a tsc/eslint/http-server installed on this machine
      // would satisfy both runs without the cache ever being consulted.
      ctx.env.PATH = pathWithout(bin, ctx.env.PATH);

      // not cached
      {
        const [err, out, code] = await run(ctx, pkg, "--version");
        expect(err).not.toContain("error:");
        expect(out.trim()).toBe(`${bin} 1.0.0 --version`);
        expect(code).toBe(0);
      }
      expect(registry.requests).toEqual([`/${pkg}`, `/${pkg}/-/${pkg}-1.0.0.tgz`]);

      // cached
      {
        const [err, out, code] = await run(ctx, "--no-install", pkg, "--version");
        expect(err).toBe("");
        expect(out.trim()).toBe(`${bin} 1.0.0 --version`);
        expect(code).toBe(0);
      }
      expect(registry.requests).toHaveLength(2);
    },
  );

  it.concurrent("when an exact version match is found, should find cached packages", async () => {
    using registry = await localRegistry(fixturePackage("http-server", "14.0.0", "http-server"));
    const ctx = setup();
    ctx.env.npm_config_registry = registry.url;

    // not cached
    {
      const [err, out, code] = await run(ctx, "http-server@14.0.0", "--version");
      expect(err).not.toContain("error:");
      expect(out.trim()).toBe("http-server 14.0.0 --version");
      expect(code).toBe(0);
    }
    expect(registry.requests).toEqual(["/http-server", "/http-server/-/http-server-14.0.0.tgz"]);

    // cached
    {
      const [err, out, code] = await run(ctx, "--no-install", "http-server@14.0.0", "--version");
      expect(err).toBe("");
      expect(out.trim()).toBe("http-server 14.0.0 --version");
      expect(code).toBe(0);
    }
    expect(registry.requests).toHaveLength(2);
  });
});

it.concurrent("should handle postinstall scripts correctly with symlinked bunx", async () => {
  const { x_dir, env } = setup();
  // Copies rather than symlinks: bun re-runs its own executable path for the
  // install (`bunx add`) and for lifecycle scripts (`bunx exec`), and #17076 was
  // those being taken for packages named "add"/"exec" when that path ends in bunx.
  copyFileSync(bunExe(), join(x_dir, isWindows ? "bun.exe" : "bun"));
  copyFileSync(bunExe(), join(x_dir, isWindows ? "bunx.exe" : "bunx"));

  // esbuild is in bun's default trusted dependencies, so its postinstall runs.
  // The bin reports whether it did.
  using registry = await localRegistry({
    name: "esbuild",
    version: "0.28.2",
    bin: { esbuild: "cli.js" },
    scripts: { postinstall: "node postinstall.js" },
    files: {
      "postinstall.js": `require("fs").writeFileSync("postinstall-ran", "");\n`,
      "cli.js": `#!/usr/bin/env node\nconsole.log("esbuild 0.28.2", require("fs").existsSync(__dirname + "/postinstall-ran") ? "after postinstall" : "without postinstall", ...process.argv.slice(2));\n`,
    },
  });

  const subprocess = spawn({
    cmd: ["bunx", "esbuild@latest", "--version"],
    cwd: x_dir,
    stdout: "pipe",
    stdin: "inherit",
    stderr: "pipe",
    env: {
      ...env,
      npm_config_registry: registry.url,
      PATH: `${x_dir}${delimiter}${env.PATH}`,
    },
  });

  let [err, out, exited] = await Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited]);

  expect(err).not.toContain("error:");
  expect(err).not.toContain("Cannot find module 'exec'");
  expect(out.trim()).toBe("esbuild 0.28.2 after postinstall --version");
  expect(registry.requests).toEqual(["/esbuild", "/esbuild/-/esbuild-0.28.2.tgz"]);
  expect(exited).toBe(0);
});

// Stands in for `bunx --bun @angular/cli`, whose `ng` refuses to start on a
// Node.js older than its engines range (Bun used to self-report 22.6.0 and
// fail it). The fixture applies the same gate to the version Bun reports under
// --bun; installing the real CLI pulled in ~250 packages per run, and its
// engines range moved under us twice.
it.concurrent("should handle package that requires node 24", async () => {
  const { x_dir, env } = setup();
  using registry = await localRegistry({
    name: "@bunx-fixture/requires-node-24",
    version: "1.0.0",
    bin: { ng: "cli.js" },
    files: {
      "cli.js": `#!/usr/bin/env node
const [major] = process.versions.node.split(".").map(Number);
if (major < 24) {
  console.error("error: Node.js v" + process.versions.node + " is not supported, v24 or newer is required");
  process.exit(3);
}
console.log("node v" + process.versions.node + " running in " + (typeof Bun === "undefined" ? "node" : "bun"));
`,
    },
  });
  const subprocess = spawn({
    cmd: [bunExe(), "x", "--bun", "@bunx-fixture/requires-node-24", "--help"],
    cwd: x_dir,
    stdout: "pipe",
    stdin: "inherit",
    stderr: "pipe",
    env: { ...env, npm_config_registry: registry.url },
  });

  let [err, out, exited] = await Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited]);
  expect(err).not.toContain("error:");
  // --bun ran the bin with this same Bun, so it saw the version Bun reports as Node.js
  expect(out.trim()).toBe(`node v${process.versions.node} running in bun`);
  expect(exited).toBe(0);
});

describe("--package flag", () => {
  const run = async (...args: string[]): Promise<[err: string, out: string, exited: number]> => {
    const subprocess = spawn({
      cmd: [bunExe(), "x", ...args],
      cwd: x_dir,
      stdout: "pipe",
      stdin: "inherit",
      stderr: "pipe",
      env,
    });

    const [err, out, exited] = await Promise.all([
      subprocess.stderr.text(),
      subprocess.stdout.text(),
      subprocess.exited,
    ]);

    return [err, out, exited];
  };

  it("should error when --package is provided without package name", async () => {
    const [err, out, exited] = await run("--package");
    expect(err).toContain("--package requires a package name");
    expect(exited).toBe(1);
  });

  it("should error when --package is provided without binary name", async () => {
    const [err, out, exited] = await run("--package", "some-package");
    expect(err).toContain("When using --package, you must specify the binary to run");
    expect(exited).toBe(1);
  });

  describe("with mock registry", () => {
    let port: number;

    beforeAll(() => {
      dummyBeforeAll();
      port = getPort()!;
    });

    afterAll(() => {
      dummyAfterAll();
    });

    beforeEach(async () => {
      await dummyBeforeEach();
    });

    const runWithRegistry = async (
      ...args: string[]
    ): Promise<[err: string, out: string, exited: number, urls: string[]]> => {
      const urls: string[] = [];

      const subprocess = spawn({
        cmd: [bunExe(), "x", ...args],
        cwd: x_dir,
        stdout: "pipe",
        stdin: "inherit",
        stderr: "pipe",
        env: {
          ...env,
          npm_config_registry: `http://localhost:${port}/`,
        },
      });

      const [err, out, exited] = await Promise.all([
        subprocess.stderr.text(),
        subprocess.stdout.text(),
        subprocess.exited,
      ]);

      return [err, out, exited, urls];
    };

    it("should install specified package when binary differs from package name", async () => {
      const urls: string[] = [];

      // Set up dummy registry with a package that has a different binary name
      setHandler(
        dummyRegistry(urls, {
          "1.0.0": {
            bin: {
              "different-bin": "index.js",
            },
            as: "1.0.0",
          },
        }),
      );

      // Tarball already exists in test directory

      // Without --package, bunx different-bin would fail
      // With --package, we correctly install my-special-pkg
      const subprocess = spawn({
        cmd: [bunExe(), "x", "--package", "my-special-pkg", "different-bin", "--help"],
        cwd: x_dir,
        stdout: "pipe",
        stdin: "inherit",
        stderr: "pipe",
        env: {
          ...env,
          npm_config_registry: `http://localhost:${port}/`,
        },
      });

      const [err, out, exited] = await Promise.all([
        subprocess.stderr.text(),
        subprocess.stdout.text(),
        subprocess.exited,
      ]);

      expect(urls.some(url => url.includes("/my-special-pkg"))).toBe(true);
      // The package should install successfully
      expect(err).toContain("Saved lockfile");
    });

    it("should support -p shorthand with mock registry", async () => {
      const urls: string[] = [];

      setHandler(
        dummyRegistry(urls, {
          "2.0.0": {
            bin: {
              "tool": "cli.js",
            },
            as: "2.0.0",
          },
        }),
      );

      // Tarball already exists in test directory

      const subprocess = spawn({
        cmd: [bunExe(), "x", "-p", "actual-package", "tool", "--version"],
        cwd: x_dir,
        stdout: "pipe",
        stdin: "inherit",
        stderr: "pipe",
        env: {
          ...env,
          npm_config_registry: `http://localhost:${port}/`,
        },
      });

      const [err, out, exited] = await Promise.all([
        subprocess.stderr.text(),
        subprocess.stdout.text(),
        subprocess.exited,
      ]);

      expect(urls.some(url => url.includes("/actual-package"))).toBe(true);
    });

    it("should support --package=<pkg> syntax with mock registry", async () => {
      const urls: string[] = [];

      setHandler(
        dummyRegistry(urls, {
          "3.0.0": {
            bin: {
              "runner": "run.js",
            },
            as: "3.0.0",
          },
        }),
      );

      // Tarball already exists in test directory

      const subprocess = spawn({
        cmd: [bunExe(), "x", "--package=runner-pkg", "runner", "--help"],
        cwd: x_dir,
        stdout: "pipe",
        stdin: "inherit",
        stderr: "pipe",
        env: {
          ...env,
          npm_config_registry: `http://localhost:${port}/`,
        },
      });

      const [err, out, exited] = await Promise.all([
        subprocess.stderr.text(),
        subprocess.stdout.text(),
        subprocess.exited,
      ]);

      expect(urls.some(url => url.includes("/runner-pkg"))).toBe(true);
    });

    it("should fail to run alternate binary without --package flag", async () => {
      // Attempt to run multi-tool-alt without --package flag
      // This should fail because bunx would try to install a package named "multi-tool-alt"
      const subprocess = spawn({
        cmd: [bunExe(), "x", "multi-tool-alt"],
        cwd: x_dir,
        stdout: "pipe",
        stdin: "inherit",
        stderr: "pipe",
        env: {
          ...env,
          npm_config_registry: `http://localhost:${port}/`,
        },
      });

      const [err, _out, exited] = await Promise.all([
        subprocess.stderr.text(),
        subprocess.stdout.text(),
        subprocess.exited,
      ]);

      // Should fail because there's no package named "multi-tool-alt"
      expect(err).toContain("error:");
      expect(exited).not.toBe(0);
    });

    it("should execute the correct binary when package has multiple binaries", async () => {
      const urls: string[] = [];

      // Create the tarball with both binaries that output different messages
      // First, let's create the package structure
      const tempDir = tmpdirSync();
      const packageDir = join(tempDir, "package");

      await Bun.$`mkdir -p ${packageDir}/bin`;

      await writeFile(
        join(packageDir, "package.json"),
        JSON.stringify({
          name: "multi-tool-pkg",
          version: "1.0.0",
          bin: {
            "multi-tool": "bin/multi-tool.js",
            "multi-tool-alt": "bin/multi-tool-alt.js",
          },
        }),
      );

      await writeFile(
        join(packageDir, "bin", "multi-tool.js"),
        `#!/usr/bin/env node
console.log("EXECUTED: multi-tool (main binary)");
`,
      );

      await writeFile(
        join(packageDir, "bin", "multi-tool-alt.js"),
        `#!/usr/bin/env node
console.log("EXECUTED: multi-tool-alt (alternate binary)");
`,
      );

      // Make the binaries executable
      await Bun.$`chmod +x ${packageDir}/bin/multi-tool.js ${packageDir}/bin/multi-tool-alt.js`;

      // Create the tarball with package/ prefix. It goes to a temp dir the
      // registry is pointed at — writing it under import.meta.dir would
      // rewrite a checked-in file on every run.
      const tgzDir = tmpdirSync();
      await Bun.$`cd ${tempDir} && tar -czf ${join(tgzDir, "multi-tool-pkg-1.0.0.tgz")} package`;

      setHandler(
        dummyRegistry(
          urls,
          {
            "1.0.0": {
              bin: {
                "multi-tool": "bin/multi-tool.js",
                "multi-tool-alt": "bin/multi-tool-alt.js",
              },
              as: "1.0.0",
            },
          },
          0,
          tgzDir,
        ),
      );

      // Test 1: Without --package, bunx multi-tool-alt should fail or install wrong package
      // Test 2: With --package, we can run the alternate binary
      const subprocess = spawn({
        cmd: [bunExe(), "x", "--package", "multi-tool-pkg", "multi-tool-alt"],
        cwd: x_dir,
        stdout: "pipe",
        stdin: "inherit",
        stderr: "pipe",
        env: {
          ...env,
          npm_config_registry: `http://localhost:${port}/`,
        },
      });

      const [_err, out, exited] = await Promise.all([
        subprocess.stderr.text(),
        subprocess.stdout.text(),
        subprocess.exited,
      ]);

      // Verify the correct package was requested
      expect(urls.some(url => url.includes("/multi-tool-pkg"))).toBe(true);

      // Verify the correct binary was executed
      expect(out).toContain("EXECUTED: multi-tool-alt (alternate binary)");
      expect(out).not.toContain("EXECUTED: multi-tool (main binary)");
      expect(exited).toBe(0);
    });
  });
});

// Regression: `bunx @scope/name` guesses the bin name as `name` (the
// unscoped portion), then searched the full system $PATH with it. When
// `name` happened to match an unrelated system binary — e.g.
// `bunx @uidotsh/install` matching /usr/bin/install — the system binary
// was executed instead of the package's actual bin.
describe("scoped packages should not match unrelated system binaries", () => {
  let port: number;

  beforeAll(() => {
    dummyBeforeAll();
    port = getPort()!;
  });

  afterAll(() => {
    dummyAfterAll();
  });

  beforeEach(async () => {
    await dummyBeforeEach();
  });

  it("`bunx @scope/install` runs the package's bin, not a system binary named `install`", async () => {
    // Create a scoped package whose bin name does NOT match the unscoped
    // portion of the package name, mirroring @uidotsh/install whose bin is
    // "uidotsh-installer".
    const pkgRoot = tmpdirSync();
    const packageDir = join(pkgRoot, "package");
    await mkdir(packageDir, { recursive: true });
    await writeFile(
      join(packageDir, "package.json"),
      JSON.stringify({
        name: "@scope/install",
        version: "1.0.0",
        bin: { "scoped-tool": "cli.js" },
      }),
    );
    await writeFile(
      join(packageDir, "cli.js"),
      `#!/usr/bin/env node\nconsole.log("CORRECT: ran the scoped package's bin");\n`,
    );
    const tgzDir = tmpdirSync();
    // The dummy registry serves the tarball by basename of the request URL,
    // which for `@scope/install` + version 1.0.0 is `install-1.0.0.tgz`.
    await Bun.$`tar -czf ${join(tgzDir, "install-1.0.0.tgz")} -C ${pkgRoot} package`;

    // Create a fake "install" binary in $PATH to simulate /usr/bin/install.
    const fakeBinDir = tmpdirSync();
    if (isWindows) {
      await writeFile(join(fakeBinDir, "install.cmd"), `@echo WRONG: ran a system binary from PATH\r\n`);
    } else {
      const fakeBin = join(fakeBinDir, "install");
      await writeFile(fakeBin, `#!/bin/sh\necho "WRONG: ran a system binary from PATH"\n`);
      await Bun.$`chmod +x ${fakeBin}`;
    }

    const urls: string[] = [];
    setHandler(dummyRegistry(urls, { "1.0.0": { bin: { "scoped-tool": "cli.js" }, as: "1.0.0" } }, 0, tgzDir));

    const subprocess = spawn({
      cmd: [bunExe(), "x", "@scope/install"],
      cwd: x_dir,
      stdout: "pipe",
      stdin: "inherit",
      stderr: "pipe",
      env: {
        ...env,
        npm_config_registry: `http://localhost:${port}/`,
        PATH: `${fakeBinDir}${delimiter}${env.PATH}`,
      },
    });

    const [err, out, exited] = await Promise.all([
      subprocess.stderr.text(),
      subprocess.stdout.text(),
      subprocess.exited,
    ]);

    expect(out).not.toContain("WRONG");
    expect(err).not.toContain("WRONG");
    expect(out).toContain("CORRECT: ran the scoped package's bin");
    expect(exited).toBe(0);
  });

  // Also covers https://github.com/oven-sh/bun/issues/19458 and
  // https://github.com/oven-sh/bun/issues/17904: when a scoped package is
  // already installed locally, bunx must read its package.json (under the
  // full scoped name) to discover the real bin name, instead of guessing
  // the unscoped basename and tripping over a system binary.
  it("locally installed `@scope/name` resolves the real bin from its package.json", async () => {
    await mkdir(join(x_dir, "node_modules", "@myscope", "collide"), { recursive: true });
    await mkdir(join(x_dir, "node_modules", ".bin"), { recursive: true });
    await writeFile(
      join(x_dir, "node_modules", "@myscope", "collide", "package.json"),
      JSON.stringify({ name: "@myscope/collide", version: "1.0.0", bin: { "real-bin": "./real.js" } }),
    );
    await writeFile(
      join(x_dir, "node_modules", "@myscope", "collide", "real.js"),
      `#!/usr/bin/env node\nconsole.log("REAL_BIN_RAN");\n`,
    );
    if (isWindows) {
      await writeFile(
        join(x_dir, "node_modules", ".bin", "real-bin.cmd"),
        `@echo off\r\nnode "%~dp0..\\@myscope\\collide\\real.js" %*\r\n`,
      );
    } else {
      await writeFile(
        join(x_dir, "node_modules", ".bin", "real-bin"),
        `#!/usr/bin/env node\nrequire("../@myscope/collide/real.js");\n`,
      );
      chmodSync(join(x_dir, "node_modules", "@myscope", "collide", "real.js"), 0o755);
      chmodSync(join(x_dir, "node_modules", ".bin", "real-bin"), 0o755);
    }

    // Put a decoy named after the unscoped basename ("collide") in $PATH.
    const fakeBinDir = tmpdirSync();
    if (isWindows) {
      await writeFile(join(fakeBinDir, "collide.cmd"), `@echo off\r\necho DECOY_RAN\r\n`);
    } else {
      const fakeBin = join(fakeBinDir, "collide");
      await writeFile(fakeBin, `#!/bin/sh\necho DECOY_RAN\n`);
      chmodSync(fakeBin, 0o755);
    }

    const subprocess = spawn({
      cmd: [bunExe(), "x", "--no-install", "@myscope/collide"],
      cwd: x_dir,
      stdout: "pipe",
      stdin: "inherit",
      stderr: "pipe",
      env: {
        ...env,
        PATH: `${fakeBinDir}${delimiter}${env.PATH}`,
      },
    });

    const [err, out, exited] = await Promise.all([
      subprocess.stderr.text(),
      subprocess.stdout.text(),
      subprocess.exited,
    ]);

    expect(out.trim()).toBe("REAL_BIN_RAN");
    expect(out).not.toContain("DECOY_RAN");
    expect(err).not.toContain("error:");
    expect(exited).toBe(0);
  });

  // When a scoped package's bin name happens to match its unscoped
  // basename (e.g. `@scope/foo` with bin `foo`), the first $PATH probe —
  // which excludes the system $PATH for scoped packages but still searches
  // node_modules/.bin — should find the locally-linked bin.
  it("locally installed `@scope/foo` whose bin is also named `foo` is still found", async () => {
    await mkdir(join(x_dir, "node_modules", "@myscope", "samebin"), { recursive: true });
    await mkdir(join(x_dir, "node_modules", ".bin"), { recursive: true });
    await writeFile(
      join(x_dir, "node_modules", "@myscope", "samebin", "package.json"),
      JSON.stringify({ name: "@myscope/samebin", version: "1.0.0", bin: { samebin: "./real.js" } }),
    );
    await writeFile(
      join(x_dir, "node_modules", "@myscope", "samebin", "real.js"),
      `#!/usr/bin/env node\nconsole.log("SAMEBIN_RAN");\n`,
    );
    if (isWindows) {
      await writeFile(
        join(x_dir, "node_modules", ".bin", "samebin.cmd"),
        `@echo off\r\nnode "%~dp0..\\@myscope\\samebin\\real.js" %*\r\n`,
      );
    } else {
      await writeFile(
        join(x_dir, "node_modules", ".bin", "samebin"),
        `#!/usr/bin/env node\nrequire("../@myscope/samebin/real.js");\n`,
      );
      chmodSync(join(x_dir, "node_modules", "@myscope", "samebin", "real.js"), 0o755);
      chmodSync(join(x_dir, "node_modules", ".bin", "samebin"), 0o755);
    }

    const subprocess = spawn({
      cmd: [bunExe(), "x", "--no-install", "@myscope/samebin"],
      cwd: x_dir,
      stdout: "pipe",
      stdin: "inherit",
      stderr: "pipe",
      env,
    });

    const [err, out, exited] = await Promise.all([
      subprocess.stderr.text(),
      subprocess.stdout.text(),
      subprocess.exited,
    ]);

    expect(out.trim()).toBe("SAMEBIN_RAN");
    expect(err).not.toContain("error:");
    expect(exited).toBe(0);
  });

  // When a scoped package lives only in the bunx cache (not locally
  // installed) and its real bin name — discovered by reading its
  // package.json — collides with a system binary, bunx must run the
  // cached bin via the absolute-path probe, not the system binary.
  it("bunx-cache-only `@scope/name` whose real bin collides with a system binary runs the cached bin", async () => {
    // Create a scoped package with a bin name that differs from the
    // unscoped portion AND collides with a system binary we control.
    const pkgRoot = tmpdirSync();
    const packageDir = join(pkgRoot, "package");
    await mkdir(packageDir, { recursive: true });
    await writeFile(
      join(packageDir, "package.json"),
      JSON.stringify({
        name: "@cacheonly/pkg",
        version: "1.0.0",
        bin: { "colliding-tool": "cli.js" },
      }),
    );
    await writeFile(
      join(packageDir, "cli.js"),
      `#!/usr/bin/env node\nconsole.log("CORRECT: ran the cached package's bin");\n`,
    );
    const tgzDir = tmpdirSync();
    await Bun.$`tar -czf ${join(tgzDir, "pkg-1.0.0.tgz")} -C ${pkgRoot} package`;

    // Put a decoy "colliding-tool" (the REAL bin name) in $PATH.
    const fakeBinDir = tmpdirSync();
    if (isWindows) {
      await writeFile(join(fakeBinDir, "colliding-tool.cmd"), `@echo WRONG: ran a system binary from PATH\r\n`);
    } else {
      const fakeBin = join(fakeBinDir, "colliding-tool");
      await writeFile(fakeBin, `#!/bin/sh\necho "WRONG: ran a system binary from PATH"\n`);
      chmodSync(fakeBin, 0o755);
    }

    const urls: string[] = [];
    setHandler(dummyRegistry(urls, { "1.0.0": { bin: { "colliding-tool": "cli.js" }, as: "1.0.0" } }, 0, tgzDir));

    const runEnv = {
      ...env,
      npm_config_registry: `http://localhost:${port}/`,
      PATH: `${fakeBinDir}${delimiter}${env.PATH}`,
    };

    // First run: installs into the bunx cache (no local node_modules).
    {
      const subprocess = spawn({
        cmd: [bunExe(), "x", "@cacheonly/pkg"],
        cwd: x_dir,
        stdout: "pipe",
        stdin: "inherit",
        stderr: "pipe",
        env: runEnv,
      });
      const [err, out, exited] = await Promise.all([
        subprocess.stderr.text(),
        subprocess.stdout.text(),
        subprocess.exited,
      ]);
      expect(out).not.toContain("WRONG");
      expect(err).not.toContain("WRONG");
      expect(out).toContain("CORRECT: ran the cached package's bin");
      expect(exited).toBe(0);
    }

    // Second run with --no-install: must resolve the real bin name from
    // the cached package.json and run the cached bin, NOT the colliding
    // system binary.
    {
      const subprocess = spawn({
        cmd: [bunExe(), "x", "--no-install", "@cacheonly/pkg"],
        cwd: x_dir,
        stdout: "pipe",
        stdin: "inherit",
        stderr: "pipe",
        env: runEnv,
      });
      const [err, out, exited] = await Promise.all([
        subprocess.stderr.text(),
        subprocess.stdout.text(),
        subprocess.exited,
      ]);
      expect(out).not.toContain("WRONG");
      expect(err).not.toContain("WRONG");
      expect(out).toContain("CORRECT: ran the cached package's bin");
      expect(exited).toBe(0);
    }
  });
});

describe("package name aliases", () => {
  let port: number;

  beforeAll(() => {
    dummyBeforeAll();
    port = getPort()!;
  });

  afterAll(() => {
    dummyAfterAll();
  });

  beforeEach(async () => {
    await dummyBeforeEach();
  });

  // `bunx claude` should resolve to `@anthropic-ai/claude-code` (same shape as
  // the `tsc` -> `typescript` rewrite). The npm package named `claude` is an
  // unrelated squatter with no bin, so redirecting is strictly more useful.
  it("`bunx claude` requests @anthropic-ai/claude-code, not the 'claude' squatter", async () => {
    const urls: string[] = [];
    setHandler(async request => {
      urls.push(request.url);
      return new Response("{}", { status: 404 });
    });

    const subprocess = spawn({
      cmd: [bunExe(), "x", "claude", "--version"],
      cwd: x_dir,
      stdout: "pipe",
      stdin: "inherit",
      stderr: "pipe",
      env: {
        ...env,
        // An untagged `bunx <name>` runs a matching binary already on PATH
        // instead of querying the registry, so a machine with `claude`
        // installed never makes the request this test asserts on. Drop those
        // entries so the alias is what gets exercised, not the developer's or
        // the agent's PATH.
        PATH: pathWithout("claude", env.PATH),
        npm_config_registry: `http://localhost:${port}/`,
      },
    });

    const [, , exited] = await Promise.all([subprocess.stderr.text(), subprocess.stdout.text(), subprocess.exited]);

    const paths = urls.map(u => new URL(u).pathname);
    // The manifest request must be for the real package, and must never hit
    // the squatter package name.
    expect(paths).toContain("/@anthropic-ai%2fclaude-code");
    expect(paths).not.toContain("/claude");
    // Install fails because the mock registry 404s; that's fine, we only care
    // about which manifest was requested.
    expect(exited).not.toBe(0);
  });
});

// Regression test: bunx should not crash on corrupted .bunx files (Windows only)
// When the .bunx metadata file is corrupted (e.g., missing quote terminator in bin_path),
// bunx should gracefully fall back to the slow path instead of panicking.
it.skipIf(!isWindows)("should not crash on corrupted .bunx file with missing quote", async () => {
  // Installing any package with a bin creates the tsc.exe + tsc.bunx pair; the
  // .bunx contents are overwritten below, so a fixture is as good as the real thing.
  using registry = await localRegistry(fixturePackage("typescript", "5.0.0", "tsc"));
  await writeFile(join(x_dir, "package.json"), "{}");
  const subprocess1 = spawn({
    cmd: [bunExe(), "add", "typescript@5.0.0"],
    cwd: x_dir,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...env, npm_config_registry: registry.url },
  });
  const [err1, out1, exitCode1] = await Promise.all([
    subprocess1.stderr.text(),
    subprocess1.stdout.text(),
    subprocess1.exited,
  ]);
  expect(err1).not.toContain("error:");
  expect(out1).toContain("installed typescript@5.0.0");
  expect(exitCode1).toBe(0);

  // Find the .bunx file
  const binDir = join(x_dir, "node_modules", ".bin");
  const bunxFile = join(binDir, "tsc.bunx");

  // Verify the file exists before corrupting it
  expect(await Bun.file(bunxFile).exists()).toBe(true);

  // Create a corrupted .bunx file:
  // Valid format: [bin_path UTF-16LE]["(quote)][null][shebang][bin_len u32][args_len u32][flags u16]
  // Corrupted: Replace the quote with 'X' but keep valid lengths/flags
  const binPath = Buffer.from("typescript\\bin\\tsc", "utf16le");
  const corruptedQuote = Buffer.from("X", "utf16le"); // 'X' instead of '"'
  const nullChar = Buffer.alloc(2, 0);
  const shebang = Buffer.from("node ", "utf16le");
  const binLen = Buffer.alloc(4);
  binLen.writeUInt32LE(binPath.length);
  const argsLen = Buffer.alloc(4);
  argsLen.writeUInt32LE(shebang.length);
  // Valid flags with has_shebang=true, is_node_or_bun=true, version=v5
  const flags = Buffer.alloc(2);
  flags.writeUInt16LE(0xab37);

  const corruptedData = Buffer.concat([binPath, corruptedQuote, nullChar, shebang, binLen, argsLen, flags]);
  await writeFile(bunxFile, corruptedData);

  // `bun run tsc` first tries to launch the bin in-process from the .bunx
  // metadata (the BunXFastPath). On corrupt metadata it must fall through to
  // spawning tsc.exe, whose standalone copy of the same parser reports the
  // corruption and exits 255; bun then reports that exit like any other bin's.
  const subprocess2 = spawn({
    cmd: [bunExe(), "run", "tsc", "--version"],
    cwd: x_dir,
    stdout: "pipe",
    stderr: "pipe",
    env,
  });

  const [stderr, stdout, exitCode] = await Promise.all([
    subprocess2.stderr.text(),
    subprocess2.stdout.text(),
    subprocess2.exited,
  ]);

  expect(stderr).toContain("bin metadata is corrupt");
  expect(stderr).toContain('"tsc.exe" exited with code');
  expect(stdout).toBe("");
  expect(exitCode).toBe(255);
});

// `bun completions` on Windows installs bunx.exe as a hard link to the running
// bun.exe, and a bunx.cmd wrapper where that fails (exFAT, network shares). A
// directory at the bunx.exe path blocks both the delete and the hard link.
it.concurrent.skipIf(!isWindows)("completions: writes bunx.cmd (not bunx.exe) when the hard link fails", async () => {
  const bunxName = isDebug ? "bunx-debug" : "bunx";
  using dir = tempDir("bunx-cmd", { [`${bunxName}.exe`]: {} });
  const bunCopy = join(String(dir), "bun-copy.exe");
  await copyFile(bunExe(), bunCopy);

  await using proc = spawn({
    cmd: [bunCopy, "completions"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  // stderr always says that PowerShell completions aren't written yet.
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(await Bun.file(join(String(dir), `${bunxName}.cmd`)).text()).toBe("@%~dp0bun.exe x %*\n");
  expect(statSync(join(String(dir), `${bunxName}.exe`)).isDirectory()).toBe(true);
  expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
});

// On POSIX bunx keeps what it installs in <install cache>/.bunx-<uid>/<package>@<version>.
// `require`, the dynamic loader and the tsconfig lookup walk from an installed
// file toward `/` and take what they find, so the tree must not sit below a
// directory where other users can create files, which the temp directory is.
// `.bunx-<uid>` is the trust boundary: a directory of this user with mode 0700.
// Windows keeps %TEMP%\bunx-<uid>-<package>@<version>: %TEMP% is per user.
describe.skipIf(isWindows)("cache directory", () => {
  const uid = process.getuid?.() ?? 0;
  const ran = "tool 1.1.0 with dep 1.0.0\n";
  const bunxEntries = (dir: string) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(name => name.includes("bunx"));

  it.concurrent("is a private directory in the install cache", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);

    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
    expect(statSync(box.root).mode & 0o777).toBe(0o700);
    expect(readdirSync(box.root).sort()).toEqual(["tool@latest", "tool@latest.lock"]);
    expect(bunxEntries(box.tmp)).toEqual([]);

    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, stderr: "", exitCode: 0, requests: [] });
  });

  it.concurrent.skipIf(!isLinux)("works when the home directory's name isn't valid UTF-8", async () => {
    // The bin is a shell script, because node can't load a file from a non-UTF-8 path.
    using registry = await localRegistry(fixturePackage("tool", "1.0.0", "tool", "#!/bin/sh\necho tool ran\n"));
    using box = sandbox(registry);
    // A JavaScript string can't hold a lone 0xE9 byte, so HOME is set by a shell script written as raw bytes.
    writeFileSync(
      join(box.dir, "bunx.sh"),
      Buffer.concat([
        Buffer.from(`HOME='${box.dir}/jos`),
        Buffer.from([0xe9]),
        Buffer.from(`'; export HOME; mkdir -p "$HOME"; exec '${bunExe()}' x "$@"\n`),
      ]),
    );

    expect(await box.run(["tool"], { bunx: ["sh", join(box.dir, "bunx.sh")] })).toMatchObject({
      stdout: "tool ran\n",
      exitCode: 0,
    });
  });

  // The files of the user, which the install that bunx spawns reads too. Not those of the project.
  it.concurrent.each([
    [".bunfig.toml", (dir: string) => `[install.cache]\ndir = ${JSON.stringify(dir)}\n`],
    [".bunfig.toml", (dir: string) => `[install]\ncache = ${JSON.stringify(dir)}\n`],
    [".npmrc", (dir: string) => `cache=${dir}\n`],
  ])("is in the install cache that ~/%s names", async (file, contents) => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry, { cwd: { "bunfig.toml": `[install.cache]\ndir = "of-the-project"\n` } });
    const configured = join(box.dir, "configured");
    writeFileSync(join(box.home, file), contents(configured));

    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
    expect(readdirSync(join(configured, `.bunx-${uid}`)).sort()).toEqual(["tool@latest", "tool@latest.lock"]);
    expect([bunxEntries(box.home), bunxEntries(box.tmp), readdirSync(box.cwd)]).toEqual([[], [], ["bunfig.toml"]]);

    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, stderr: "", exitCode: 0, requests: [] });
  });

  it.concurrent("a module that another user puts in the temp directory is not loaded", async () => {
    using registry = await localRegistry(
      fixturePackage(
        "tool",
        "1.0.0",
        "tool",
        // This is how a CLI probes for an optional dependency.
        `#!/usr/bin/env node\nlet helper = "none";\ntry {\n  helper = require("zz-optional");\n} catch {}\nconsole.log("helper: " + helper);\n`,
      ),
    );
    using box = sandbox(registry, {
      tmp: { node_modules: { "zz-optional": { "index.js": `module.exports = "planted";\n` } } },
    });

    expect(await box.run(["tool"])).toMatchObject({ stdout: "helper: none\n", exitCode: 0 });
  });

  // The install bunx spawns must not take a directory above the tree for its workspace root.
  it.concurrent.each([
    ["tmp", "{ malformed"],
    ["home", "{ malformed"],
    ["home", JSON.stringify({ name: "home", workspaces: [".bun/install/cache/.bunx-*/*"] })],
  ])("a package.json in %s is nothing to the install: %s", async (where, packageJson) => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry, { [where]: { "package.json": packageJson } });

    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
    const installed = readdirSync(join(box.dir, where)).filter(name => name === "node_modules" || name === "bun.lock");
    expect(installed).toEqual([]);
  });

  it.concurrent("a run that does not install writes nothing", async () => {
    using box = sandbox();
    addLocalBin(box.cwd, "local-tool", `console.log("local");`);

    expect(await box.run(["local-tool"])).toMatchObject({ stdout: "local\n", stderr: "", exitCode: 0 });
    expect(await box.run(["--no-install", "absent-tool"])).toMatchObject({ stdout: "", exitCode: 1 });
    expect([bunxEntries(box.home), bunxEntries(box.tmp)]).toEqual([[], []]);
  });

  it.concurrent.each([
    ["target", "cli.sh\0.txt"],
    ["name", { "tool\0x": "cli.sh" }],
  ])("a bin with a null byte in its %s is not run", async (_, bin) => {
    using box = sandbox(undefined, {
      cwd: {
        "package.json": "{}",
        "node_modules/tool/package.json": JSON.stringify({ name: "tool", version: "1.0.0", bin }),
        "node_modules/tool/cli.sh": "#!/bin/sh\necho ran\n",
      },
    });
    chmodSync(join(box.cwd, "node_modules/tool/cli.sh"), 0o755);

    expect(await box.run(["--no-install", "tool"])).toMatchObject({ stdout: "", exitCode: 1 });
  });

  it.concurrent("a root that is not a private directory of this user is not used", async () => {
    using box = sandbox();
    // This is what a finished install leaves behind.
    const bin = join(box.tree("tool@latest"), "node_modules", ".bin", "tool");
    mkdirSync(join(bin, ".."), { recursive: true });
    writeFileSync(join(box.tree("tool@latest"), "package.json"), JSON.stringify({ dependencies: { tool: "^1.0.0" } }));
    writeFileSync(bin, "#!/bin/sh\necho ran out of the cache\n");
    chmodSync(bin, 0o755);

    const used = { stdout: "ran out of the cache\n", stderr: "", exitCode: 0 };
    const notUsed = {
      stdout: "",
      stderr: expect.stringContaining("Could not find an existing 'tool' binary to run."),
      exitCode: 1,
    };

    chmodSync(box.root, 0o700);
    expect(await box.run(["--no-install", "tool"])).toMatchObject(used);

    for (const mode of [0o701, 0o710, 0o755, 0o777]) {
      chmodSync(box.root, mode);
      expect({ mode, ...(await box.run(["--no-install", "tool"])) }).toMatchObject({ mode, ...notUsed });
    }

    // A link to a private directory of this user.
    chmodSync(box.root, 0o700);
    renameSync(box.root, box.root + "-elsewhere");
    symlinkSync(box.root + "-elsewhere", box.root);
    expect(await box.run(["--no-install", "tool"])).toMatchObject(notUsed);

    // A private directory of another user, which only root can make.
    if (uid === 0) {
      rmSync(box.root);
      renameSync(box.root + "-elsewhere", box.root);
      expect(await box.run(["--no-install", "tool"])).toMatchObject(used);
      chownSync(box.root, 65534, 65534);
      expect(await box.run(["--no-install", "tool"])).toMatchObject(notUsed);
    }
  });

  it.concurrent("is in the temp directory, with a warning, while there is no install cache", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    const env = { ...box.env, HOME: undefined, USERPROFILE: undefined };
    const root = join(box.tmp, `.bunx-${uid}`);

    const first = await box.run(["tool"], { env });
    expect(first.stderr).toContain("warn: no usable private cache directory, installing into shared temp directory");
    expect(first).toMatchObject({ stdout: ran, exitCode: 0 });
    expect(statSync(root).mode & 0o777).toBe(0o700);
    expect(readdirSync(root).sort()).toEqual(["tool@latest", "tool@latest.lock"]);
    // It isn't in the project's `node_modules/.bun-cache`, which is where `bun install` puts its cache in that case.
    expect(readdirSync(box.cwd)).toEqual([]);

    expect(await box.run(["tool"], { env })).toMatchObject({ stdout: ran, stderr: "", exitCode: 0, requests: [] });

    // The next run that installs takes the install cache, now that there is one.
    const withHome = await box.run(["tool@latest"]);
    expect(withHome.stderr).not.toContain("warn:");
    expect(withHome).toMatchObject({ stdout: ran, exitCode: 0 });
    expect(readdirSync(box.root).sort()).toEqual(["tool@latest", "tool@latest.lock"]);
  });

  it.concurrent("falls back to the temp directory when the home directory isn't writable", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    using unprivileged = unprivilegedSpawnOptions(box.dir);
    chmodSync(box.home, 0o555);

    const first = await box.run(["tool"], unprivileged);
    expect(first.stderr).toContain("warn: no usable private cache directory, installing into shared temp directory");
    expect(first).toMatchObject({ stdout: ran, exitCode: 0 });
    expect(bunxEntries(box.tmp)).toContain(`.bunx-${unprivileged.uid ?? uid}`);

    // The second run finds what the first run installed.
    expect(await box.run(["tool"], unprivileged)).toMatchObject({
      stdout: ran,
      stderr: "",
      exitCode: 0,
      requests: [],
    });
  });

  // Node.js refuses to import a module whose real path contains a backslash.
  it.concurrent.each([
    ["HOME", (dir: string) => ({ HOME: dir })],
    ["XDG_CACHE_HOME", (dir: string) => ({ XDG_CACHE_HOME: dir })],
    ["BUN_INSTALL", (dir: string) => ({ BUN_INSTALL: dir })],
    ["BUN_INSTALL_CACHE_DIR", (dir: string) => ({ BUN_INSTALL_CACHE_DIR: dir })],
    ["TMPDIR", (dir: string) => ({ HOME: undefined, USERPROFILE: undefined, TMPDIR: dir, BUN_TMPDIR: dir })],
  ])("a backslash separates in %s", async (_, variables) => {
    using registry = await localRegistry({
      name: "tool",
      version: "1.0.0",
      bin: { tool: "cli.mjs" },
      files: { "cli.mjs": `#!/usr/bin/env node\nconsole.log("module ran");\n` },
    });
    using box = sandbox(registry, { cwd: { "package.json": "{}" }, home: { "DOMAIN\\user": {} } });
    const env = { ...box.env, ...variables(join(box.home, "DOMAIN\\user")) };

    expect(await box.run(["tool"], { env })).toMatchObject({ stdout: "module ran\n", exitCode: 0 });
    expect(bunxEntries(join(box.home, "DOMAIN", "user"))).not.toEqual([]);
    expect(bunxEntries(box.tmp)).toEqual([]);

    const cleared = await box.run(["cache", "rm"], { bunx: [bunExe(), "pm"], env });
    expect(cleared.stdout).toContain("Cleared 1 cached 'bunx' packages");
    expect(bunxEntries(box.home)).toEqual([]);
    expect(cleared.exitCode).toBe(0);
  });

  it.concurrent(
    "falls back to the temp directory when HOME has a backslash and its parent isn't writable",
    async () => {
      using registry = await localRegistry({
        name: "tool",
        version: "1.0.0",
        bin: { tool: "cli.mjs" },
        files: { "cli.mjs": `#!/usr/bin/env node\nconsole.log("module ran");\n` },
      });
      using box = sandbox(registry, { home: { "DOMAIN\\user": {} } });
      using unprivileged = unprivilegedSpawnOptions(box.dir);
      chmodSync(box.home, 0o555);

      const env = { ...box.env, HOME: join(box.home, "DOMAIN\\user") };
      const result = await box.run(["tool"], { env, ...unprivileged });
      chmodSync(box.home, 0o755);
      expect(result.stderr).toContain("warn: no usable private cache directory, installing into shared temp directory");
      expect(result).toMatchObject({ stdout: "module ran\n", exitCode: 0 });
    },
  );

  it.concurrent("bun pm cache rm deletes nothing where it refuses to clear", async () => {
    using box = sandbox(undefined, {
      cwd: { "package.json": "{}" },
      home: { "DOMAIN\\user": {}, [`DOMAIN/user/.bunx-${uid}`]: { "tool@latest": {} } },
    });
    const HOME = join(box.home, "DOMAIN\\user");

    const env = { ...box.env, HOME, BUN_INSTALL_CACHE_DIR: HOME };
    const result = await box.run(["cache", "rm"], { bunx: [bunExe(), "pm"], env });
    expect(result.stderr).toContain("refusing to clear");
    expect(readdirSync(join(box.home, "DOMAIN", "user", `.bunx-${uid}`))).toEqual(["tool@latest"]);
    expect(result.exitCode).toBe(1);
  });

  // The install that bunx spawns runs in the tree, and is told which directory that is.
  it.concurrent("a relative temp directory works like an absolute one", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    const tmp = "../tmp";
    const env = {
      ...box.env,
      HOME: undefined,
      USERPROFILE: undefined,
      TMPDIR: tmp,
      TMP: tmp,
      TEMP: tmp,
      BUN_TMPDIR: tmp,
    };

    expect(await box.run(["tool"], { env })).toMatchObject({ stdout: ran, exitCode: 0 });
    age(join(box.tmp, `.bunx-${uid}`, "tool@latest"));
    registry.down.set("/tool", 503);
    expect(await box.run(["tool"], { env })).toMatchObject({ stdout: ran, exitCode: 0, requests: ["/tool"] });
  });

  it.concurrent("refuses to install when no root can be made private", async () => {
    using registry = await localRegistry(...toolWithDep());
    // Any user can put this into a shared temp directory.
    using box = sandbox(registry, { tmp: { [`.bunx-${uid}`]: {} } });
    chmodSync(join(box.tmp, `.bunx-${uid}`), 0o777);

    const result = await box.run(["tool"], { env: { ...box.env, HOME: undefined, USERPROFILE: undefined } });
    expect(result.stderr).toContain(
      "error: failed to create private cache directory. Set BUN_INSTALL_CACHE_DIR to a directory you own.",
    );
    expect(result).toMatchObject({ stdout: "", exitCode: 1, requests: [] });
    expect(readdirSync(join(box.tmp, `.bunx-${uid}`))).toEqual([]);
  });

  it.concurrent("a version with .. in it can't escape the root", async () => {
    using registry = await localRegistry();
    using box = sandbox(registry);

    // The folder does not exist: what counts is where bunx tried to install it.
    expect((await box.run(["tool@../../escaped"])).exitCode).not.toBe(0);
    expect(readdirSync(box.cache)).not.toContain("escaped");
    expect(readdirSync(box.root).sort()).toEqual([
      expect.stringMatching(/^tool@\w+@\d+$/),
      expect.stringMatching(/^tool@\w+@\d+\.lock$/),
    ]);
  });

  it.concurrent("bun pm cache rm deletes and counts every layout", async () => {
    const tree = { node_modules: { ".bin": { tool: "" } } };
    using box = sandbox(undefined, {
      cwd: { "package.json": "{}" },
      home: {
        [`.bun/install/cache/.bunx-${uid}`]: {
          "tool@latest": tree,
          "tool@latest.lock": "",
          "tool@latest+min-age=864000": tree,
          "tool@latest+trust": tree,
          // The packages of one scope count as one, as they always did.
          "@scope": { "a@latest": tree, "a@latest.lock": "", "b@1.0.0": tree },
        },
      },
      tmp: {
        [`.bunx-${uid}`]: { "tool@latest+min-age=5": tree, "tool@latest+min-age=5.lock": "" },
        // This is what older versions wrote.
        [`bunx-${uid}-tool@latest`]: tree,
        [`bunx-${uid + 1}-theirs@latest`]: tree,
      },
    });

    const result = await box.run(["cache", "rm"], { bunx: [bunExe(), "pm"] });
    expect(result.stdout).toContain("Cleared 6 cached 'bunx' packages");
    expect(result.exitCode).toBe(0);
    expect(existsSync(box.root)).toBe(false);
    expect(readdirSync(box.tmp)).toEqual([`bunx-${uid + 1}-theirs@latest`]);
  });
});

describe("a cached tree", () => {
  const ran = "tool 1.1.0 with dep 1.0.0\n";

  it.concurrent("a warm dist-tag run asks the registry and links nothing again", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    expect(await box.run(["tool@latest"])).toMatchObject({ stdout: ran, exitCode: 0 });

    const markers = plantMarkers(box.tree("tool@latest"), "tool", "dep");
    expect(await box.run(["tool@latest"])).toMatchObject({ stdout: ran, exitCode: 0, requests: ["/tool"] });
    expect(markers()).toEqual([true, true]);
  });

  it.concurrent("a dist-tag run follows the tag when it moves", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    for (const version of ["1.0.0", "1.1.0", "1.0.0"]) {
      registry.tagLatest("tool", version);
      expect(await box.run(["tool@latest"])).toMatchObject({
        stdout: `tool ${version} with dep 1.0.0\n`,
        exitCode: 0,
      });
    }
  });

  it.concurrent("a day-old tree is refreshed exactly once", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0, requests: [] });

    // The installed files are hard links into the install cache where the file system has them:
    // an install does not renew their age.
    age(box.tree("tool@latest"));

    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0, requests: ["/tool", "/dep"] });
    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0, requests: [] });
    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0, requests: [] });
  });

  /** `version` of `dep` and of `tool`, whose bin needs any `dep` of the same major version. */
  const release = (version: string): FixturePackage[] => [
    { name: "dep", version, files: { "index.js": `module.exports = "dep ${version}";\n` } },
    {
      name: "tool",
      version,
      bin: { tool: "cli.js" },
      dependencies: { dep: `^${parseInt(version)}` },
      files: { "cli.js": `#!/usr/bin/env node\nconsole.log("tool ${version} with " + require("dep"));\n` },
    },
  ];

  it.concurrent.each(["tool", "tool@latest", "tool@1", "tool@^1"])(
    "refreshing a day-old tree of bunx %s picks up what was published since",
    async spec => {
      using before = await localRegistry(...release("1.0.0"));
      using since = await localRegistry(...release("1.0.0"), ...release("1.0.1"));
      using box = sandbox(before);
      expect(await box.run([spec])).toMatchObject({ stdout: "tool 1.0.0 with dep 1.0.0\n", exitCode: 0 });
      age(box.tree(spec.includes("@") ? spec : "tool@latest"));

      const env = { ...box.env, npm_config_registry: since.url };
      expect(await box.run([spec], { env })).toMatchObject({ stdout: "tool 1.0.1 with dep 1.0.1\n", exitCode: 0 });
    },
  );

  it.concurrent("a dist-tag run doesn't delay the refresh of the dependencies", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    expect(await box.run(["tool@latest"])).toMatchObject({ stdout: ran, exitCode: 0 });
    age(box.tree("tool@latest"), 23);

    expect(await box.run(["tool@latest"])).toMatchObject({ stdout: ran, exitCode: 0, requests: ["/tool"] });
    const hoursOld = (Date.now() - statSync(join(box.tree("tool@latest"), "package.json")).mtimeMs) / (60 * 60 * 1000);
    expect(hoursOld).toBeGreaterThan(22);
  });

  // The registry responded, so the run fails. It hasn't touched the tree that the other spelling runs.
  it.concurrent.each([401, 403, 404])(
    "a dist-tag run that gets a %d leaves the tree as good as it was",
    async status => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);
      expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });

      registry.down.set("/tool", status);
      expect(await box.run(["tool@latest"])).toMatchObject({ stdout: "", exitCode: 1 });
      expect(await box.run(["tool"])).toMatchObject({ stdout: ran, stderr: "", exitCode: 0, requests: [] });
    },
  );

  it.concurrent.each(["/tool/-/tool-2.0.0.tgz", "/dep/-/dep-2.0.0.tgz"])(
    "a newer version that cannot be downloaded whole leaves the tree as good as it was: 404 for %s",
    async path => {
      using registry = await localRegistry(...release("1.0.0"), ...release("2.0.0"));
      using box = sandbox(registry);
      registry.tagLatest("tool", "1.0.0");
      expect(await box.run(["tool"])).toMatchObject({ stdout: "tool 1.0.0 with dep 1.0.0\n", exitCode: 0 });
      const markers = plantMarkers(box.tree("tool@latest"), "tool", "dep");

      registry.tagLatest("tool", "2.0.0");
      registry.down.set(path, 404);
      expect(await box.run(["tool@latest"])).toMatchObject({ stdout: "", exitCode: 1 });
      expect(markers()).toEqual([true, true]);
      expect(await box.run(["tool"])).toMatchObject({
        stdout: "tool 1.0.0 with dep 1.0.0\n",
        stderr: "",
        exitCode: 0,
        requests: [],
      });
    },
  );

  it.concurrent("a run that needs nothing from the registry does not wait for one that asks it", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });

    const manifest = registry.hold("/tool");
    const asking = box.run(["tool@latest"]);
    await manifest.arrived;
    const running = box.run(["tool"]);
    // Only so that a run that does wait fails the test instead of hanging it.
    const deadline = Promise.withResolvers<string>();
    const timer = setTimeout(deadline.resolve, 30_000, "waited for the other run");
    const first = await Promise.race([running, deadline.promise]);
    clearTimeout(timer);
    manifest.release();

    expect(first).toMatchObject({ stdout: ran, stderr: "", exitCode: 0 });
    expect([await running, await asking]).toMatchObject([
      { stdout: ran, exitCode: 0 },
      { stdout: ran, exitCode: 0 },
    ]);
  });

  it.concurrent("--no-install runs what a run with a dist-tag installed", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    expect(await box.run(["tool@latest"])).toMatchObject({ stdout: ran, exitCode: 0 });
    expect(await box.run(["--no-install", "tool@latest"])).toMatchObject({
      stdout: ran,
      stderr: "",
      exitCode: 0,
      requests: [],
    });
  });

  it.concurrent("the bins of the tree are not on the PATH of a bin of the project", async () => {
    const callsHelper = (version: string) =>
      `console.log("tool ${version} calls " + require("child_process").execSync("helper", { encoding: "utf8" }).trim());`;
    using registry = await localRegistry(fixturePackage("helper", "1.0.0", "helper"), {
      name: "tool",
      version: "1.0.0",
      bin: { tool: "cli.js" },
      dependencies: { helper: "1.0.0" },
      files: { "cli.js": `#!/usr/bin/env node\n${callsHelper("1.0.0")}\n` },
    });
    using box = sandbox(registry);
    expect(await box.run(["tool"])).toMatchObject({ stdout: "tool 1.0.0 calls helper 1.0.0\n", exitCode: 0 });

    addLocalBin(box.cwd, "tool", callsHelper("2.0.0"));
    addLocalBin(box.cwd, "helper", `console.log("helper 2.0.0");`);
    expect(await box.run(["tool"])).toMatchObject({ stdout: "tool 2.0.0 calls helper 2.0.0\n", exitCode: 0 });
  });

  it.concurrent("without a version, a deprecated latest is skipped, like in bun add", async () => {
    using registry = await localRegistry(fixturePackage("tool", "2.0.0", "tool"), {
      ...fixturePackage("tool", "2.1.0", "tool"),
      deprecated: "use 2.0.0",
    });
    using box = sandbox(registry);
    expect(await box.run(["tool"])).toMatchObject({ stdout: "tool 2.0.0\n", exitCode: 0 });
    expect(await box.run(["tool@latest"])).toMatchObject({ stdout: "tool 2.1.0\n", exitCode: 0 });
  });

  // An install without --force keeps every package whose package.json has the right name and version.
  describe.each(["tool", "tool@latest"])("bunx %s", spec => {
    it.concurrent("finishes an install that was killed", async () => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);
      expect(await box.run([spec])).toMatchObject({ stdout: ran, exitCode: 0 });

      // bunx writes this before it installs, and `bun add` replaces it once everything is linked.
      writeFileSync(join(box.tree("tool@latest"), "package.json"), "{}\n");
      rmSync(join(box.tree("tool@latest"), "node_modules", "dep", "index.js"));

      expect(await box.run([spec])).toMatchObject({ stdout: ran, exitCode: 0 });
    });

    it.concurrent("repairs a damaged tree when it refreshes it", async () => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);
      expect(await box.run([spec])).toMatchObject({ stdout: ran, exitCode: 0 });

      rmSync(join(box.tree("tool@latest"), "node_modules", "dep", "index.js"));
      age(box.tree("tool@latest"));

      expect(await box.run([spec])).toMatchObject({ stdout: ran, exitCode: 0 });
    });

    // On Windows the entry in .bin is a shim that exists on its own.
    it.concurrent.skipIf(isWindows)("relinks a tree whose bin file is missing", async () => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);
      expect(await box.run([spec])).toMatchObject({ stdout: ran, exitCode: 0 });

      rmSync(join(box.tree("tool@latest"), "node_modules", "tool", "cli.js"));

      expect(await box.run([spec])).toMatchObject({ stdout: ran, exitCode: 0, requests: ["/tool"] });
    });
  });

  it.concurrent("--no-install uses a day-old tree, with a warning, and doesn't change it", async () => {
    // One bin is named after its package, the other is found through the installed package.json.
    using registry = await localRegistry(...toolWithDep(), ...uglifyJs());
    using box = sandbox(registry);
    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
    expect(await box.run(["uglify-js"])).toMatchObject({ stdout: "uglifyjs 3.19.3\n", exitCode: 0 });
    age(box.tree("tool@latest"));
    age(box.tree("uglify-js@latest"));

    expect(await box.run(["--no-install", "tool"])).toMatchObject({
      stdout: ran,
      stderr: expect.stringContaining("warn: Using a stale installation of tool because --no-install was passed."),
      exitCode: 0,
      requests: [],
    });
    expect(await box.run(["--no-install", "uglify-js"])).toMatchObject({
      stdout: "uglifyjs 3.19.3\n",
      stderr: expect.stringContaining("warn: Using a stale installation of uglify-js because --no-install was passed."),
      exitCode: 0,
      requests: [],
    });
  });

  // With it, a tool that runs `bunx add` gets `bun add`, and its own `bun install` finds no workspace root.
  it.concurrent("the tool does not inherit the markers of the install bunx spawns", async () => {
    using registry = await localRegistry(
      fixturePackage(
        "env-probe",
        "1.0.0",
        "env-probe",
        `#!/usr/bin/env node\nconsole.log(Object.keys(process.env).filter(key => key.startsWith("BUN_INTERNAL_BUNX_")));\n`,
      ),
    );
    using box = sandbox(registry);
    expect(await box.run(["env-probe"])).toMatchObject({ stdout: "[]\n", exitCode: 0 });
  });

  describe("the settings that bunx passes to the install it spawns only apply to that install", () => {
    const files = {
      "package.json": `{ "name": "root",   "workspaces": ["packages/*"] }`,
      "packages/member/package.json": `{ "name": "member",   "dependencies": { "dep": "1.0.0" } }`,
    };
    /** After `bun install` in the member. */
    const installedLikeAnyOther = async (project: string) => {
      const found: Record<string, string | boolean> = {};
      for (const file in files) found[file] = await Bun.file(join(project, file)).text();
      for (const file of ["bun.lock", "packages/member/bun.lock"]) found[file] = existsSync(join(project, file));
      expect(found).toEqual({ ...files, "bun.lock": true, "packages/member/bun.lock": false });
    };

    it.concurrent("a script of the package that runs bun install in a project", async () => {
      using registry = await localRegistry(
        { name: "dep", version: "1.0.0", files: { "index.js": "" } },
        {
          name: "tool",
          version: "1.0.0",
          bin: { tool: "cli.js" },
          scripts: { postinstall: "node postinstall.js" },
          files: {
            "cli.js": `#!/usr/bin/env node\nconsole.log("the script saw", require("./saw.json"));\n`,
            "postinstall.js": `
const saw = Object.keys(process.env).filter(key => key.startsWith("BUN_INTERNAL_BUNX_"));
require("fs").writeFileSync("saw.json", JSON.stringify(saw));
require("child_process").execFileSync(process.env.BUN_EXE, ["install"], { cwd: process.env.MEMBER, stdio: "inherit" });
`,
          },
        },
      );
      using box = sandbox(registry, { project: files });
      const project = join(box.dir, "project");

      const env = { ...box.env, BUN_EXE: bunExe(), MEMBER: join(project, "packages", "member") };
      expect(await box.run(["--trust", "tool"], { env })).toMatchObject({ stdout: "the script saw []\n", exitCode: 0 });
      await installedLikeAnyOther(project);
    });

    it.concurrent("bun install in a project with the variable in the environment", async () => {
      using registry = await localRegistry({ name: "dep", version: "1.0.0", files: { "index.js": "" } });
      using box = sandbox(registry, { project: files });
      const project = join(box.dir, "project");

      const result = await box.run(["install"], {
        bunx: [bunExe()],
        cwd: join(project, "packages", "member"),
        // The variable names the folder that `bunx` installs into, which is not this project.
        env: { ...box.env, BUN_INTERNAL_BUNX_INSTALL: box.tmp, BUN_INTERNAL_BUNX_HAS_COPY: "true" },
      });
      expect(result.exitCode).toBe(0);
      await installedLikeAnyOther(project);
    });
  });

  const outcomes = (results: { stdout: string; exitCode: number }[]) =>
    results.map(({ stdout, exitCode }) => ({ stdout, exitCode }));

  it.concurrent("concurrent dist-tag runs on a warm tree link nothing again", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    expect(await box.run(["tool@latest"])).toMatchObject({ stdout: ran, exitCode: 0 });

    const markers = plantMarkers(box.tree("tool@latest"), "tool", "dep");
    const results = await Promise.all(Array.from({ length: 8 }, () => box.run(["tool@latest"])));
    expect(outcomes(results)).toEqual(Array.from({ length: 8 }, () => ({ stdout: ran, exitCode: 0 })));
    expect(markers()).toEqual([true, true]);
  });

  it.concurrent("concurrent runs on a tree that just became stale refresh it once", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
    age(box.tree("tool@latest"));

    const before = registry.requests.length;
    const results = await Promise.all(Array.from({ length: 4 }, () => box.run(["tool"])));
    expect(outcomes(results)).toEqual(Array.from({ length: 4 }, () => ({ stdout: ran, exitCode: 0 })));
    expect(registry.requests.slice(before)).toEqual(["/tool", "/dep"]);
  });

  // The lock is beside the tree, in a directory for the scope that the first run has to create.
  it.concurrent("concurrent first-ever runs of a scoped package install it once", async () => {
    using registry = await localRegistry(fixturePackage("@bunx-fixture/cli", "1.2.3", "scoped-cli"));
    using box = sandbox(registry);

    const results = await Promise.all(Array.from({ length: 4 }, () => box.run(["@bunx-fixture/cli"])));
    expect(outcomes(results)).toEqual(Array.from({ length: 4 }, () => ({ stdout: "scoped-cli 1.2.3\n", exitCode: 0 })));
    expect(registry.requests).toEqual(["/@bunx-fixture%2fcli", "/@bunx-fixture/cli/-/cli-1.2.3.tgz"]);
  });

  describe("when the registry cannot be reached", () => {
    // Nothing listens on port 1.
    const unreachable = "http://localhost:1";

    it.concurrent("a day-old tree is used, with a warning, and isn't changed", async () => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);
      expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
      age(box.tree("tool@latest"));
      const markers = plantMarkers(box.tree("tool@latest"), "tool", "dep");

      const env = { ...box.env, npm_config_registry: unreachable };
      expect(await box.run(["tool"], { env })).toMatchObject({
        stdout: ran,
        stderr: expect.stringContaining("warn: registry unreachable, using cached tool"),
        exitCode: 0,
      });
      expect(markers()).toEqual([true, true]);
      // It counts as a refresh: the next attempt is a day later.
      expect(await box.run(["tool"], { env })).toMatchObject({ stdout: ran, stderr: "", exitCode: 0 });
    });

    it.concurrent("an explicit dist-tag fails, and the tree is still usable", async () => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);
      expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });

      const env = { ...box.env, npm_config_registry: unreachable };
      expect(await box.run(["tool@latest"], { env })).toMatchObject({ stdout: "", exitCode: 1 });
      expect(await box.run(["tool"], { env })).toMatchObject({ stdout: ran, stderr: "", exitCode: 0 });
    });

    it.concurrent("a tree whose install never finished isn't used", async () => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);
      expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
      writeFileSync(join(box.tree("tool@latest"), "package.json"), "{}\n");

      const env = { ...box.env, npm_config_registry: unreachable };
      expect(await box.run(["tool"], { env })).toMatchObject({ stdout: "", exitCode: 1 });
    });

    // The registry responded, so a version that it took down isn't run again.
    it.concurrent("a day-old tree is not used when the registry no longer has the package", async () => {
      using registry = await localRegistry(...toolWithDep());
      using without = await localRegistry();
      using box = sandbox(registry);
      expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
      age(box.tree("tool@latest"));

      const env = { ...box.env, npm_config_registry: without.url };
      expect(await box.run(["tool"], { env })).toMatchObject({
        stdout: "",
        stderr: expect.stringContaining("/tool - 404"),
        exitCode: 1,
      });
    });

    const usesItsTree = expect.stringContaining("warn: registry unreachable, using cached tool");

    // These responses say nothing about the package. There's a tree to run, so bunx doesn't wait for a second attempt.
    it.concurrent.each([500, 502, 503, 504, 429, 408])(
      "a day-old tree is used when the registry answers %d, after one attempt",
      async status => {
        using registry = await localRegistry(...toolWithDep());
        using box = sandbox(registry);
        expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
        age(box.tree("tool@latest"));
        const markers = plantMarkers(box.tree("tool@latest"), "tool", "dep");

        registry.down.set("/tool", status);
        expect(await box.run(["tool"])).toMatchObject({
          stdout: ran,
          stderr: usesItsTree,
          exitCode: 0,
          requests: ["/tool"],
        });
        expect(markers()).toEqual([true, true]);
        expect(await box.run(["tool"])).toMatchObject({ stdout: ran, stderr: "", exitCode: 0, requests: [] });
      },
    );

    it.concurrent("without a tree to run, a 503 is retried", async () => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);
      registry.down.set("/tool", 503);
      expect(await box.run(["tool"])).toMatchObject({
        stdout: "",
        stderr: expect.stringContaining("/tool - 503"),
        exitCode: 1,
        requests: Array(6).fill("/tool"),
      });
    });

    it.concurrent("an explicit dist-tag fails on a 503, and the tree is still usable", async () => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);
      expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });

      registry.down.set("/tool", 503);
      expect(await box.run(["tool@latest"])).toMatchObject({
        stdout: "",
        exitCode: 1,
        requests: Array(6).fill("/tool"),
      });
      expect(await box.run(["tool"])).toMatchObject({ stdout: ran, stderr: "", exitCode: 0, requests: [] });
    });

    it.concurrent.each(["/tool/-/tool-2.0.0.tgz", "/dep", "/dep/-/dep-2.0.0.tgz"])(
      "a day-old tree is used when a newer version cannot be downloaded: 503 for %s",
      async path => {
        const pair = (version: string): FixturePackage[] => [
          { name: "dep", version, files: { "index.js": `module.exports = "dep ${version}";\n` } },
          {
            name: "tool",
            version,
            bin: { tool: "cli.js" },
            dependencies: { dep: version },
            files: { "cli.js": `#!/usr/bin/env node\nconsole.log("tool ${version} with " + require("dep"));\n` },
          },
        ];
        using registry = await localRegistry(...pair("1.0.0"), ...pair("2.0.0"));
        using box = sandbox(registry);
        registry.tagLatest("tool", "1.0.0");
        expect(await box.run(["tool"])).toMatchObject({ stdout: "tool 1.0.0 with dep 1.0.0\n", exitCode: 0 });
        age(box.tree("tool@latest"));
        const markers = plantMarkers(box.tree("tool@latest"), "tool", "dep");

        registry.tagLatest("tool", "2.0.0");
        registry.down.set(path, 503);
        expect(await box.run(["tool"])).toMatchObject({
          stdout: "tool 1.0.0 with dep 1.0.0\n",
          stderr: usesItsTree,
          exitCode: 0,
        });
        expect(markers()).toEqual([true, true]);

        registry.down.clear();
        age(box.tree("tool@latest"));
        expect(await box.run(["tool"])).toMatchObject({ stdout: "tool 2.0.0 with dep 2.0.0\n", exitCode: 0 });
      },
    );

    // Like a mirror that lists a version before it has the file. That says nothing about the version that bunx already
    // has.
    it.concurrent.each([404, 403, 401])(
      "a day-old tree is used when the file of a newer version answers %d",
      async status => {
        using registry = await localRegistry(...release("1.0.0"), ...release("2.0.0"));
        using box = sandbox(registry);
        registry.tagLatest("tool", "1.0.0");
        expect(await box.run(["tool"])).toMatchObject({ stdout: "tool 1.0.0 with dep 1.0.0\n", exitCode: 0 });
        age(box.tree("tool@latest"));

        registry.tagLatest("tool", "2.0.0");
        registry.down.set("/tool/-/tool-2.0.0.tgz", status);
        expect(await box.run(["tool"])).toMatchObject({
          stdout: "tool 1.0.0 with dep 1.0.0\n",
          stderr: usesItsTree,
          exitCode: 0,
        });
      },
    );
  });

  it.concurrent("the bin of a package comes before one of a dependency that is named like the package", async () => {
    using registry = await localRegistry(fixturePackage("lint", "1.0.0", "lint"), {
      ...fixturePackage("@corp/lint", "1.0.0", "corp-lint"),
      dependencies: { lint: "1.0.0" },
    });
    using box = sandbox(registry);
    expect(await box.run(["@corp/lint"])).toMatchObject({ stdout: "corp-lint 1.0.0\n", exitCode: 0 });
    expect(await box.run(["@corp/lint"])).toMatchObject({ stdout: "corp-lint 1.0.0\n", exitCode: 0, requests: [] });
  });

  // The linker skips an entry of `bin` whose value is not the path of a file in the package.
  it.concurrent("the bin of a package is the first entry of `bin` that is linked", async () => {
    using registry = await localRegistry({
      name: "many-bins",
      version: "1.0.0",
      bin: { "not-a-string": 1, "empty": "", "outside": "../../outside.js", "real": "cli.js" } as any,
      files: { "cli.js": echoBin("real 1.0.0") },
    });
    using box = sandbox(registry);
    expect(await box.run(["many-bins"])).toMatchObject({ stdout: "real 1.0.0\n", exitCode: 0 });
    expect(await box.run(["many-bins"])).toMatchObject({ stdout: "real 1.0.0\n", exitCode: 0, requests: [] });
  });

  // Like on a file system without locks.
  it.concurrent.skipIf(isWindows)("runs without the lock when it cannot be taken", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    mkdirSync(box.tree("tool@latest") + ".lock", { recursive: true });
    chmodSync(box.root, 0o700);

    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, exitCode: 0 });
    expect(await box.run(["tool"])).toMatchObject({ stdout: ran, stderr: "", exitCode: 0, requests: [] });
  });
});

// `@scope/name` and `-p <package>` name a package, so bunx looks for the package. With a version it is not the project's.
describe("a package in node_modules", () => {
  it.concurrent("the bin of `@scope/name` is the one from that package", async () => {
    using box = sandbox();
    addLocalPackage(box.cwd, "@corp/cli", "1.0.0", "corp");
    addLocalPackage(box.cwd, "other", "1.0.0", "cli");

    expect(await box.run(["--no-install", "@corp/cli"])).toMatchObject({
      stdout: "corp of @corp/cli 1.0.0\n",
      stderr: "",
      exitCode: 0,
    });
  });

  it.concurrent("with several bins, runs the one named like the package", async () => {
    using box = sandbox();
    addLocalPackage(box.cwd, "@corp/cli", "1.0.0", "cli");
    addLocalBin(box.cwd, "first", `console.log("first");`);
    writeFileSync(
      join(box.cwd, "node_modules", "@corp", "cli", "package.json"),
      JSON.stringify({ name: "@corp/cli", version: "1.0.0", bin: { first: "first.js", cli: "cli.js" } }),
    );

    expect(await box.run(["--no-install", "@corp/cli"])).toMatchObject({
      stdout: "cli of @corp/cli 1.0.0\n",
      stderr: "",
      exitCode: 0,
    });
  });

  it.concurrent.skipIf(isWindows)("a command in node_modules/.bin that cannot run is not downloaded", async () => {
    using registry = await localRegistry(fixturePackage("gen", "1.0.0", "gen"));
    using box = sandbox(registry);
    addLocalBin(box.cwd, "gen", `console.log("mine");`);
    chmodSync(join(box.cwd, "node_modules", ".bin", "gen"), 0o644);

    expect(await box.run(["gen"])).toMatchObject({
      stdout: "",
      stderr: expect.stringMatching(/^error: .*\/node_modules\/\.bin\/gen is not executable\n$/),
      exitCode: 126,
    });
    expect(registry.requests).toEqual([]);
  });

  // The project has the package, so bunx runs that copy or says why it cannot. It does not download another one.
  describe.skipIf(isWindows)("a bin that cannot run", () => {
    type Entry = "linked" | "removed" | "dangling" | "no .bin";
    /** Takes the execute bit from the bin of `name`, and puts its entry in node_modules/.bin into the state `entry`. */
    function takeExecuteBit(cwd: string, name: string, bin: string, entry: Entry) {
      const bins = join(cwd, "node_modules", ".bin");
      chmodSync(join(cwd, "node_modules", name, "cli.js"), 0o644);
      if (entry === "no .bin") rmSync(bins, { recursive: true });
      else if (entry !== "linked") rmSync(join(bins, bin));
      if (entry === "dangling") symlinkSync("gone", join(bins, bin));
    }
    const notExecutable = (file: string) =>
      expect.stringMatching(new RegExp(`^error: .*/${file} is not executable\n$`));
    const notFound = (name: string, file: string, note: string) =>
      expect.stringMatching(
        new RegExp(
          `^ENOENT: No such file or directory: could not find the bin of ${name}: ".*/${file}" \\(realpath\\)\nnote: ${note}\n$`,
        ),
      );
    const reinstall = (name: string) =>
      `run 'bun install --force', or 'bun pm trust ${name}' and 'bun install' if an install script writes the bin`;

    // `named`: the file in the message. With an entry of the typed name in .bin, it is that entry.
    it.concurrent.each<[string[], string, string, Entry, string]>([
      [["mytool"], "mytool", "mytool", "removed", "node_modules/mytool/cli\\.js"],
      [["mytool"], "mytool", "mytool", "dangling", "node_modules/mytool/cli\\.js"],
      [["mytool"], "mytool", "mytool", "no .bin", "node_modules/mytool/cli\\.js"],
      [["mytool"], "mytool", "mytool", "linked", "node_modules/\\.bin/mytool"],
      [["compiler"], "compiler", "cc-tool", "linked", "node_modules/compiler/cli\\.js"],
      [["compiler"], "compiler", "cc-tool", "removed", "node_modules/compiler/cli\\.js"],
      [["cc-tool"], "compiler", "cc-tool", "linked", "node_modules/\\.bin/cc-tool"],
      [["@corp/mytool"], "@corp/mytool", "mytool", "linked", "node_modules/@corp/mytool/cli\\.js"],
      [["-p", "compiler", "cc-tool"], "compiler", "cc-tool", "linked", "node_modules/compiler/cli\\.js"],
      [["--package=compiler", "cc-tool"], "compiler", "cc-tool", "linked", "node_modules/compiler/cli\\.js"],
      [["--no-install", "@corp/mytool"], "@corp/mytool", "mytool", "linked", "node_modules/@corp/mytool/cli\\.js"],
      [["tsc"], "typescript", "tsc", "removed", "node_modules/typescript/cli\\.js"],
      [["tsc"], "typescript", "tsc", "linked", "node_modules/\\.bin/tsc"],
    ])("bunx %j with %s in the project (bin %s, .bin entry %s)", async (args, name, bin, entry, named) => {
      using registry = await localRegistry(fixturePackage(name, "9.9.9", bin), fixturePackage(bin, "9.9.9", bin));
      using box = sandbox(registry);
      addLocalPackage(box.cwd, name, "1.0.0", bin);
      takeExecuteBit(box.cwd, name, bin, entry);

      expect(await box.run(args, { env: { ...box.env, PATH: pathWithout(bin, box.env.PATH) } })).toEqual({
        stdout: "",
        stderr: notExecutable(named),
        exitCode: 126,
        requests: [],
      });
    });

    it.concurrent("bun create <template> with create-<template> in the project", async () => {
      using registry = await localRegistry(fixturePackage("create-thing", "9.9.9", "create-thing"));
      using box = sandbox(registry);
      addLocalPackage(box.cwd, "create-thing", "1.0.0", "create-thing");
      takeExecuteBit(box.cwd, "create-thing", "create-thing", "removed");

      expect(await box.run(["thing"], { bunx: [bunExe(), "create"] })).toEqual({
        stdout: "",
        stderr: notExecutable("node_modules/create-thing/cli\\.js"),
        exitCode: 126,
        requests: [],
      });
    });

    // bun does not link the bins of a bundled dependency.
    it.concurrent("the bin of a bundled dependency, from the package that bundles it", async () => {
      using registry = await localRegistry(fixturePackage("inner", "9.9.9", "inner"));
      using box = sandbox(registry);
      const outer = join(box.cwd, "node_modules", "outer");
      mkdirSync(outer, { recursive: true });
      writeFileSync(join(outer, "package.json"), JSON.stringify({ name: "outer", version: "1.0.0" }));
      addLocalPackage(outer, "inner", "1.0.0", "inner");
      takeExecuteBit(outer, "inner", "inner", "no .bin");

      expect(await box.run(["inner"], { cwd: outer })).toEqual({
        stdout: "",
        stderr: notExecutable("node_modules/outer/node_modules/inner/cli\\.js"),
        exitCode: 126,
        requests: [],
      });
    });

    it.concurrent.each([[["mytool"]], [["--no-install", "mytool"]], [["-p", "mytool", "mytool"]]])(
      "bunx %j when the file of the bin is missing",
      async args => {
        using registry = await localRegistry(fixturePackage("mytool", "9.9.9", "mytool"));
        using box = sandbox(registry);
        addLocalPackage(box.cwd, "mytool", "1.0.0", "mytool");
        rmSync(join(box.cwd, "node_modules", "mytool", "cli.js"));

        expect(await box.run(args)).toEqual({
          stdout: "",
          stderr: notFound("mytool", "node_modules/mytool/cli\\.js", reinstall("mytool")),
          exitCode: 1,
          requests: [],
        });
      },
    );

    // A file that leads out of its package is not taken for the bin of the package.
    it.concurrent.each([
      ["0644", 0o644],
      ["0755", 0o755],
    ])("a bin that links out of its package, mode %s", async (_, mode) => {
      using box = sandbox(undefined, { elsewhere: { "cli.js": echoBin("elsewhere") } });
      addLocalPackage(box.cwd, "@corp/mytool", "1.0.0", "mytool");
      rmSync(join(box.cwd, "node_modules", ".bin", "mytool"));
      const cli = join(box.cwd, "node_modules", "@corp", "mytool", "cli.js");
      rmSync(cli);
      chmodSync(join(box.dir, "elsewhere", "cli.js"), mode);
      symlinkSync(join(box.dir, "elsewhere", "cli.js"), cli);

      expect(await box.run(["--no-install", "@corp/mytool"])).toMatchObject({
        stdout: "",
        stderr: expect.stringContaining("Could not find an existing 'mytool' binary to run."),
        exitCode: 1,
      });
    });

    it.concurrent("the bin of a workspace package, before and after the build that writes it", async () => {
      using registry = await localRegistry(fixturePackage("mycli", "9.9.9", "mycli"));
      using box = sandbox(registry, {
        cwd: {
          "package.json": JSON.stringify({
            name: "root",
            workspaces: ["packages/*"],
            dependencies: { mycli: "workspace:*" },
          }),
          "packages/mycli/package.json": JSON.stringify({
            name: "mycli",
            version: "1.0.0",
            bin: { mycli: "dist/cli.js" },
          }),
        },
      });
      const install = () => box.run([], { bunx: [bunExe(), "install"] });
      expect(await install()).toMatchObject({ exitCode: 0 });

      for (const args of [["mycli"], ["--no-install", "mycli"]]) {
        expect(await box.run(args)).toEqual({
          stdout: "",
          stderr: notFound(
            "mycli",
            "node_modules/mycli/dist/cli\\.js",
            "mycli is a package of this project, and its bin is not built",
          ),
          exitCode: 1,
          requests: [],
        });
      }

      const cli = join(box.cwd, "packages", "mycli", "dist", "cli.js");
      mkdirSync(dirname(cli));
      writeFileSync(cli, echoBin("mycli of the workspace"));
      expect(await box.run(["mycli"])).toEqual({
        stdout: "",
        stderr: notExecutable("node_modules/mycli/dist/cli\\.js"),
        exitCode: 126,
        requests: [],
      });

      // The install links the bin that is there now.
      expect(await install()).toMatchObject({ exitCode: 0 });
      expect(await box.run(["mycli", "arg"])).toEqual({
        stdout: "mycli of the workspace arg\n",
        stderr: "",
        exitCode: 0,
        requests: [],
      });
    });

    // A node_modules folder above the project does not make a package of the project an installed one.
    it.concurrent("the bin of a workspace package that is not built, in a project below a node_modules", async () => {
      using box = sandbox(undefined, {
        cwd: {
          node_modules: {
            parent: {
              "package.json": JSON.stringify({ name: "parent", workspaces: ["packages/*"] }),
              packages: {
                mycli: {
                  "package.json": JSON.stringify({ name: "mycli", version: "1.0.0", bin: { mycli: "dist/cli.js" } }),
                },
              },
              node_modules: {},
            },
          },
        },
      });
      const project = join(box.cwd, "node_modules", "parent");
      symlinkSync(join("..", "packages", "mycli"), join(project, "node_modules", "mycli"));

      expect(await box.run(["--no-install", "mycli"], { cwd: project })).toEqual({
        stdout: "",
        stderr: notFound(
          "mycli",
          "node_modules/mycli/dist/cli\\.js",
          "mycli is a package of this project, and its bin is not built",
        ),
        exitCode: 1,
        requests: [],
      });
    });

    it.concurrent("a root postinstall that calls the bin of a workspace package before its build", async () => {
      using registry = await localRegistry(fixturePackage("mycli", "9.9.9", "mycli"));
      using box = sandbox(registry, {
        cwd: {
          "package.json": JSON.stringify({
            name: "root",
            workspaces: ["packages/*"],
            dependencies: { mycli: "workspace:*" },
            scripts: { postinstall: `"${bunExe()}" x mycli` },
          }),
          "packages/mycli/package.json": JSON.stringify({
            name: "mycli",
            version: "1.0.0",
            bin: { mycli: "dist/cli.js" },
          }),
        },
      });

      expect(await box.run([], { bunx: [bunExe(), "install"] })).toMatchObject({
        stderr: expect.stringContaining("could not find the bin of mycli"),
        exitCode: 1,
        requests: [],
      });
    });

    // bun does not run the install script of a package that is not trusted.
    it.concurrent("a bin that the install script of its package writes", async () => {
      using registry = await localRegistry({
        name: "gen",
        version: "1.0.0",
        bin: { gen: "cli.js" },
        scripts: { postinstall: "node build.js" },
        files: { "build.js": `require("fs").writeFileSync("cli.js", ${JSON.stringify(echoBin("gen built"))});\n` },
      });
      using box = sandbox(registry, {
        cwd: { "package.json": JSON.stringify({ name: "app", dependencies: { gen: "1.0.0" } }) },
      });
      const bun = (...args: string[]) => box.run(args, { bunx: [bunExe()] });
      expect(await bun("install")).toMatchObject({ exitCode: 0 });

      expect(await box.run(["gen"])).toEqual({
        stdout: "",
        stderr: notFound("gen", "node_modules/gen/cli\\.js", reinstall("gen")),
        exitCode: 1,
        requests: [],
      });

      expect(await bun("pm", "trust", "gen")).toMatchObject({ exitCode: 0 });
      expect(await bun("install")).toMatchObject({ exitCode: 0 });
      expect(await box.run(["gen", "arg"])).toEqual({
        stdout: "gen built arg\n",
        stderr: "",
        exitCode: 0,
        requests: [],
      });
    });
  });

  // Of two packages with one bin name, one gets the entry in .bin. The install makes the file of the other
  // executable too. On Windows the entry is a shim that does not say whose it is, and bunx starts it.
  it.concurrent.todoIf(isWindows)("after an install, the package that did not get the entry in .bin", async () => {
    using registry = await localRegistry(
      fixturePackage("aaa-first", "1.0.0", "tool"),
      fixturePackage("zzz-last", "1.0.0", "tool", echoBin("zzz-last 1.0.0")),
      fixturePackage("zzz-last", "2.0.0", "tool", echoBin("zzz-last 2.0.0")),
    );
    using box = sandbox(registry, {
      cwd: {
        "package.json": JSON.stringify({
          name: "app",
          dependencies: { "aaa-first": "1.0.0", "zzz-last": "1.0.0" },
          scripts: { postinstall: `"${bunExe()}" x zzz-last from postinstall > postinstall.txt` },
        }),
      },
    });
    expect(await box.run(["--linker=hoisted"], { bunx: [bunExe(), "install"] })).toMatchObject({ exitCode: 0 });
    expect(join(box.cwd, "node_modules", ".bin", "tool")).toBeValidBin(join("..", "aaa-first", "cli.js"));
    expect(await Bun.file(join(box.cwd, "postinstall.txt")).text()).toBe("zzz-last 1.0.0 from postinstall\n");

    expect(await box.run(["zzz-last", "arg"])).toEqual({
      stdout: "zzz-last 1.0.0 arg\n",
      stderr: "",
      exitCode: 0,
      requests: [],
    });
  });

  // The install links the bin of a package into an optional dependency only if the package is in `nativeDependencies`
  // or in the built-in list. This package is in neither, so the entry in .bin is the bin of the dependency itself.
  it.concurrent.todoIf(isWindows).each<[string, Pick<FixturePackage, "os" | "cpu">]>([
    ["for every platform", {}],
    ["with an os and a cpu", anyPlatform],
  ])("after an install, a package whose optional dependency %s got the entry in .bin", async (_, platform) => {
    using registry = await localRegistry(
      { ...fixturePackage("aaa-first", "1.0.0", "tool"), ...platform },
      {
        ...fixturePackage("zzz-last", "1.0.0", "tool", echoBin("zzz-last 1.0.0")),
        optionalDependencies: { "aaa-first": "1.0.0" },
      },
    );
    using box = sandbox(registry, {
      cwd: {
        "package.json": JSON.stringify({ name: "app", dependencies: { "aaa-first": "1.0.0", "zzz-last": "1.0.0" } }),
      },
    });
    expect(await box.run(["--linker=hoisted"], { bunx: [bunExe(), "install"] })).toMatchObject({ exitCode: 0 });
    expect(join(box.cwd, "node_modules", ".bin", "tool")).toBeValidBin(join("..", "aaa-first", "cli.js"));

    expect(await box.run(["zzz-last", "arg"])).toEqual({
      stdout: "zzz-last 1.0.0 arg\n",
      stderr: "",
      exitCode: 0,
      requests: [],
    });

    // The file of the package cannot run. The bin of its own dependency can.
    chmodSync(join(box.cwd, "node_modules", "zzz-last", "cli.js"), 0o644);
    expect(await box.run(["zzz-last", "arg"])).toEqual({
      stdout: "tool 1.0.0 arg\n",
      stderr: "",
      exitCode: 0,
      requests: [],
    });
  });

  // The entry in .bin is below a folder with the name of an optional dependency, which has a package.json. But that
  // folder is above the project, and the entry is the bin of another package.
  it.concurrent.todoIf(isWindows)(
    "after an install, a package that cannot run below a package with the name of its optional dependency",
    async () => {
      using registry = await localRegistry(
        fixturePackage("aaa-first", "1.0.0", "tool"),
        { name: "other-dep", version: "1.0.0", files: { "index.js": "" } },
        { ...fixturePackage("zzz-last", "1.0.0", "tool"), optionalDependencies: { "other-dep": "1.0.0" } },
      );
      const app = { name: "app", dependencies: { "aaa-first": "1.0.0", "zzz-last": "1.0.0" } };
      using box = sandbox(registry, {
        cwd: {
          "other-dep": {
            "package.json": JSON.stringify({ name: "other-dep" }),
            app: { "package.json": JSON.stringify(app) },
          },
        },
      });
      const cwd = join(box.cwd, "other-dep", "app");
      expect(await box.run(["--linker=hoisted"], { bunx: [bunExe(), "install"], cwd })).toMatchObject({ exitCode: 0 });
      expect(join(cwd, "node_modules", ".bin", "tool")).toBeValidBin(join("..", "aaa-first", "cli.js"));

      chmodSync(join(cwd, "node_modules", "zzz-last", "cli.js"), 0o644);
      expect(await box.run(["zzz-last", "arg"], { cwd })).toEqual({
        stdout: "",
        stderr: expect.stringMatching(/^error: .*\/node_modules\/zzz-last\/cli\.js is not executable\n$/),
        exitCode: 126,
        requests: [],
      });
    },
  );

  // `@aaa/first` is not the optional dependency `first`.
  it.concurrent.todoIf(isWindows)(
    "after an install, a package that cannot run, and a scoped package with the name of its optional dependency",
    async () => {
      using registry = await localRegistry(
        fixturePackage("@aaa/first", "1.0.0", "tool"),
        { name: "first", version: "1.0.0", files: { "index.js": "" } },
        { ...fixturePackage("zzz-last", "1.0.0", "tool"), optionalDependencies: { first: "1.0.0" } },
      );
      const app = { name: "app", dependencies: { "@aaa/first": "1.0.0", "zzz-last": "1.0.0" } };
      using box = sandbox(registry, { cwd: { "package.json": JSON.stringify(app) } });
      expect(await box.run(["--linker=hoisted"], { bunx: [bunExe(), "install"] })).toMatchObject({ exitCode: 0 });
      expect(join(box.cwd, "node_modules", ".bin", "tool")).toBeValidBin(join("..", "@aaa", "first", "cli.js"));

      chmodSync(join(box.cwd, "node_modules", "zzz-last", "cli.js"), 0o644);
      expect(await box.run(["zzz-last", "arg"])).toEqual({
        stdout: "",
        stderr: expect.stringMatching(/^error: .*\/node_modules\/zzz-last\/cli\.js is not executable\n$/),
        exitCode: 126,
        requests: [],
      });
    },
  );

  // esbuild is in the built-in list, which `nativeDependencies` replaces.
  it.concurrent.todoIf(isWindows).each([
    [undefined, "esbuild-platform"],
    [[], "esbuild"],
  ])("after an install, esbuild in a project with nativeDependencies %p", async (nativeDependencies, ran) => {
    using registry = await localRegistry(
      { name: "esbuild-platform", version: "1.0.0", ...anyPlatform, files: { "cli.js": echoBin("esbuild-platform") } },
      {
        ...fixturePackage("esbuild", "1.0.0", "esbuild", echoBin("esbuild")),
        optionalDependencies: { "esbuild-platform": "1.0.0" },
      },
    );
    const app = { name: "app", dependencies: { esbuild: "1.0.0" }, nativeDependencies };
    using box = sandbox(registry, { cwd: { "package.json": JSON.stringify(app) } });
    expect(await box.run(["--linker=hoisted"], { bunx: [bunExe(), "install"] })).toMatchObject({ exitCode: 0 });
    expect(join(box.cwd, "node_modules", ".bin", "esbuild")).toBeValidBin(join("..", ran, "cli.js"));

    chmodSync(join(box.cwd, "node_modules", "esbuild", "cli.js"), 0o755);
    expect(await box.run(["-p", "esbuild", "esbuild", "arg"])).toEqual({
      stdout: `${ran} arg\n`,
      stderr: "",
      exitCode: 0,
      requests: [],
    });
  });

  it.concurrent.skipIf(isWindows)("after an install, a native bin with a colon in its name", async () => {
    using registry = await localRegistry(
      { name: "mytool-native", version: "1.0.0", ...anyPlatform, files: { "build:all": echoBin("native") } },
      {
        name: "mytool",
        version: "1.0.0",
        bin: { mytool: "bin/build:all" },
        files: { "bin/build:all": echoBin("stub") },
        optionalDependencies: { "mytool-native": "1.0.0" },
      },
    );
    const app = { name: "app", dependencies: { mytool: "1.0.0" }, nativeDependencies: ["mytool"] };
    using box = sandbox(registry, { cwd: { "package.json": JSON.stringify(app) } });
    expect(await box.run(["--linker=hoisted"], { bunx: [bunExe(), "install"] })).toMatchObject({ exitCode: 0 });
    expect(join(box.cwd, "node_modules", ".bin", "mytool")).toBeValidBin(join("..", "mytool-native", "build:all"));
  });

  // `other-dep` comes before the platform package in the dependencies, and is the name of a folder above the project
  // too. `nativeDependencies` has the name of the package, which is not the name of its folder under an alias.
  it.concurrent.todoIf(isWindows).each([
    ["mytool", "optionalDependencies", "1.0.0"],
    ["my-alias", "optionalDependencies", "npm:mytool@1.0.0"],
    ["mytool", "dependencies", "1.0.0"],
  ])(
    "after an install, the native dependency %s with %s below a folder with the name of one of them",
    async (name, kind, version) => {
      using registry = await localRegistry(
        { name: "other-dep", version: "1.0.0", files: { "index.js": "" } },
        {
          name: "mytool-native",
          version: "1.0.0",
          ...anyPlatform,
          files: { "cli.js": echoBin("mytool-native 1.0.0") },
        },
        {
          ...fixturePackage("mytool", "1.0.0", "mytool-cmd", echoBin("the stub of mytool")),
          [kind]: { "other-dep": "1.0.0", "mytool-native": "1.0.0" },
        },
      );
      const app = { name: "app", dependencies: { [name]: version }, nativeDependencies: ["mytool"] };
      using box = sandbox(registry, { cwd: { "other-dep": { app: { "package.json": JSON.stringify(app) } } } });
      const cwd = join(box.cwd, "other-dep", "app");
      expect(await box.run(["--linker=hoisted"], { bunx: [bunExe(), "install"], cwd })).toMatchObject({ exitCode: 0 });
      expect(join(cwd, "node_modules", ".bin", "mytool-cmd")).toBeValidBin(join("..", "mytool-native", "cli.js"));

      for (const mode of [0o644, 0o755]) {
        chmodSync(join(cwd, "node_modules", name, "cli.js"), mode);
        expect({ mode, ...(await box.run([name, "arg"], { cwd })) }).toEqual({
          mode,
          stdout: "mytool-native 1.0.0 arg\n",
          stderr: "",
          exitCode: 0,
          requests: [],
        });
      }
    },
  );

  // The file is not there when the bins are linked. The install makes it executable after the script.
  it.concurrent.todoIf(isWindows)(
    "after an install, a package without the entry in .bin whose install script writes the bin",
    async () => {
      const gen = (version: string): FixturePackage => ({
        name: "zzz-gen",
        version,
        bin: { tool: "cli.js" },
        scripts: { postinstall: "node build.js" },
        files: {
          "build.js": `require("fs").writeFileSync("cli.js", ${JSON.stringify(echoBin(`zzz-gen ${version}`))});\n`,
        },
      });
      using registry = await localRegistry(fixturePackage("aaa-first", "1.0.0", "tool"), gen("1.0.0"), gen("2.0.0"));
      using box = sandbox(registry, {
        cwd: {
          "package.json": JSON.stringify({
            name: "app",
            dependencies: { "aaa-first": "1.0.0", "zzz-gen": "1.0.0" },
            trustedDependencies: ["zzz-gen"],
          }),
        },
      });
      expect(await box.run(["--linker=hoisted"], { bunx: [bunExe(), "install"] })).toMatchObject({ exitCode: 0 });
      expect(join(box.cwd, "node_modules", ".bin", "tool")).toBeValidBin(join("..", "aaa-first", "cli.js"));

      expect(await box.run(["zzz-gen", "arg"])).toEqual({
        stdout: "zzz-gen 1.0.0 arg\n",
        stderr: "",
        exitCode: 0,
        requests: [],
      });
    },
  );

  it.concurrent.todoIf(isWindows)("after an install, a workspace package whose bin name a dependency has", async () => {
    using registry = await localRegistry(
      fixturePackage("aaa-first", "1.0.0", "tool"),
      fixturePackage("mycli", "9.9.9", "tool"),
    );
    using box = sandbox(registry, {
      cwd: {
        "package.json": JSON.stringify({
          name: "root",
          workspaces: ["packages/*"],
          dependencies: { "aaa-first": "1.0.0", mycli: "workspace:*" },
        }),
        "packages/mycli/package.json": JSON.stringify({ name: "mycli", version: "1.0.0", bin: { tool: "cli.js" } }),
        "packages/mycli/cli.js": echoBin("mycli of the workspace"),
      },
    });
    expect(await box.run([], { bunx: [bunExe(), "install"] })).toMatchObject({ exitCode: 0 });
    expect(join(box.cwd, "node_modules", ".bin", "tool")).toBeValidBin(join("..", "aaa-first", "cli.js"));

    expect(await box.run(["mycli", "arg"])).toEqual({
      stdout: "mycli of the workspace arg\n",
      stderr: "",
      exitCode: 0,
      requests: [],
    });
  });

  it.concurrent("is found from a directory below the project", async () => {
    using box = sandbox(undefined, { cwd: { "package.json": JSON.stringify({ name: "app" }), src: { deep: {} } } });
    addLocalPackage(box.cwd, "@corp/cli", "1.0.0", "corp");

    expect(await box.run(["--no-install", "@corp/cli"], { cwd: join(box.cwd, "src", "deep") })).toMatchObject({
      stdout: "corp of @corp/cli 1.0.0\n",
      stderr: "",
      exitCode: 0,
    });
  });

  it.concurrent.each(["node_modules/.bin", "$PATH"])(
    "-p runs the bin of that package, whatever else of the name is in %s",
    async where => {
      using registry = await localRegistry(fixturePackage("mypkg", "1.0.0", "lint"));
      using box = sandbox(registry, { elsewhere: {} });
      const elsewhere = join(box.dir, "elsewhere");
      addLocalPackage(where === "$PATH" ? elsewhere : box.cwd, "other", "1.0.0", "lint");
      const PATH = [join(elsewhere, "node_modules", ".bin"), box.env.PATH].join(delimiter);

      expect(await box.run(["-p", "mypkg", "lint"], { env: { ...box.env, PATH } })).toMatchObject({
        stdout: "lint 1.0.0\n",
        exitCode: 0,
      });
    },
  );

  // Like npx: any command, which finds the bins of the package before node_modules/.bin and $PATH.
  it.concurrent.each(["node_modules/.bin", "$PATH"])(
    "-p installs the package for a command that is none of its bins, from %s",
    async where => {
      using registry = await localRegistry(fixturePackage("mypkg", "1.0.0", "lint"));
      using box = sandbox(registry, { elsewhere: {} });
      const elsewhere = join(box.dir, "elsewhere");
      addLocalBin(
        where === "$PATH" ? elsewhere : box.cwd,
        "caller",
        `console.log("caller got " + require("child_process").execSync("lint", { encoding: "utf8" }).trim());`,
      );
      const PATH = [join(elsewhere, "node_modules", ".bin"), box.env.PATH].join(delimiter);
      const env = { ...box.env, PATH };

      const ran = { stdout: "caller got lint 1.0.0\n", exitCode: 0 };
      expect(await box.run(["-p", "mypkg", "caller"], { env })).toMatchObject(ran);
      expect(await box.run(["-p", "mypkg", "caller"], { env })).toMatchObject({ ...ran, stderr: "", requests: [] });
      expect(await box.run(["-p", "mypkg", "nowhere"], { env })).toMatchObject({
        stderr: expect.stringContaining("error: Package mypkg does not provide a binary named nowhere"),
        exitCode: 1,
      });
    },
  );

  it.concurrent("-p uses the project's package", async () => {
    using box = sandbox();
    addLocalPackage(box.cwd, "mypkg", "1.0.0", "lint");
    addLocalPackage(box.cwd, "other", "1.0.0", "format");

    for (const [command, stdout] of [
      ["lint", "lint of mypkg 1.0.0\n"],
      // None of its bins.
      ["format", "format of other 1.0.0\n"],
    ]) {
      expect(await box.run(["--no-install", "-p", "mypkg", command])).toMatchObject({
        stdout,
        stderr: "",
        exitCode: 0,
      });
    }
    // Without the package no command is run.
    expect(await box.run(["--no-install", "-p", "absent", "format"])).toMatchObject({ stdout: "", exitCode: 1 });
  });

  it.concurrent.each(["css@3.4.0", "css@3", "css@^3"])(
    "another version than that of bunx %s is passed over",
    async spec => {
      using registry = await localRegistry(fixturePackage("css", "3.4.0", "css"), {
        name: "css",
        version: "4.0.0",
        files: { "index.js": "" },
      });
      using box = sandbox(registry);
      addLocalPackage(box.cwd, "css", "4.0.0");

      expect(await box.run([spec])).toMatchObject({ stdout: "css 3.4.0\n", exitCode: 0 });
    },
  );

  it.concurrent.each([[["css@3.4.0"]], [["css@3"]], [["css@^3"]], [["-p", "css@3.4.0", "css"]]])(
    "bunx %j is not the copy in node_modules, whatever its version",
    async args => {
      using registry = await localRegistry(fixturePackage("css", "3.4.0", "css"));
      using box = sandbox(registry, { cwd: { "package.json": JSON.stringify({ name: "app" }) } });
      addLocalPackage(box.cwd, "css", "3.4.0", "css");

      expect(await box.run(args)).toMatchObject({ stdout: "css 3.4.0\n", exitCode: 0 });
    },
  );

  it.concurrent("is not looked for above the project", async () => {
    using box = sandbox(undefined, { cwd: { project: { "package.json": JSON.stringify({ name: "project" }) } } });
    addLocalPackage(box.cwd, "@corp/cli", "1.0.0", "corp");

    expect(await box.run(["--no-install", "@corp/cli"], { cwd: join(box.cwd, "project") })).toMatchObject({
      stdout: "",
      stderr: expect.stringContaining("Could not find an existing 'cli' binary to run."),
      exitCode: 1,
    });
  });

  it.concurrent.each(["packages/*", "packages\\*"])(
    "is found in the workspace root from a member of %s",
    async entry => {
      using box = sandbox(undefined, {
        cwd: {
          "package.json": JSON.stringify({ name: "root", workspaces: [entry] }),
          "packages/member/package.json": JSON.stringify({ name: "member" }),
        },
      });
      addLocalPackage(box.cwd, "@corp/cli", "1.0.0", "corp");

      expect(await box.run(["--no-install", "@corp/cli"], { cwd: join(box.cwd, "packages", "member") })).toMatchObject({
        stdout: "corp of @corp/cli 1.0.0\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  // Reading an empty package.json ends the process.
  it.concurrent("the other members of the workspace are not read", async () => {
    using box = sandbox(undefined, {
      cwd: {
        "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
        "packages/member/package.json": JSON.stringify({ name: "member" }),
        "packages/other/package.json": "",
      },
    });
    addLocalPackage(box.cwd, "@corp/cli", "1.0.0", "corp");

    expect(await box.run(["--no-install", "@corp/cli"], { cwd: join(box.cwd, "packages", "member") })).toMatchObject({
      stdout: "corp of @corp/cli 1.0.0\n",
      stderr: "",
      exitCode: 0,
    });
  });

  // On Windows the entry is no link, so it does not say whose it is.
  it.concurrent.skipIf(isWindows).each([[["@corp/tool"]], [["-p", "@corp/tool", "tool"]]])(
    "bunx %j runs the bin of that package where another one has the entry in .bin",
    async args => {
      using box = sandbox();
      addLocalPackage(box.cwd, "another", "9.0.0", "tool");
      addLocalPackage(box.cwd, "@corp/tool", "1.0.0", "tool");

      expect(await box.run(["--no-install", ...args])).toMatchObject({
        stdout: "tool of @corp/tool 1.0.0\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  it.concurrent("without a bin and without a version asked for, it is an error", async () => {
    using box = sandbox();
    addLocalPackage(box.cwd, "css", "4.0.0");

    expect(await box.run(["css"])).toMatchObject({
      stdout: "",
      stderr: expect.stringContaining("error: could not determine executable to run for package css"),
      exitCode: 1,
    });
  });
});

it.concurrent("a package without a bin isn't installed again just to report that", async () => {
  // No program in $PATH has this name.
  const name = "bunx-fixture-without-bin";
  using registry = await localRegistry({ name, version: "1.0.0", files: { "index.js": "" } });
  using box = sandbox(registry);
  const error = `error: could not determine executable to run for package ${name}\n`;

  expect(await box.run([name])).toMatchObject({
    stdout: "",
    stderr: expect.stringContaining(error),
    exitCode: 1,
    requests: [`/${name}`, `/${name}/-/${name}-1.0.0.tgz`],
  });
  expect(await box.run([name])).toEqual({ stdout: "", stderr: error, exitCode: 1, requests: [] });
  // The version that the tag points to by now may have one.
  expect(await box.run([`${name}@latest`])).toMatchObject({
    stdout: "",
    stderr: expect.stringContaining(error),
    exitCode: 1,
    requests: [`/${name}`],
  });
});

describe("flags", () => {
  // Skipping a flag made the value of `--flag value` the package that is downloaded and run.
  it.concurrent.each([
    [["--nope"]],
    [["--nope", "hello"]],
    [["--cwdx=sub"]],
    [["-Z", "hello"]],
    [["-w", "hello"]],
    [["--userconfig", "hello"]],
    [["--userconfig=.npmrc"]],
    [["--npmrc-auth-file", "hello"]],
    [["--config.@hello:registry=http://localhost:1"]],
    [["--config.//localhost:1/:_authToken=hello"]],
    [["--trust=true"]],
    [["-"]],
  ])("a flag bunx does not have is an error: %j", async flags => {
    using registry = await localRegistry(fixturePackage("hello", "1.0.0", "hello"), ...toolWithDep());
    using box = sandbox(registry);

    const expected = {
      stdout: "",
      stderr: `error: bunx has no ${flags[0]} flag. Flags for the package go after its name.\n`,
      exitCode: 1,
      requests: [],
    };
    expect(await box.run([...flags, "tool"])).toEqual(expected);
    if (flags.length === 1 && flags[0].startsWith("--")) {
      expect(await box.run(["x", "tool"], { bunx: [bunExe(), ...flags] })).toEqual(expected);
    }
  });

  // `bun run` runs `bun x` where a script says `npx`.
  it.concurrent("the flags of npx and npm are skipped", async () => {
    const flags =
      "--no --quiet -q -n -c -dd --offline --prefer-offline --loglevel=error --registry=http://localhost:1 --yes=true --";
    using box = sandbox(undefined, {
      cwd: { "package.json": JSON.stringify({ scripts: { tool: `npx ${flags} local-tool ${flags}` } }) },
    });
    addLocalBin(box.cwd, "local-tool", `console.log("local", ...process.argv.slice(2));`);
    const expected = { stdout: `local ${flags}\n`, stderr: "", exitCode: 0, requests: [] };

    expect(await box.run([...flags.split(" "), "local-tool", ...flags.split(" ")])).toEqual(expected);
    if (isWindows) return;
    symlinkSync(bunExe(), join(box.dir, isDebug ? "bun-debug" : "bun"));
    const env = { ...box.env, PATH: box.dir + delimiter + box.env.PATH };
    expect(await box.run(["run", "--silent", "tool"], { env, bunx: [bunExe()] })).toEqual(expected);
  });

  it.concurrent.each([[["--loglevel", "hello"]], [["--force", "true"]], [["--node-arg", "--inspect"]], [["-w=hello"]]])(
    "the value of npm's %j is not the package",
    async flags => {
      using registry = await localRegistry(fixturePackage("hello", "1.0.0", "hello"), ...toolWithDep());
      using box = sandbox(registry);

      const { stdout, exitCode, requests } = await box.run([...flags, "tool"]);
      expect(stdout).toBe("tool 1.1.0 with dep 1.0.0\n");
      expect(requests).not.toContain("/hello");
      expect(exitCode).toBe(0);
    },
  );

  it.concurrent.each(["-n", "-c", "-q"])("%s doesn't take the name of the package for its value", async flag => {
    using registry = await localRegistry(fixturePackage("hello", "1.0.0", "hello"));
    using box = sandbox(registry);
    addLocalBin(box.cwd, "local-tool", `console.log("local", ...process.argv.slice(2));`);

    expect(await box.run([flag, "local-tool", "hello"])).toEqual({
      stdout: "local hello\n",
      stderr: "",
      exitCode: 0,
      requests: [],
    });
  });

  it.concurrent.each([[["--registry"]], [["--registry="]], [["--reg="]], [["--config.registry="]]])(
    "%j installs from that registry, into a tree of its own",
    async ([flag]) => {
      using registry = await localRegistry(fixturePackage("hello", "1.0.0", "hello"));
      using other = await localRegistry(fixturePackage("hello", "2.0.0", "hello"));
      using box = sandbox(registry);
      const flags = flag.endsWith("=") ? [flag + other.url] : [flag, other.url];

      expect(await box.run(["hello"])).toMatchObject({ stdout: "hello 1.0.0\n", exitCode: 0 });
      expect(await box.run([...flags, "hello"])).toMatchObject({ stdout: "hello 2.0.0\n", exitCode: 0, requests: [] });
      expect(other.requests).toEqual(["/hello", "/hello/-/hello-2.0.0.tgz"]);
    },
  );

  it.concurrent("--cafile and --ca are for the install", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);

    expect(await box.run(["--cafile", "absent.pem", "tool"])).toEqual({
      stdout: "",
      stderr: expect.stringContaining(`could not find the CA file '${join(realpathSync(box.cwd), "absent.pem")}'`),
      exitCode: 1,
      requests: [],
    });
    expect(await box.run(["--ca=invalid", "tool"])).toEqual({
      stdout: "",
      stderr: expect.stringContaining('the "ca" setting holds no valid certificate'),
      exitCode: 1,
      requests: [],
    });
  });

  it.concurrent("rejects two CA stores, also when there is nothing to install", async () => {
    using box = sandbox();
    addLocalBin(box.cwd, "local-tool", `console.log("local");`);

    expect(await box.run(["--use-openssl-ca", "--use-bundled-ca", "local-tool"])).toEqual({
      stdout: "",
      stderr: "error: choose exactly one of --use-system-ca, --use-openssl-ca, or --use-bundled-ca\n",
      exitCode: 1,
      requests: [],
    });
  });

  it.concurrent.each(["--no", "--no-yes", "--yes=false", "--yes false", "-n", "--offline"])(
    "npm's %s means --no-install",
    async flag => {
      using registry = await localRegistry(...toolWithDep());
      using box = sandbox(registry);

      expect(await box.run([...flag.split(" "), "--", "tool"])).toEqual({
        stdout: "",
        stderr: "error: Could not find an existing 'tool' binary to run. Stopping because --no-install was passed.\n",
        exitCode: 1,
        requests: [],
      });
    },
  );

  it.concurrent("--yes, -y and -- are accepted", async () => {
    using box = sandbox();
    addLocalBin(box.cwd, "local-tool", `console.log("local", ...process.argv.slice(2));`);
    expect(await box.run(["--yes", "-y", "--", "local-tool", "--nope"])).toEqual({
      stdout: "local --nope\n",
      stderr: "",
      exitCode: 0,
      requests: [],
    });
  });

  // BUN_OPTIONS is for every command.
  it.concurrent.skipIf(isWindows)(
    "flags in BUN_OPTIONS that bunx doesn't know are skipped, including their values",
    async () => {
      using registry = await localRegistry();
      using box = sandbox(registry);
      addLocalBin(box.cwd, "local-tool", `console.log("local", ...process.argv.slice(2));`);
      symlinkSync(bunExe(), join(box.dir, "bunx"));

      const env = { ...box.env, BUN_OPTIONS: "--smol --preload ./preloaded.ts" };
      expect(await box.run(["local-tool", "--nope"], { env, bunx: [join(box.dir, "bunx")] })).toEqual({
        stdout: "local --nope\n",
        stderr: "",
        exitCode: 0,
        requests: [],
      });
    },
  );

  it.concurrent.each(["--help", "-h"])("%s prints the flags", async flag => {
    using box = sandbox();
    const { stdout, stderr, exitCode } = await box.run([flag]);
    expect(stderr).toContain("Usage: bunx [flags] <package><@version>");
    for (const name of ["--cwd", "--env-file", "--minimum-release-age", "--trust"]) expect(stderr).toContain(name);
    // `--trust` is not scoped to the package that is named.
    expect(stderr).toContain("Run the lifecycle scripts of the package and of ALL of its dependencies");
    expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 0 });
  });

  describe("--cwd", () => {
    const inSub = () => {
      const box = sandbox(undefined, { cwd: { sub: {} } });
      addLocalBin(
        join(box.cwd, "sub"),
        "hello",
        `console.log("hello from " + require("path").basename(process.cwd()));`,
      );
      return box;
    };

    it.concurrent.each([[["x", "--cwd", "sub"]], [["x", "--cwd=sub"]], [["--cwd=sub", "x"]]])(
      "bun %j hello runs in that directory",
      async flags => {
        using registry = await localRegistry();
        using box = inSub();
        const env = { ...box.env, npm_config_registry: registry.url };
        expect(await box.run([...flags, "hello"], { env, bunx: [bunExe()] })).toMatchObject({
          stdout: "hello from sub\n",
          stderr: "",
          exitCode: 0,
        });
        expect(registry.requests).toEqual([]);
      },
    );

    it.concurrent("a directory that does not exist is an error", async () => {
      using box = inSub();
      expect(await box.run(["--cwd", "missing", "hello"])).toMatchObject({
        stdout: "",
        stderr: expect.stringContaining(`Could not change directory to "missing"`),
        exitCode: 1,
      });
    });
  });

  // https://github.com/oven-sh/bun/issues/12430
  describe("--env-file", () => {
    const printsEnv = (files: Record<string, string>) => {
      const box = sandbox(undefined, { cwd: files });
      addLocalBin(
        box.cwd,
        "print-env",
        `console.log("A=" + (process.env.BUNX_TEST_A ?? "") + " B=" + (process.env.BUNX_TEST_B ?? ""), ...process.argv.slice(2));`,
      );
      return box;
    };

    it.concurrent.each([[["x", "--env-file", ".env.a"]], [["x", "--env-file=.env.a"]], [["--env-file=.env.a", "x"]]])(
      "bun %j loads the file for the command",
      async flags => {
        using box = printsEnv({ ".env.a": "BUNX_TEST_A=from-a\n" });
        expect(await box.run([...flags, "print-env"], { bunx: [bunExe()] })).toMatchObject({
          stdout: "A=from-a B=\n",
          stderr: "",
          exitCode: 0,
        });
      },
    );

    it.concurrent("the later of several files wins", async () => {
      using box = printsEnv({ ".env.a": "BUNX_TEST_A=1\nBUNX_TEST_B=from-a\n", ".env.b": "BUNX_TEST_B=from-b\n" });
      expect(await box.run(["--env-file", ".env.a", "--env-file=.env.b", "print-env"])).toMatchObject({
        stdout: "A=1 B=from-b\n",
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent("after the package name it belongs to the package", async () => {
      using box = printsEnv({ ".env.a": "BUNX_TEST_A=from-a\n" });
      expect(await box.run(["print-env", "--env-file", ".env.a"])).toMatchObject({
        stdout: "A= B= --env-file .env.a\n",
        stderr: "",
        exitCode: 0,
      });
    });
  });

  it.concurrent.each([
    [["--cwd"], "--cwd"],
    [["--cwd=", "hello"], "--cwd"],
    [["--cwd", "", "hello"], "--cwd"],
    [["--env-file"], "--env-file"],
    // Also when nothing would run.
    [["--version", "--env-file"], "--env-file"],
    [["--minimum-release-age"], "--minimum-release-age"],
    [["--minimum-release-age=", "hello"], "--minimum-release-age"],
  ] as [args: string[], flag: string][])("%j: a flag that takes a value needs one", async (args, flag) => {
    using box = sandbox();
    expect(await box.run(args)).toEqual({
      stdout: "",
      stderr: `error: ${flag} requires a value\n`,
      exitCode: 1,
      requests: [],
    });
  });

  // https://github.com/oven-sh/bun/issues/30748
  describe("--minimum-release-age", () => {
    const tenDays = `${10 * 24 * 60 * 60}`;
    const oldAndNew = () =>
      localRegistry(
        { ...fixturePackage("tool", "1.0.0", "tool"), daysOld: 30 },
        { ...fixturePackage("tool", "2.0.0", "tool"), daysOld: 1 },
      );

    it.concurrent.each([
      [["x", `--minimum-release-age=${tenDays}`]],
      [["x", "--minimum-release-age", tenDays]],
      [[`--minimum-release-age=${tenDays}`, "x"]],
      [["x", "--minimum-release-age=10d"]],
      [["x", "--minimum-release-age", "2 weeks"]],
    ])("bun %j does not install a newer version", async flags => {
      using registry = await oldAndNew();
      using box = sandbox(registry);
      expect(await box.run([...flags, "tool"], { bunx: [bunExe()] })).toMatchObject({
        stdout: "tool 1.0.0\n",
        exitCode: 0,
        requests: ["/tool", "/tool/-/tool-1.0.0.tgz"],
      });
    });

    it.concurrent("fails when no version is old enough", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry);
      expect(await box.run(["--minimum-release-age=8640000000", "tool"])).toMatchObject({
        stdout: "",
        stderr: expect.stringContaining("all versions blocked by minimum-release-age"),
        exitCode: 1,
      });
    });

    it.concurrent("runs with and without it don't share a tree", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry);
      const gate = `--minimum-release-age=${tenDays}`;
      expect(await box.run(["tool"])).toMatchObject({ stdout: "tool 2.0.0\n", exitCode: 0 });
      expect(await box.run([gate, "tool"])).toMatchObject({ stdout: "tool 1.0.0\n", exitCode: 0 });
      expect(await box.run(["tool"])).toMatchObject({ stdout: "tool 2.0.0\n", exitCode: 0, requests: [] });
      expect(await box.run([gate, "tool"])).toMatchObject({ stdout: "tool 1.0.0\n", exitCode: 0, requests: [] });
      expect(existsSync(box.tree(`tool@latest+min-age=${tenDays}`))).toBe(true);
    });

    // It becomes part of a directory name. `bun add` stops reading at the first byte that is not part of a number.
    it.concurrent.each(["abc", "-5", "-0.5", "1e999", "Infinity", "NaN", "5x", "5/../../../escaped", "5:6"])(
      "%s is not a number of seconds",
      async value => {
        using registry = await oldAndNew();
        using box = sandbox(registry);
        expect(await box.run([`--minimum-release-age=${value}`, "tool"])).toEqual({
          stdout: "",
          stderr: `error: Expected --minimum-release-age to be a positive number: ${value}\n`,
          exitCode: 1,
          requests: [],
        });
      },
    );
  });

  // https://github.com/oven-sh/bun/issues/23906
  describe("--trust", () => {
    const script = { scripts: { postinstall: "node postinstall.js" } };
    const postinstall = { "postinstall.js": `require("fs").writeFileSync("postinstall-ran", "");\n` };
    const withScripts = () =>
      localRegistry(
        { name: "dep", version: "1.0.0", ...script, files: { "index.js": "", ...postinstall } },
        {
          name: "tool",
          version: "1.0.0",
          bin: { tool: "cli.js" },
          dependencies: { dep: "1.0.0" },
          ...script,
          files: {
            ...postinstall,
            "cli.js": `#!/usr/bin/env node
const ran = dir => require("fs").existsSync(require("path").join(__dirname, dir, "postinstall-ran"));
console.log("scripts ran: tool " + ran(".") + ", dep " + ran("../dep"));
`,
          },
        },
      );

    it.concurrent("is not the default", async () => {
      using registry = await withScripts();
      using box = sandbox(registry);
      expect(await box.run(["tool"])).toMatchObject({ stdout: "scripts ran: tool false, dep false\n", exitCode: 0 });
    });

    // `bun add --trust` trusts the dependency closure, not only the package that is named.
    it.concurrent("runs the scripts of the package and of its dependencies, in a separate tree", async () => {
      using registry = await withScripts();
      using box = sandbox(registry);
      expect(await box.run(["tool"])).toMatchObject({ stdout: "scripts ran: tool false, dep false\n", exitCode: 0 });
      expect(await box.run(["--trust", "tool"])).toMatchObject({
        stdout: "scripts ran: tool true, dep true\n",
        exitCode: 0,
      });
      expect(await box.run(["tool"])).toMatchObject({
        stdout: "scripts ran: tool false, dep false\n",
        exitCode: 0,
        requests: [],
      });
      expect(await box.run(["--trust", "tool"])).toMatchObject({
        stdout: "scripts ran: tool true, dep true\n",
        exitCode: 0,
        requests: [],
      });
    });

    it.concurrent.each(["--ignore-scripts", "--ignore-scripts=true"])("%s wins, in a separate tree", async flag => {
      using registry = await withScripts();
      using box = sandbox(registry);
      expect(await box.run(["--trust", "tool"])).toMatchObject({
        stdout: "scripts ran: tool true, dep true\n",
        exitCode: 0,
      });
      expect(await box.run(["--trust", flag, "tool"])).toMatchObject({
        stdout: "scripts ran: tool false, dep false\n",
        exitCode: 0,
      });
    });
  });

  it.concurrent("--env-file, --minimum-release-age and --cwd together", async () => {
    using registry = await localRegistry(
      {
        ...fixturePackage(
          "tool",
          "1.0.0",
          "tool",
          `#!/usr/bin/env node\nconsole.log("tool 1.0.0", process.env.BUNX_TEST_A, require("path").basename(process.cwd()));\n`,
        ),
        daysOld: 30,
      },
      { ...fixturePackage("tool", "2.0.0", "tool"), daysOld: 1 },
    );
    // The file is looked up in the directory --cwd names, as with `bun run`.
    using box = sandbox(registry, { cwd: { sub: { ".env.a": "BUNX_TEST_A=from-a\n" } } });
    expect(
      await box.run(["--env-file", ".env.a", "--minimum-release-age=864000", "--cwd", "sub", "tool"]),
    ).toMatchObject({ stdout: "tool 1.0.0 from-a sub\n", exitCode: 0 });
  });

  // The arguments of the install used to go into an array of eight.
  it.concurrent("every flag that's passed on to the install, all at once", async () => {
    using registry = await localRegistry(...toolWithDep());
    using box = sandbox(registry);
    const flags = ["--verbose", "--silent", "--trust", "--minimum-release-age=0"];
    const ran = "tool 1.1.0 with dep 1.0.0\n";
    expect((await box.run([...flags, "tool@latest"])).stdout).toEndWith(ran);
    // --no-cache and --force as well.
    age(box.tree("tool@latest+trust+min-age=0"));
    const refreshed = await box.run([...flags, "tool@latest"]);
    expect(refreshed.stdout).toEndWith(ran);
    expect(refreshed.exitCode).toBe(0);
  });
});

// https://github.com/oven-sh/bun/issues/51010
describe("minimumReleaseAge in a bunfig.toml", () => {
  const tenDays = 10 * 24 * 60 * 60;
  const oldAndNew = () =>
    localRegistry(
      { ...fixturePackage("tool", "1.0.0", "tool"), daysOld: 30 },
      { ...fixturePackage("tool", "2.0.0", "tool"), daysOld: 1 },
    );
  const bunfig = (age?: number | string, excludes?: string[]) =>
    "[install]\n" +
    (age === undefined ? "" : `minimumReleaseAge = ${JSON.stringify(age)}\n`) +
    (excludes ? `minimumReleaseAgeExcludes = ${JSON.stringify(excludes)}\n` : "");
  /** A project whose root has `contents` as its bunfig.toml, and a workspace member. */
  const project = (contents: string): DirectoryTree => ({
    cwd: {
      "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
      "bunfig.toml": contents,
      packages: { member: { "package.json": JSON.stringify({ name: "member" }) } },
    },
  });
  const hash = (...parts: (string | Uint8Array)[]) =>
    Bun.hash.wyhash(Buffer.concat(parts.map(part => Buffer.from(part)))).toString(16);
  /** What the name of a tree has for a bunfig.toml with these settings. */
  const key = (seconds: number | undefined, excludes: string[] = []) => {
    const ms = new Uint8Array(new Float64Array([(seconds ?? 0) * 1000]).buffer);
    const age = seconds === undefined ? [] : ["b\0minimumReleaseAge\0", ms, "\0"];
    return hash(...age, ...excludes.map(entry => `b\0minimumReleaseAgeExcludes\0${entry}\0`));
  };
  const ranOld = { stdout: "tool 1.0.0\n", exitCode: 0 };
  const ranNew = { stdout: "tool 2.0.0\n", exitCode: 0 };
  const blocked = {
    stdout: "",
    stderr: expect.stringContaining("all versions blocked by minimum-release-age"),
    exitCode: 1,
  };

  describe("of the project", () => {
    it.concurrent.each([[tenDays], ["10d"], ["2 weeks"], [tenDays + 0.5]])(
      "%j keeps a newer version out, from a directory below the root too",
      async age => {
        using registry = await oldAndNew();
        using box = sandbox(registry, project(bunfig(age)));
        for (const cwd of [box.cwd, join(box.cwd, "packages", "member")]) {
          for (const spec of ["tool", "tool@latest"]) {
            expect(await box.run([spec], { cwd })).toMatchObject(ranOld);
          }
        }
        // Not the bunfig.toml of the working directory.
        writeFileSync(join(box.cwd, "packages", "member", "bunfig.toml"), bunfig(0));
        expect(await box.run(["tool"], { cwd: join(box.cwd, "packages", "member") })).toMatchObject({
          ...ranOld,
          requests: [],
        });
      },
    );

    it.concurrent("is that of the working directory when no package.json is above it", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, { cwd: { "bunfig.toml": bunfig(tenDays) } });
      expect(await box.run(["tool"])).toMatchObject(ranOld);
    });

    it.concurrent("fails when no version is old enough", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(bunfig(8640000000)));
      expect(await box.run(["tool"])).toMatchObject(blocked);
      expect(await box.run(["tool@2.0.0"])).toMatchObject({ stdout: "", exitCode: 1 });
    });

    it.concurrent("gates bun create <template>", async () => {
      using registry = await localRegistry(
        { ...fixturePackage("create-thing", "1.0.0", "create-thing"), daysOld: 30 },
        { ...fixturePackage("create-thing", "2.0.0", "create-thing"), daysOld: 1 },
      );
      using box = sandbox(registry, project(bunfig(tenDays)));
      expect(await box.run(["thing"], { bunx: [bunExe(), "create"] })).toMatchObject({
        stdout: "create-thing 1.0.0\n",
        exitCode: 0,
      });
    });

    it.concurrent("gates bunx in a script of the project that bun install runs", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, {
        cwd: {
          "package.json": JSON.stringify({
            name: "root",
            scripts: { postinstall: `"${bunExe()}" x tool > postinstall.txt` },
          }),
          "bunfig.toml": bunfig(tenDays),
        },
      });
      expect(await box.run([], { bunx: [bunExe(), "install"] })).toMatchObject({ exitCode: 0 });
      expect(await Bun.file(join(box.cwd, "postinstall.txt")).text()).toBe("tool 1.0.0\n");
    });

    // The project that installed the package, as for a file that is run there. Not the package's own bunfig.toml.
    it.concurrent("gates bunx in a directory of the project's node_modules", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(bunfig(tenDays)));
      const dependency = join(box.cwd, "node_modules", "dependency");
      mkdirSync(dependency, { recursive: true });
      writeFileSync(join(dependency, "package.json"), JSON.stringify({ name: "dependency", version: "1.0.0" }));
      writeFileSync(join(dependency, "bunfig.toml"), bunfig(0));
      expect(await box.run(["tool"], { cwd: dependency })).toMatchObject(ranOld);
      expect(existsSync(box.tree(`tool@latest+project-${key(tenDays)}`))).toBe(true);
    });

    // `bun add` in the member finds the root through the path as typed.
    it.concurrent.skipIf(isWindows)("gates bunx in a workspace member that is a link", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, {
        cwd: {
          "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
          "bunfig.toml": bunfig(tenDays),
          packages: {},
        },
        elsewhere: { member: { "package.json": JSON.stringify({ name: "member" }) } },
      });
      const member = join(box.cwd, "packages", "member");
      symlinkSync(join(box.dir, "elsewhere", "member"), member);
      expect(await box.run(["tool"], { cwd: member, env: { ...box.env, PWD: member } })).toMatchObject(ranOld);
    });

    // `bun add` in the member stops too: the file can name the member's workspace root.
    it.concurrent("a package.json above that does not parse stops bunx", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(bunfig(tenDays)));
      writeFileSync(join(box.cwd, "package.json"), "{ malformed");
      expect(await box.run(["tool"], { cwd: join(box.cwd, "packages", "member") })).toEqual({
        stdout: "",
        stderr:
          `error: cannot read or parse "${join(box.cwd, "package.json")}"\n` +
          "note: bunx reads minimumReleaseAge from the bunfig.toml of the project, and this file can be the project's\n",
        exitCode: 1,
        requests: [],
      });
    });

    it.concurrent.each([[["tool"]], [["other", "tool@2.0.0 || 2.0.1"]]])(
      "minimumReleaseAgeExcludes = %j exempts the package",
      async excludes => {
        using registry = await oldAndNew();
        using box = sandbox(registry, project(bunfig(tenDays, excludes)));
        expect(await box.run(["tool"])).toMatchObject(ranNew);
        expect(existsSync(box.tree(`tool@latest+project-${key(tenDays, excludes)}`))).toBe(true);
      },
    );

    // `bun add` in the project reads the file as one entry, which names no package. The flag would read two.
    it.concurrent.each(["other,tool", " tool", "tool\t", "tool\0x"])(
      "a minimumReleaseAgeExcludes entry %j is refused",
      async entry => {
        using registry = await oldAndNew();
        using box = sandbox(registry, project(bunfig(tenDays, [entry])));
        expect(await box.run(["tool"])).toEqual({
          stdout: "",
          stderr: `error: invalid minimumReleaseAgeExcludes entry ${JSON.stringify(entry)} in "${join(box.cwd, "bunfig.toml")}": expected one package, without "," or whitespace around it\n`,
          exitCode: 1,
          requests: [],
        });
      },
    );

    it.concurrent("overrides the age of the user's bunfig.toml", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(`[install]\nexact = true\n`));
      writeFileSync(join(box.home, ".bunfig.toml"), bunfig(tenDays));
      expect(await box.run(["tool"])).toMatchObject(ranOld);

      writeFileSync(join(box.cwd, "bunfig.toml"), bunfig(0));
      expect(await box.run(["tool"])).toMatchObject(ranNew);
      const trees = [`tool@latest+user-${key(tenDays)}`, `tool@latest+user-${key(tenDays)}+project-${key(0)}`];
      expect(trees.map(tree => existsSync(box.tree(tree)))).toEqual([true, true]);
    });

    it.concurrent("overrides the excludes of the user's bunfig.toml, and not its age", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(bunfig(undefined, ["tool"])));
      writeFileSync(join(box.home, ".bunfig.toml"), bunfig(tenDays));
      expect(await box.run(["tool"])).toMatchObject(ranNew);
      const tree = `tool@latest+user-${key(tenDays)}+project-${key(undefined, ["tool"])}`;
      expect(existsSync(box.tree(tree))).toBe(true);

      writeFileSync(join(box.home, ".bunfig.toml"), bunfig(tenDays, ["tool"]));
      writeFileSync(join(box.cwd, "bunfig.toml"), bunfig(undefined, ["other"]));
      expect(await box.run(["tool"])).toMatchObject(ranOld);
      // An empty list is no setting.
      writeFileSync(join(box.cwd, "bunfig.toml"), bunfig(undefined, []));
      expect(await box.run(["tool"])).toMatchObject(ranNew);
    });

    it.concurrent("--minimum-release-age overrides its age, and not its excludes", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(bunfig(8640000000)));
      expect(await box.run(["tool"])).toMatchObject(blocked);
      expect(await box.run(["--minimum-release-age=0", "tool"])).toMatchObject(ranNew);
      expect(existsSync(box.tree(`tool@latest+min-age=0+project-${key(8640000000)}`))).toBe(true);

      writeFileSync(join(box.cwd, "bunfig.toml"), bunfig(0, ["other"]));
      expect(await box.run(["--minimum-release-age=10d", "tool"])).toMatchObject(ranOld);
      writeFileSync(join(box.cwd, "bunfig.toml"), bunfig(0, ["tool"]));
      expect(await box.run(["--minimum-release-age=10d", "tool"])).toMatchObject(ranNew);
    });

    // As for `bun add` in the project, which reads the flag from there too.
    it.concurrent("--minimum-release-age-excludes in BUN_OPTIONS replaces its excludes", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(bunfig(tenDays, ["tool"])));
      const env = { ...box.env, BUN_OPTIONS: "--minimum-release-age-excludes=other" };
      expect(await box.run(["tool"], { env })).toMatchObject(ranOld);
      const tree = `tool@latest+min-age-excludes=${hash("other")}+project-${key(tenDays, ["tool"])}`;
      expect(existsSync(box.tree(tree))).toBe(true);
      expect(await box.run(["tool"])).toMatchObject(ranNew);
    });

    // `bun create` gives bunx its own arguments, without those of BUN_OPTIONS.
    it.concurrent("the flags in BUN_OPTIONS override it for bun create <template> too", async () => {
      using registry = await localRegistry(
        { ...fixturePackage("create-thing", "1.0.0", "create-thing"), daysOld: 30 },
        { ...fixturePackage("create-thing", "2.0.0", "create-thing"), daysOld: 1 },
      );
      using box = sandbox(registry, project(bunfig(0)));
      const create = (BUN_OPTIONS: string) =>
        box.run(["thing"], { bunx: [bunExe(), "create"], env: { ...box.env, BUN_OPTIONS } });
      expect(await create("--minimum-release-age=10d")).toMatchObject({ stdout: "create-thing 1.0.0\n", exitCode: 0 });
      expect(existsSync(box.tree(`create-thing@latest+min-age=10d+project-${key(0)}`))).toBe(true);

      writeFileSync(join(box.cwd, "bunfig.toml"), bunfig(tenDays, ["create-thing"]));
      expect(await create("--minimum-release-age-excludes=other")).toMatchObject({
        stdout: "create-thing 1.0.0\n",
        exitCode: 0,
      });
    });

    it.concurrent("an empty --minimum-release-age-excludes in BUN_OPTIONS clears its excludes", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(bunfig(tenDays, ["tool"])));
      const env = { ...box.env, BUN_OPTIONS: "--minimum-release-age-excludes=" };
      expect(await box.run(["tool"], { env })).toMatchObject(ranOld);
      const tree = `tool@latest+min-age-excludes=${hash("")}+project-${key(tenDays, ["tool"])}`;
      expect(existsSync(box.tree(tree))).toBe(true);
    });

    // Without an age the entry exempts nothing, for `bun add` in the project too.
    it.concurrent("an entry that would be refused is nothing without an age", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(bunfig(undefined, ["other,tool"])));
      expect(await box.run(["tool"])).toMatchObject(ranNew);
      expect(await box.run(["--no-install", "tool"])).toMatchObject({ ...ranNew, stderr: "", requests: [] });
    });

    // The spawned `bun add` starts with what --env-file sets.
    it.concurrent("the user's bunfig.toml is the one that the install reads", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, { config: { ".bunfig.toml": bunfig(tenDays) } });
      writeFileSync(join(box.cwd, ".env.config"), `XDG_CONFIG_HOME=${join(box.dir, "config")}\n`);
      expect(await box.run(["--env-file=.env.config", "tool"])).toMatchObject(ranOld);
      expect(existsSync(box.tree(`tool@latest+user-${key(tenDays)}`))).toBe(true);
    });

    // The hash is a part of the names of the trees that users have.
    it.concurrent("is in the name of the tree", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(bunfig(172800, ["other"])));
      expect(await box.run(["tool"])).toMatchObject(ranOld);
      expect(key(172800, ["other"])).toBe("7ccbfe934e8eed26");
      expect(existsSync(box.tree("tool@latest+project-7ccbfe934e8eed26"))).toBe(true);
    });

    it.concurrent("a project without the setting has the tree of no project", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(`[install]\nexact = true\n`));
      expect(await box.run(["tool"])).toMatchObject(ranNew);
      expect(await box.run(["tool"], { cwd: box.home })).toMatchObject({ ...ranNew, requests: [] });
      expect(existsSync(box.tree("tool@latest"))).toBe(true);
    });
  });

  describe.each([
    ["the project's bunfig.toml", (box: { cwd: string }) => join(box.cwd, "bunfig.toml")],
    ["~/.bunfig.toml", (box: { home: string }) => join(box.home, ".bunfig.toml")],
  ])("in %s", (name, fileOf) => {
    const source = name === "~/.bunfig.toml" ? "user" : "project";

    it.concurrent("a tree that was installed without it is not used", async () => {
      using registry = await oldAndNew();
      using box = sandbox(registry, project(""));
      const file = fileOf(box);
      expect(await box.run(["tool"])).toMatchObject(ranNew);

      writeFileSync(file, bunfig(tenDays));
      expect(await box.run(["--no-install", "tool"])).toMatchObject({ stdout: "", exitCode: 1, requests: [] });
      expect(await box.run(["tool"])).toMatchObject(ranOld);
      expect(await box.run(["tool"])).toMatchObject({ ...ranOld, stderr: "", requests: [] });

      writeFileSync(file, bunfig(8640000000));
      expect(await box.run(["tool"])).toMatchObject(blocked);

      writeFileSync(file, "");
      expect(await box.run(["tool"])).toMatchObject({ ...ranNew, stderr: "", requests: [] });
      const trees = ["tool@latest", `tool@latest+${source}-${key(tenDays)}`];
      expect(trees.map(tree => existsSync(box.tree(tree)))).toEqual([true, true]);
    });

    // What the file would have set is not known, so neither is which tree is the right one.
    it.concurrent.each([[["tool"]], [["--no-install", "tool"]]])(
      "a file that does not parse stops bunx %j, which has a tree",
      async args => {
        using registry = await oldAndNew();
        using box = sandbox(registry, project(""));
        const file = fileOf(box);
        expect(await box.run(["tool"])).toMatchObject(ranNew);

        writeFileSync(file, "[install\n");
        const result = await box.run(args);
        expect(result.stderr).toContain("bunfig.toml:1:9\n");
        expect(result.stderr).toEndWith(
          `\nerror: failed to load bunfig "${file}"\nnote: bunx reads minimumReleaseAge from this file\n`,
        );
        expect(result).toMatchObject({ stdout: "", exitCode: 1, requests: [] });
      },
    );

    // bunx reads the file only to install a package, or to run one that it installed.
    it.concurrent.each([["[install\n"], [bunfig(tenDays, ["a,b"])]])(
      "%j is not read for a command of the project",
      async contents => {
        using box = sandbox();
        writeFileSync(fileOf(box), contents);
        addLocalBin(box.cwd, "local-tool", `console.log("local");`);
        addLocalPackage(box.cwd, "@scope/pkg", "1.0.0", "tool");

        expect(await box.run(["local-tool"])).toMatchObject({ stdout: "local\n", stderr: "", exitCode: 0 });
        expect(await box.run(["@scope/pkg"])).toMatchObject({
          stdout: "tool of @scope/pkg 1.0.0\n",
          stderr: "",
          exitCode: 0,
        });
      },
    );
  });
});

// bunx formats the paths that it probes into a path buffer (4096 bytes on Linux, 1024 on macOS). Their parts have no
// length limit: the bin name comes from a package.json, and the cache directory comes from the environment.
describe("paths that do not fit in the path buffer", () => {
  // Longer than the path buffer of every platform (~96 KiB on Windows).
  const longBinName = Buffer.alloc(100_000, "x").toString();
  const packageJson = JSON.stringify({ name: "long-bin", version: "1.0.0", bin: { [longBinName]: "cli.js" } });

  it.concurrent("bin name from the project's node_modules", async () => {
    using box = sandbox(undefined, { cwd: { node_modules: { "long-bin": { "package.json": packageJson } } } });
    expect(await box.run(["--no-install", "long-bin"])).toMatchObject({
      stdout: "",
      // On Windows no bin runs without its shim, so the package counts as not in the project.
      stderr: expect.stringMatching(
        isWindows
          ? /PathTooLong|Could not find an existing 'long-bin' binary to run\./
          : /could not find the bin of long-bin/,
      ),
      exitCode: 1,
    });
  });

  it.concurrent("bin name from the package bunx installed", async () => {
    // Only the tarball declares the bin: if the manifest did, `bun add` would fail to link it.
    using registry = await localRegistry({
      name: "long-bin",
      version: "1.0.0",
      files: { "package.json": packageJson, "cli.js": echoBin("ran") },
    });
    using box = sandbox(registry);
    expect(await box.run(["long-bin"])).toMatchObject({
      stdout: "",
      stderr: expect.stringContaining("PathTooLong"),
      exitCode: 1,
      requests: ["/long-bin", "/long-bin/-/long-bin-1.0.0.tgz"],
    });
  });

  // The install cache is so deep that <tree>/node_modules/<package>/package.json, which bunx reads for the
  // name of the bin, ends right at the size of the buffer, while <tree>/node_modules/.bin/<bin> always fits.
  // One byte under, it fits together with its NUL. On Windows no existing directory overflows the buffer.
  it.concurrent.skipIf(isWindows).each([
    ["one byte under the size of the path buffer", -1],
    ["exactly the size of the path buffer", 0],
    ["64 bytes over the size of the path buffer", 64],
  ] as const)("the package.json in the tree is %s", async (_label, overBy) => {
    const maxPathBytes = isLinux ? 4096 : 1024;
    using box = sandbox();
    const name = "deep-cache-fixture";
    const pkg = `@${Buffer.alloc(100, "s").toString()}/${name}`;
    const bin = "deep-cache-bin";
    const treeInCache = `.bunx-${process.getuid!()}/${pkg}@latest`;

    const cacheLength = maxPathBytes + overBy - `/${treeInCache}/node_modules/${pkg}/package.json`.length;
    let cache = box.home;
    while (cache.length < cacheLength) {
      let component = Math.min(200, cacheLength - cache.length - 1);
      // Never leave exactly one byte, which would need an empty component.
      if (cacheLength - cache.length - 1 - component === 1) component--;
      cache += "/" + Buffer.alloc(component, "p").toString();
    }
    expect(cache).toHaveLength(cacheLength);
    const tree = join(cache, treeInCache);
    expect(bin.length).toBeLessThanOrEqual(name.length);
    expect(`${tree}/node_modules/.bin/${name}`.length).toBeLessThan(maxPathBytes);

    mkdirSync(join(tree, "node_modules", ".bin"), { recursive: true });
    chmodSync(join(cache, `.bunx-${process.getuid!()}`), 0o700);
    writeFileSync(join(tree, "package.json"), JSON.stringify({ dependencies: { [pkg]: "^1.0.0" } }));
    // The bin is always there: whether bunx finds out about it depends on whether the path fits.
    writeFileSync(join(tree, "node_modules", ".bin", bin), "#!/bin/sh\necho ran the bin\n");
    chmodSync(join(tree, "node_modules", ".bin", bin), 0o755);
    if (overBy < 0) {
      mkdirSync(join(tree, "node_modules", pkg), { recursive: true });
      writeFileSync(
        join(tree, "node_modules", pkg, "package.json"),
        JSON.stringify({ name: pkg, version: "1.0.0", bin: { [bin]: "cli.js" } }),
      );
    }

    const result = await box.run(["--no-install", pkg], { env: { ...box.env, BUN_INSTALL_CACHE_DIR: cache } });
    if (overBy < 0) {
      expect(result).toMatchObject({ stdout: "ran the bin\n", stderr: "", exitCode: 0 });
    } else {
      expect(result).toMatchObject({
        stdout: "",
        stderr: expect.stringContaining(`Could not find an existing '${name}' binary to run.`),
        exitCode: 1,
      });
    }
  });
});
