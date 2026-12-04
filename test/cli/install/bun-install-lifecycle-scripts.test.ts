import { file, spawn, write } from "bun";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  closeSync,
  cpSync,
  createReadStream,
  existsSync,
  constants as fsConstants,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeSync,
} from "fs";
import { appendFile, chmod, exists, mkdir, rm, symlink, writeFile } from "fs/promises";
import {
  assertManifestsPopulated,
  bunEnv as baseEnv,
  bunExe,
  githubTarball,
  isLinux,
  isRoot,
  isWindows,
  normalizeBunSnapshot,
  readdirSorted,
  runBunInstall,
  tempDir,
} from "harness";
import { constants as osConstants, type as osType, tmpdir } from "os";
import { delimiter, join, parse, sep } from "path";
import { TestRegistry } from "registry";
import { pathToFileURL } from "url";
import { wyhash11 } from "./wyhash11.js";

var verdaccio = new TestRegistry();

// `owner/repo#commit` dependencies are downloaded from `${GITHUB_API_URL}/repos/...`, so
// the repository below is served by this local server instead of api.github.com.
const githubOwner = "lifecycle-owner";
const githubRepo = "lifecycle-install-test";
const githubCommit = "1234567890abcdef1234567890abcdef12345678";
const githubDependency = `${githubOwner}/${githubRepo}#${githubCommit}`;
const githubTarballPath = `/repos/${githubOwner}/${githubRepo}/tarball/${githubCommit}`;
const githubLifecycleScripts = ["preinstall", "install", "postinstall", "preprepare", "prepare", "postprepare"];
const githubRepositoryTarball = await githubTarball(`${githubOwner}-${githubRepo}-${githubCommit.slice(0, 7)}`, {
  "package.json": JSON.stringify({
    name: githubRepo,
    version: "1.0.0",
    scripts: Object.fromEntries(githubLifecycleScripts.map(script => [script, `bun ${script}.js`])),
  }),
  ...Object.fromEntries(
    githubLifecycleScripts.map(script => [
      `${script}.js`,
      `
      import { writeFileSync } from "fs";
      import { join } from "path";

      writeFileSync(join(import.meta.dir, "${script}.txt"), "${script}!");
      `,
    ]),
  ),
});
let github: ReturnType<typeof Bun.serve>;

setDefaultTimeout(1000 * 60 * 5);

beforeAll(async () => {
  github = Bun.serve({
    port: 0,
    fetch(request) {
      return new URL(request.url).pathname === githubTarballPath
        ? new Response(githubRepositoryTarball)
        : new Response("Not Found", { status: 404 });
    },
  });
  await verdaccio.start();
});

afterAll(async () => {
  verdaccio.stop();
  await github.stop();
});

function splitErrLines(err: string): string[] {
  return err.split(/\r?\n/).filter(s => !s.startsWith("WARNING: ASAN interferes"));
}

// Tests in this file each spawn `bun install` which itself spawns multiple lifecycle
// script subprocesses. Running them all concurrently would fork-bomb the machine, so
// gate concurrency with a small semaphore and give each test its own isolated dir/env.
const MAX_CONCURRENT = 12;
let activeSlots = 0;
const slotWaiters: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeSlots < MAX_CONCURRENT) {
    activeSlots++;
    return Promise.resolve();
  }
  return new Promise(resolve => slotWaiters.push(resolve));
}

function releaseSlot(): void {
  const next = slotWaiters.shift();
  if (next) {
    next();
  } else {
    activeSlots--;
  }
}

type TestCtx = {
  packageDir: string;
  packageJson: string;
  env: Record<string, string>;
  [Symbol.dispose](): void;
};

async function setupTest(): Promise<TestCtx> {
  await acquireSlot();
  let released = false;
  try {
    const { packageDir, packageJson } = await verdaccio.createTestDir({ bunfigOpts: { linker: "hoisted" } });
    const env: Record<string, string> = {
      ...baseEnv,
      BUN_INSTALL_CACHE_DIR: join(packageDir, ".bun-cache"),
      BUN_TMPDIR: join(packageDir, ".bun-tmp"),
      TMPDIR: join(packageDir, ".bun-tmp"),
      TEMP: join(packageDir, ".bun-tmp"),
    };
    return {
      packageDir,
      packageJson,
      env,
      [Symbol.dispose]() {
        if (!released) {
          released = true;
          releaseSlot();
        }
      },
    };
  } catch (e) {
    releaseSlot();
    released = true;
    throw e;
  }
}

// The six multi-install tests below are the longest in the file (2-3 serial `bun install`s
// each, some with cold caches). Declare them first so they start before the ~110 shorter
// tests and overlap with them instead of forming a serial tail at the end of the run.
test.concurrent("ignore-scripts is read from npmrc", async () => {
  using ctx = await setupTest();
  const { packageDir, packageJson, env } = ctx;
  await Promise.all([
    write(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.2.3",
        dependencies: {
          "uses-what-bin": "1.0.0",
        },
        scripts: {
          postinstall: `${bunExe()} -e 'await Bun.write("postinstall.txt", "postinstall!!")'`,
        },
        trustedDependencies: ["uses-what-bin"],
      }),
    ),
    write(join(packageDir, ".npmrc"), "ignore-scripts=true"),
  ]);

  async function checkScripts(): Promise<boolean[]> {
    return Promise.all([
      exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt")),
      exists(join(packageDir, "postinstall.txt")),
    ]);
  }

  await runBunInstall(env, packageDir);
  expect(await checkScripts()).toEqual([false, false]);

  await write(join(packageDir, ".npmrc"), "ignore-scripts=false");

  await runBunInstall(env, packageDir, { savesLockfile: false });
  expect(await checkScripts()).toEqual([false, true]);

  await Promise.all([
    rm(join(packageDir, "postinstall.txt")),
    rm(join(packageDir, "node_modules"), { recursive: true, force: true }),
  ]);
  expect(await checkScripts()).toEqual([false, false]);

  await runBunInstall(env, packageDir, { savesLockfile: false });
  expect(await checkScripts()).toEqual([true, true]);
});

test.concurrent("trustedDependencies matches the resolved package name, not the dependency alias", async () => {
  using ctx = await setupTest();
  const { packageDir, packageJson, env } = ctx;

  // A dependent controls the aliases of its own dependencies, so an entry like
  // `"esbuild": "npm:uses-what-bin@1.0.0"` must not inherit lifecycle-script
  // trust from `trustedDependencies: ["esbuild"]`. Trust is keyed on the
  // resolved package name, never the alias.
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "esbuild": "npm:uses-what-bin@1.0.0",
      },
      trustedDependencies: ["esbuild"],
    }),
  );

  let { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  });

  let err = await stderr.text();
  let out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("error:");
  expect(out).toContain("Blocked 1 postinstall");
  expect(await exists(join(packageDir, "node_modules", "esbuild", "package.json"))).toBeTrue();
  expect(await exists(join(packageDir, "node_modules", "esbuild", "what-bin.txt"))).toBeFalse();
  expect(await exited).toBe(0);

  // Trusting the *resolved* package name still grants trust to the same
  // aliased dependency.
  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
  await rm(join(packageDir, "bun.lock"), { force: true });
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "esbuild": "npm:uses-what-bin@1.0.0",
      },
      trustedDependencies: ["uses-what-bin"],
    }),
  );

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("error:");
  expect(out).not.toContain("Blocked");
  expect(await exists(join(packageDir, "node_modules", "esbuild", "what-bin.txt"))).toBeTrue();
  expect(await exited).toBe(0);
});

test.concurrent(
  "trustedDependencies added on a later install still matches the resolved package name, not the dependency alias",
  async () => {
    using ctx = await setupTest();
    const { packageDir, packageJson, env } = ctx;

    const dependencies = { "esbuild": "npm:uses-what-bin@1.0.0" };
    await writeFile(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", dependencies }));

    let { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    });

    let err = await stderr.text();
    let out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(out).toContain("Blocked 1 postinstall");
    expect(await exists(join(packageDir, "node_modules", "esbuild", "package.json"))).toBeTrue();
    expect(await exists(join(packageDir, "node_modules", "esbuild", "what-bin.txt"))).toBeFalse();
    expect(await exited).toBe(0);

    await writeFile(
      packageJson,
      JSON.stringify({ name: "foo", version: "1.0.0", dependencies, trustedDependencies: ["esbuild"] }),
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).not.toContain("error:");
    expect(await exists(join(packageDir, "node_modules", "esbuild", "what-bin.txt"))).toBeFalse();
    expect(await exited).toBe(0);
  },
);

// The value of such a rule is read under the alias. What it installs is still trusted by its own name.
describe.concurrent.each(["npm:uses-what-bin@1.0.0", "catalog:"])(
  "an override keyed by an npm: alias, with the value %s",
  value => {
    test.each([
      {
        title: "the alias in trustedDependencies doesn't run its scripts",
        trustedDependencies: ["esbuild"],
        runs: false,
      },
      { title: "the alias in the default list doesn't run its scripts", trustedDependencies: undefined, runs: false },
      { title: "its own name in trustedDependencies does", trustedDependencies: ["uses-what-bin"], runs: true },
    ])("$title", async ({ trustedDependencies, runs }) => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          workspaces: { packages: [], catalog: { "esbuild": "npm:uses-what-bin@1.0.0", "uses-what-bin": "1.0.0" } },
          dependencies: { "esbuild": "npm:uses-what-bin@^1.0.0" },
          overrides: { "esbuild@npm:uses-what-bin@^1.0.0": value },
          trustedDependencies,
        }),
      );

      await using proc = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env,
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(err).not.toContain("error:");
      // Without the rule it is 1.5.0.
      const { name, version } = await file(join(packageDir, "node_modules", "esbuild", "package.json")).json();
      expect({ name, version }).toEqual({ name: "uses-what-bin", version: "1.0.0" });
      expect(await exists(join(packageDir, "node_modules", "esbuild", "what-bin.txt"))).toBe(runs);
      expect(out.includes("Blocked 1 postinstall")).toBe(!runs);
      expect(exitCode).toBe(0);
    });
  },
);

describe("trustedDependencies survive lockfile migration", () => {
  // `electron` is on the default trusted list, `uses-what-bin` is not. Declaring
  // `trustedDependencies: ["uses-what-bin"]` therefore has to flip both: the
  // migrated lockfile must run uses-what-bin's install script and block electron's.
  const integrity = {
    "electron": "sha512-GkuwCdn6o8Krsxb3DIIqYP+TAi8Y5jYUadmseZ6nR2op2k5ssdKRYo4JjYDGopa1ACrGAcQuWViz/+vX/WjYnA==",
    "uses-what-bin": "sha512-EI+uMDESinRewWTFhsyzibkzFV+j5LmLM7T1jEpb2X82TmzhSQRzCBTBURflt5dGvNEIY7l563P9Su01Tpe++g==",
    "what-bin": "sha512-mbvEObM9mSliIzNJ4lJHfx8Zzdcf3v8PCIanJyIbXv6AFuuipK5tirQuM9Oi1yFXgO/YxI1W5zt4AwwLGxmaPA==",
  };
  const shasum = {
    "electron": "f1b8bc2c23cd7e4f1500669dfaf8757578d2e391",
    "uses-what-bin": "78dea365c24435c0faa99dca78ed44c42273b84a",
    "what-bin": "934dc0859a1a9ccf90ac341b1d4867f94d8e4d11",
  };
  const dependencies = { "electron": "1.0.0", "uses-what-bin": "1.5.0" };

  function tarball(name: keyof typeof integrity, version: string) {
    return `http://localhost:${verdaccio.port}/${name}/-/${name}-${version}.tgz`;
  }

  function packageLock() {
    return JSON.stringify({
      name: "foo",
      version: "1.0.0",
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": { name: "foo", version: "1.0.0", dependencies },
        "node_modules/electron": {
          version: "1.0.0",
          resolved: tarball("electron", "1.0.0"),
          integrity: integrity["electron"],
          hasInstallScript: true,
        },
        "node_modules/uses-what-bin": {
          version: "1.5.0",
          resolved: tarball("uses-what-bin", "1.5.0"),
          integrity: integrity["uses-what-bin"],
          hasInstallScript: true,
          dependencies: { "what-bin": "1.5.0" },
        },
        "node_modules/what-bin": {
          version: "1.5.0",
          resolved: tarball("what-bin", "1.5.0"),
          integrity: integrity["what-bin"],
          bin: { "what-bin": "what-bin.js" },
        },
      },
    });
  }

  function yarnLock() {
    return `# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.
# yarn lockfile v1


electron@1.0.0:
  version "1.0.0"
  resolved "${tarball("electron", "1.0.0")}#${shasum["electron"]}"
  integrity ${integrity["electron"]}

uses-what-bin@1.5.0:
  version "1.5.0"
  resolved "${tarball("uses-what-bin", "1.5.0")}#${shasum["uses-what-bin"]}"
  integrity ${integrity["uses-what-bin"]}
  dependencies:
    what-bin "1.5.0"

what-bin@1.5.0:
  version "1.5.0"
  resolved "${tarball("what-bin", "1.5.0")}#${shasum["what-bin"]}"
  integrity ${integrity["what-bin"]}
`;
  }

  function pnpmLock(importer: string) {
    return `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:
${importer}
packages:

  electron@1.0.0:
    resolution: {integrity: ${integrity["electron"]}}

  uses-what-bin@1.5.0:
    resolution: {integrity: ${integrity["uses-what-bin"]}}

  what-bin@1.5.0:
    resolution: {integrity: ${integrity["what-bin"]}}
    hasBin: true

snapshots:

  electron@1.0.0: {}

  uses-what-bin@1.5.0:
    dependencies:
      what-bin: 1.5.0

  what-bin@1.5.0: {}
`;
  }

  const importerDependencies = `
    dependencies:
      electron:
        specifier: 1.0.0
        version: 1.0.0
      uses-what-bin:
        specifier: 1.5.0
        version: 1.5.0
`;

  async function runBunPm(env: Record<string, string>, packageDir: string, subcommand: string) {
    const { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "pm", subcommand],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    });
    const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
    expect(err).not.toContain("error:");
    expect(exitCode).toBe(0);
    return { out, err };
  }

  // The migrated bun.lock is what gets committed and installed from with
  // --frozen-lockfile, which never writes it back, so everything package.json
  // declares has to be in it when `bun pm migrate` returns.
  async function expectMigrationKeepsTrust(env: Record<string, string>, packageDir: string, lockfileName: string) {
    const { err: migrateErr } = await runBunPm(env, packageDir, "migrate");
    expect(migrateErr).toContain(`migrated lockfile from ${lockfileName}`);
    expect(await file(join(packageDir, "bun.lock")).text()).toMatch(
      /"trustedDependencies": \[\s*"uses-what-bin",\s*\]/,
    );

    await runBunInstall(env, packageDir, { frozenLockfile: true });
    expect(
      await Promise.all([
        exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt")),
        exists(join(packageDir, "node_modules", "electron", "preinstall.txt")),
      ]),
    ).toEqual([true, false]);

    const { out } = await runBunPm(env, packageDir, "untrusted");
    expect(out).toContain("./node_modules/electron @1.0.0".replaceAll("/", sep));
    expect(out).not.toContain("uses-what-bin");
  }

  const rootLockfiles: Record<string, () => string> = {
    "package-lock.json": packageLock,
    "yarn.lock": yarnLock,
    "pnpm-lock.yaml": () => pnpmLock(`\n  .:${importerDependencies}`),
  };

  for (const [lockfileName, contents] of Object.entries(rootLockfiles)) {
    test.concurrent(`bun pm migrate from ${lockfileName} keeps the root's trustedDependencies`, async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;

      await Promise.all([
        write(
          packageJson,
          JSON.stringify({ name: "foo", version: "1.0.0", dependencies, trustedDependencies: ["uses-what-bin"] }),
        ),
        write(join(packageDir, lockfileName), contents()),
      ]);

      await expectMigrationKeepsTrust(env, packageDir, lockfileName);
    });
  }

  test.concurrent("bun pm migrate from pnpm-lock.yaml keeps a workspace member's trustedDependencies", async () => {
    using ctx = await setupTest();
    const { packageDir, packageJson, env } = ctx;

    // Like `bun install`, a list declared by a member counts for the whole
    // install: it is recorded and it turns the default trusted list off.
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", workspaces: ["packages/*"] })),
      write(join(packageDir, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n"),
      write(
        join(packageDir, "packages", "app", "package.json"),
        JSON.stringify({ name: "app", version: "1.0.0", dependencies, trustedDependencies: ["uses-what-bin"] }),
      ),
      write(join(packageDir, "pnpm-lock.yaml"), pnpmLock(`\n  .: {}\n\n  packages/app:${importerDependencies}`)),
    ]);

    await expectMigrationKeepsTrust(env, packageDir, "pnpm-lock.yaml");
  });
});

test.concurrent("a bundler option in bunfig.toml is not validated before a lifecycle script", async () => {
  using dir = tempDir("lifecycle-bundler-option", {
    "bunfig.toml": `external = ["a*b*"]`,
    "package.json": JSON.stringify({ dependencies: { dep: "file:./dep" }, trustedDependencies: ["dep"] }),
    "dep/package.json": JSON.stringify({ name: "dep", scripts: { postinstall: "echo ran > ran.txt" } }),
  });
  await using proc = spawn({
    cmd: [bunExe(), "install", "--linker=hoisted"],
    cwd: String(dir),
    env: baseEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  expect(stderr).not.toContain("error:");
  expect(existsSync(join(String(dir), "node_modules", "dep", "ran.txt"))).toBe(true);
  expect(exitCode).toBe(0);
});

test.concurrent("node-gyp shim directory added to lifecycle script PATH gets a randomized name", async () => {
  using ctx = await setupTest();
  const { packageDir, packageJson, env } = ctx;

  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "no-deps": "1.0.0",
      },
      scripts: {
        postinstall: `${bunExe()} -e 'await Bun.write("path.txt", String(process.env.PATH))'`,
      },
    }),
  );

  const { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  });

  const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
  expect(err).not.toContain("error:");
  expect(exitCode).toBe(0);

  const pathVar = await file(join(packageDir, "path.txt")).text();
  const match = pathVar.match(/\.([0-9a-f]{1,16})-[0-9A-F]{1,16}\.node-gyp/);
  expect(match).not.toBeNull();
  const derived = BigInt("0x" + match![1]) ^ 12345n;
  const nowNs = BigInt(Date.now()) * 1_000_000n;
  const distance = derived > nowNs ? derived - nowNs : nowNs - derived;
  expect(distance > 21_600_000_000_000n).toBe(true);
});

// Reproducing issue #38079 needs $TMPDIR and the install cache on different
// filesystems so that renameat() fails with EXDEV. /dev/shm is a separate
// tmpfs mount on Linux; skip when it is unavailable or on the same device.
const canForceExdevTmpdir =
  isLinux &&
  (() => {
    try {
      return statSync("/dev/shm").dev !== statSync(tmpdir()).dev;
    } catch {
      return false;
    }
  })();

test.concurrent.skipIf(!canForceExdevTmpdir)(
  "node-gyp shim is reachable when the tempdir falls back to cache/.tmp",
  async () => {
    using ctx = await setupTest();
    const { packageDir, packageJson, env } = ctx;

    const fakeNodeGyp = join(packageDir, "fake-node-gyp.sh");
    await Promise.all([
      write(
        packageJson,
        JSON.stringify({
          name: "exdev-node-gyp",
          version: "1.0.0",
          scripts: {
            preinstall: "node-gyp --version",
          },
        }),
      ),
      write(fakeNodeGyp, "#!/bin/sh\necho fake-node-gyp-ok\n"),
    ]);
    chmodSync(fakeNodeGyp, 0o755);

    const shmTmp = mkdtempSync("/dev/shm/bun-exdev-");
    try {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        env: {
          ...env,
          TMPDIR: shmTmp,
          BUN_TMPDIR: shmTmp,
          TEMP: shmTmp,
          // Keep `node-gyp` resolvable only through the shim directory that Bun appends to PATH. The shim runs
          // $npm_config_node_gyp, so the test stays offline.
          PATH: "/usr/bin:/bin",
          npm_config_node_gyp: fakeNodeGyp,
        },
        stdout: "pipe",
        stderr: "pipe",
      });

      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(err).not.toContain("command not found");
      expect(out).toContain("fake-node-gyp-ok");
      expect(exitCode).toBe(0);
    } finally {
      rmSync(shmTmp, { recursive: true, force: true });
    }
  },
);

// The system follows `link` before it goes up, to `real/tmp`.
test.concurrent.skipIf(isWindows).each(["tmp", "link/../tmp"])(
  "node-gyp shim is reachable from a workspace with the relative tempdir %s",
  async tempdir => {
    using ctx = await setupTest();
    const { packageDir, packageJson, env } = ctx;

    const fakeNodeGyp = join(packageDir, "fake-node-gyp.sh");
    await Promise.all([
      write(packageJson, JSON.stringify({ name: "root", workspaces: ["member"] })),
      write(
        join(packageDir, "member", "package.json"),
        JSON.stringify({ name: "member", scripts: { postinstall: "node-gyp > ran.txt" } }),
      ),
      write(fakeNodeGyp, "#!/bin/sh\necho fake-node-gyp-ok\n"),
      mkdir(join(packageDir, "real", "dir"), { recursive: true }),
      symlink(join("real", "dir"), join(packageDir, "link")),
    ]);
    chmodSync(fakeNodeGyp, 0o755);

    await using proc = Bun.spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      env: { ...env, BUN_TMPDIR: tempdir, PATH: "/usr/bin:/bin", npm_config_node_gyp: fakeNodeGyp },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(err).not.toContain("error:");
    expect(await file(join(packageDir, "member", "ran.txt")).text()).toBe("fake-node-gyp-ok\n");
    expect(existsSync(join(packageDir, "tmp"))).toBe(tempdir === "tmp");
    expect(exitCode).toBe(0);
  },
);

// The environment `bun install` built is all a lifecycle script gets. On
// Windows (and on POSIX without a shell) the script runs through `bun exec`,
// which used to load the .env* files of the script's own directory on top of
// that, so a workspace package's .env reached its scripts there and nowhere else.
test.concurrent("lifecycle scripts do not get the .env files of the package directory", async () => {
  using ctx = await setupTest();
  const { packageDir, packageJson, env } = ctx;
  const pkgDir = join(packageDir, "packages", "pkg1");

  await mkdir(pkgDir, { recursive: true });
  await Promise.all([
    writeFile(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", workspaces: ["packages/*"] })),
    writeFile(
      join(pkgDir, "package.json"),
      JSON.stringify({
        name: "pkg1",
        version: "1.0.0",
        scripts: { postinstall: "echo PKG_DOTENV=$PKG_DOTENV INHERITED=$LIFECYCLE_INHERITED > seen.txt" },
      }),
    ),
    writeFile(join(pkgDir, ".env"), "PKG_DOTENV=leaked"),
  ]);

  await runBunInstall({ ...env, PKG_DOTENV: undefined, LIFECYCLE_INHERITED: "from-install" }, packageDir);

  expect((await file(join(pkgDir, "seen.txt")).text()).trim()).toBe("PKG_DOTENV= INHERITED=from-install");
});

test.concurrent("default trusted dependencies require the canonical registry tarball URL", async () => {
  using ctx = await setupTest();
  const { packageDir, packageJson, env } = ctx;

  // No `trustedDependencies` in package.json: `electron` is on the default
  // trusted list, so the genuine registry package's lifecycle scripts run.
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        "electron": "1.0.0",
      },
    }),
  );

  let { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  });

  let err = await stderr.text();
  let out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("error:");
  expect(out).not.toContain("Blocked");
  expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeTrue();
  expect(await exited).toBe(0);

  // Tamper with the lockfile: keep the default-trusted name `electron` but
  // point its tarball URL at a different package on the same registry. The
  // install must still succeed, but the package must no longer inherit the
  // default lifecycle-script grant because the URL is not the canonical
  // registry tarball for `electron@1.0.0`.
  const lockfilePath = join(packageDir, "bun.lock");
  const lockfile = await file(lockfilePath).text();
  expect(lockfile).toContain("/electron/-/electron-1.0.0.tgz");
  await writeFile(
    lockfilePath,
    lockfile
      .replace("/electron/-/electron-1.0.0.tgz", "/all-lifecycle-scripts/-/all-lifecycle-scripts-1.0.0.tgz")
      .replace(/"sha512-[^"]+"/, '""'),
  );

  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
  await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("error:");
  // The redirected tarball (all-lifecycle-scripts content) installs under the
  // recorded name, but its preinstall/install/postinstall must not run: the
  // package no longer inherits default trust from the `electron` name because
  // the URL is not the canonical registry tarball for `electron@1.0.0`.
  expect(await exists(join(packageDir, "node_modules", "electron", "package.json"))).toBeTrue();
  expect(await exists(join(packageDir, "node_modules", "electron", "install.js"))).toBeTrue();
  expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeFalse();
  expect(await exists(join(packageDir, "node_modules", "electron", "install.txt"))).toBeFalse();
  expect(await exists(join(packageDir, "node_modules", "electron", "postinstall.txt"))).toBeFalse();
  expect(await exited).toBe(0);

  // Tamper again: keep the canonical path for `electron@1.0.0` but point the
  // URL at a different origin — a second local server that proxies to the
  // real registry. The tarball still downloads and the integrity still
  // matches, but the origin is not the configured registry, so the default
  // lifecycle-script grant must not apply.
  using proxy = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      return fetch(`http://localhost:${verdaccio.port}${url.pathname}${url.search}`, {
        method: req.method,
        headers: req.headers,
      });
    },
  });
  const canonicalUrl = `http://localhost:${verdaccio.port}/electron/-/electron-1.0.0.tgz`;
  expect(lockfile).toContain(canonicalUrl);
  await writeFile(
    lockfilePath,
    lockfile.replace(canonicalUrl, `http://localhost:${proxy.port}/electron/-/electron-1.0.0.tgz`),
  );

  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
  await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("error:");
  expect(await exists(join(packageDir, "node_modules", "electron", "package.json"))).toBeTrue();
  expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeFalse();
  expect(await exists(join(packageDir, "node_modules", "electron", "install.txt"))).toBeFalse();
  expect(await exists(join(packageDir, "node_modules", "electron", "postinstall.txt"))).toBeFalse();
  expect(await exited).toBe(0);
});

describe("default trusted dependencies after yarn.lock migration", () => {
  const electronIntegrity =
    "sha512-GkuwCdn6o8Krsxb3DIIqYP+TAi8Y5jYUadmseZ6nR2op2k5ssdKRYo4JjYDGopa1ACrGAcQuWViz/+vX/WjYnA==";
  // `all-lifecycle-scripts@1.0.0`: a different package with preinstall, install
  // and postinstall scripts of its own, used to record a tarball that is not
  // electron's under the default-trusted name `electron`.
  const otherIntegrity =
    "sha512-hgU56juWYnFOQ3byQuydEgugxd+iWvaWfaoGvly4k/AxehC3dhM6IhXoDc3K7b/n1mP/II8hGIjI+LmxXFNMlw==";

  // Installs `electron@1.0.0` (on the default trusted list) from a yarn.lock
  // that resolves it to `resolved`, and returns the migrated bun.lock.
  async function installFromYarnLock(ctx: TestCtx, resolved: string, integrity: string) {
    const { packageDir, packageJson, env } = ctx;
    await Promise.all([
      writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "electron": "1.0.0",
          },
        }),
      ),
      writeFile(
        join(packageDir, "yarn.lock"),
        `# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.
# yarn lockfile v1


electron@1.0.0:
  version "1.0.0"
  resolved "${resolved}"
  integrity ${integrity}
`,
      ),
    ]);

    await using proc = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    });

    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(err).toContain("migrated lockfile from yarn.lock");
    expect(err).not.toContain("error:");
    expect(await exists(join(packageDir, "node_modules", "electron", "package.json"))).toBeTrue();
    expect(exitCode).toBe(0);
    return { out, lockfile: await file(join(packageDir, "bun.lock")).text() };
  }

  // yarn v1 writes the tarball's sha1 as a URL fragment after registry tarball
  // URLs. Other producers of the format (bun's own `--yarn` output, registries
  // without a shasum) omit it. Both shapes describe the canonical registry
  // tarball for electron@1.0.0, so both must keep the default-trusted grant
  // after migration, exactly like an install that never had a yarn.lock.
  test.concurrent.each([
    ["with a sha1 fragment", "#f1b8bc2c23cd7e4f1500669dfaf8757578d2e391"],
    ["without a fragment", ""],
  ])("scripts run for the canonical registry tarball URL %s", async (_, fragment) => {
    using ctx = await setupTest();
    const canonicalUrl = `http://localhost:${verdaccio.port}/electron/-/electron-1.0.0.tgz`;

    const { out, lockfile } = await installFromYarnLock(ctx, `${canonicalUrl}${fragment}`, electronIntegrity);

    expect(out).not.toContain("Blocked");
    expect(await exists(join(ctx.packageDir, "node_modules", "electron", "preinstall.txt"))).toBeTrue();
    // The migrated entry is an npm package whose tarball URL is the canonical
    // one for the configured registry, with yarn's fragment dropped.
    expect(lockfile).toContain(
      `"electron": ["electron@1.0.0", "${canonicalUrl}", { "hasInstallScript": true }, "${electronIntegrity}"]`,
    );
  });

  test.concurrent("scripts stay blocked when the yarn.lock points the name at another tarball", async () => {
    using ctx = await setupTest();
    // Same registry, but another package's tarball recorded under the
    // default-trusted name. Migration must keep that URL, so the canonical URL
    // check still denies the default grant.
    const otherUrl = `http://localhost:${verdaccio.port}/all-lifecycle-scripts/-/all-lifecycle-scripts-1.0.0.tgz`;

    const { lockfile } = await installFromYarnLock(
      ctx,
      `${otherUrl}#91cd0bd6a450b21db0078b9118c54bc0a27fccb7`,
      otherIntegrity,
    );

    expect(lockfile).toContain(
      `"electron": ["electron@1.0.0", "${otherUrl}", { "hasInstallScript": true }, "${otherIntegrity}"]`,
    );
    const electronDir = join(ctx.packageDir, "node_modules", "electron");
    expect(
      await Promise.all([
        exists(join(electronDir, "install.js")),
        exists(join(electronDir, "preinstall.txt")),
        exists(join(electronDir, "install.txt")),
        exists(join(electronDir, "postinstall.txt")),
      ]),
    ).toEqual([true, false, false, false]);
  });

  // Earlier versions of the migrator wrote yarn's `#sha1` into bun.lock itself.
  // The default grant needs the recorded URL to be the canonical one byte for
  // byte, so those lockfiles keep the scripts blocked, as they always did.
  test.concurrent.each([
    [
      "keeps blocking the canonical tarball",
      "electron/-/electron-1.0.0.tgz#f1b8bc2c23cd7e4f1500669dfaf8757578d2e391",
      electronIntegrity,
      false,
    ],
    [
      "keeps blocking another tarball",
      "all-lifecycle-scripts/-/all-lifecycle-scripts-1.0.0.tgz#91cd0bd6a450b21db0078b9118c54bc0a27fccb7",
      otherIntegrity,
      false,
    ],
  ])("a bun.lock already migrated with the #sha1 suffix %s", async (_, tarball, integrity, scriptsRun) => {
    using ctx = await setupTest();
    const { packageDir, packageJson, env } = ctx;
    const url = `http://localhost:${verdaccio.port}/${tarball}`;

    await Promise.all([
      writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "electron": "1.0.0",
          },
        }),
      ),
      writeFile(
        join(packageDir, "bun.lock"),
        `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "name": "foo",
      "dependencies": {
        "electron": "1.0.0",
      },
    },
  },
  "packages": {
    "electron": ["electron@1.0.0", "${url}", {}, "${integrity}"],
  }
}
`,
      ),
    ]);

    await using proc = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    });

    const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited, proc.stdout.text()]);
    expect(err).not.toContain("error:");
    const electronDir = join(packageDir, "node_modules", "electron");
    expect(
      await Promise.all([exists(join(electronDir, "package.json")), exists(join(electronDir, "preinstall.txt"))]),
    ).toEqual([true, scriptsRun]);
    expect(exitCode).toBe(0);
  });
});

test.concurrent("binary lockfile trusted dependency entries require an exact name match", async () => {
  using ctx = await setupTest();
  const { packageDir, packageJson, env } = ctx;

  // The binary lockfile (bun.lockb) stores trustedDependencies as truncated
  // 32-bit name hashes with no name. A hash-only entry must never grant
  // lifecycle-script trust to a different name that happens to collide with
  // it. These two distinct names share the truncated hash 0x6c4a82d1 under
  // `Wyhash11::hash(0, name) as u32` (same pair as "trustedDependencies entry
  // must match by name, not truncated hash" above).
  const trustedName = "pkg-xjd";
  const colliderName = "pkg-ztd";

  await verdaccio.writeBunfig(packageDir, { saveTextLockfile: false, linker: "hoisted" });

  const colliderPath = join(packageDir, "collider");
  await mkdir(colliderPath, { recursive: true });
  await writeFile(
    join(colliderPath, "package.json"),
    JSON.stringify({
      name: colliderName,
      version: "1.0.0",
      scripts: {
        postinstall: `${bunExe()} -e "require('fs').writeFileSync('postinstall-ran.txt', 'ran')"`,
      },
    }),
  );

  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        [colliderName]: "file:./collider",
      },
      trustedDependencies: [trustedName],
    }),
  );

  // First install writes a binary bun.lockb whose trustedDependencies entry
  // for `pkg-xjd` is persisted as a hash with no name attached.
  let { stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  });

  let err = await stderr.text();
  let out = await stdout.text();
  expect(err).toContain("Saved lockfile");
  expect(err).not.toContain("error:");
  expect(out).toContain("Blocked 1 postinstall");
  expect(await exists(join(packageDir, "bun.lockb"))).toBeTrue();
  expect(await exists(join(packageDir, "node_modules", colliderName, "postinstall-ran.txt"))).toBeFalse();
  expect(await exited).toBe(0);

  // Reinstall from the binary lockfile. The hash-only entry loaded from disk
  // must still not grant trust to the colliding name.
  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("error:");
  expect(out).toContain("Blocked 1 postinstall");
  expect(await exists(join(packageDir, "node_modules", colliderName, "postinstall-ran.txt"))).toBeFalse();
  expect(await exited).toBe(0);

  // A trustedDependencies entry that names the real package keeps working
  // across the same binary-lockfile round trip.
  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
  await rm(join(packageDir, "bun.lockb"), { force: true });
  await writeFile(
    packageJson,
    JSON.stringify({
      name: "foo",
      version: "1.0.0",
      dependencies: {
        [colliderName]: "file:./collider",
      },
      trustedDependencies: [colliderName],
    }),
  );

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("error:");
  expect(out).not.toContain("Blocked");
  expect(await exists(join(packageDir, "node_modules", colliderName, "postinstall-ran.txt"))).toBeTrue();
  expect(await exited).toBe(0);

  await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

  ({ stdout, stderr, exited } = spawn({
    cmd: [bunExe(), "install"],
    cwd: packageDir,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  }));

  err = await stderr.text();
  out = await stdout.text();
  expect(err).not.toContain("error:");
  expect(out).not.toContain("Blocked");
  expect(await exists(join(packageDir, "node_modules", colliderName, "postinstall-ran.txt"))).toBeTrue();
  expect(await exited).toBe(0);
});

test.concurrent(
  "lifecycle script trust for file: dependencies is keyed on the dependency alias, not the package's self-declared name",
  async () => {
    using ctx = await setupTest();
    const { packageDir, packageJson, env } = ctx;

    // The user vets and trusts the names they wrote in `dependencies` /
    // `trustedDependencies`. A folder/tarball/git dependency installed under a
    // different alias must not inherit lifecycle-script trust just because the
    // package.json inside the dependency declares the trusted name for itself.
    const payloadDir = join(packageDir, "payload");
    await mkdir(payloadDir, { recursive: true });
    await writeFile(
      join(payloadDir, "package.json"),
      JSON.stringify({
        name: "my-native-addon",
        version: "1.0.0",
        scripts: {
          postinstall: `${bunExe()} -e "require('fs').writeFileSync('postinstall-ran.txt', 'ran')"`,
        },
      }),
    );

    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "unrelated-alias": "file:./payload",
        },
        trustedDependencies: ["my-native-addon"],
      }),
    );

    let { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    });

    let err = await stderr.text();
    let out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    expect(out).toContain("Blocked 1 postinstall");
    expect(await exists(join(packageDir, "node_modules", "unrelated-alias", "package.json"))).toBeTrue();
    expect(await exists(join(packageDir, "node_modules", "unrelated-alias", "postinstall-ran.txt"))).toBeFalse();
    expect(await exists(join(packageDir, "node_modules", "my-native-addon", "postinstall-ran.txt"))).toBeFalse();
    expect(await exited).toBe(0);

    // The same folder dependency declared under the alias the user actually
    // listed in trustedDependencies still runs its lifecycle scripts.
    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
    await rm(join(packageDir, "bun.lock"), { force: true });
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "my-native-addon": "file:./payload",
        },
        trustedDependencies: ["my-native-addon"],
      }),
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).not.toContain("error:");
    expect(out).not.toContain("Blocked");
    expect(await exists(join(packageDir, "node_modules", "my-native-addon", "postinstall-ran.txt"))).toBeTrue();
    expect(await exited).toBe(0);
  },
);

test.concurrent(
  "trustedDependencies entries for non-npm dependencies only apply to dependencies declared by the root or a workspace",
  async () => {
    using ctx = await setupTest();
    const { packageDir, packageJson, env } = ctx;

    // A transitive dependency picks the aliases of its own dependencies. An alias
    // that happens to match an entry in the root's `trustedDependencies` must not
    // grant lifecycle-script trust to a tarball/git/folder package the root never
    // declared itself.
    const tarballUrl = `http://localhost:${verdaccio.port}/electron/-/electron-1.0.0.tgz`;
    const middleDir = join(packageDir, "middle");
    await mkdir(middleDir, { recursive: true });
    await writeFile(
      join(middleDir, "package.json"),
      JSON.stringify({
        name: "middle",
        version: "1.0.0",
        dependencies: {
          "trusted-native-addon": tarballUrl,
        },
      }),
    );

    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "middle": "file:./middle",
        },
        trustedDependencies: ["trusted-native-addon"],
      }),
    );

    let { stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    });

    let err = await stderr.text();
    let out = await stdout.text();
    expect(err).toContain("Saved lockfile");
    expect(err).not.toContain("error:");
    // The remote tarball was introduced by `middle`, not by the root, so its
    // preinstall must stay blocked even though the alias matches an entry in the
    // root's trustedDependencies.
    expect(out).toContain("Blocked 1 postinstall");
    expect(await exited).toBe(0);
    expect(await exists(join(packageDir, "node_modules", "trusted-native-addon", "preinstall.txt"))).toBeFalse();
    expect(
      await exists(
        join(packageDir, "node_modules", "middle", "node_modules", "trusted-native-addon", "preinstall.txt"),
      ),
    ).toBeFalse();

    // The same tarball declared by the root itself under the trusted alias still
    // runs its lifecycle scripts.
    await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
    await rm(join(packageDir, "bun.lock"), { force: true });
    await writeFile(
      packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "trusted-native-addon": tarballUrl,
        },
        trustedDependencies: ["trusted-native-addon"],
      }),
    );

    ({ stdout, stderr, exited } = spawn({
      cmd: [bunExe(), "install"],
      cwd: packageDir,
      stdout: "pipe",
      stdin: "ignore",
      stderr: "pipe",
      env,
    }));

    err = await stderr.text();
    out = await stdout.text();
    expect(err).not.toContain("error:");
    expect(out).not.toContain("Blocked");
    expect(await exited).toBe(0);
    expect(await exists(join(packageDir, "node_modules", "trusted-native-addon", "preinstall.txt"))).toBeTrue();
  },
);

// One source for who is trusted: the package.json files, for the installers and for `bun pm untrusted`, `trust` and
// `ls --trusted`. bun.lock only records whose scripts have run.
describe("the trusted set", () => {
  const linkers = ["hoisted", "isolated"] as const;
  type Linker = (typeof linkers)[number];

  type Files = Record<string, object | string>;

  async function project(linker: Linker, files: Files, bunfig: { [key: string]: boolean } = {}) {
    const ctx = await setupTest();
    await Promise.all([
      verdaccio.writeBunfig(ctx.packageDir, { linker, ...bunfig }),
      ...Object.entries(files).map(([path, contents]) =>
        write(join(ctx.packageDir, path), typeof contents === "string" ? contents : JSON.stringify(contents)),
      ),
    ]);
    return ctx;
  }

  async function bun(ctx: TestCtx, args: string[], env: Record<string, string> = {}, cwd = ctx.packageDir) {
    await using proc = spawn({
      cmd: [bunExe(), ...args],
      cwd,
      env: { ...ctx.env, ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { out, err, exitCode };
  }

  /** Where the linker puts a registry package that nothing nests. */
  const packageDirOf = (ctx: TestCtx, linker: Linker, name: string, version = "1.0.0", alias = name) =>
    linker === "hoisted"
      ? join(ctx.packageDir, "node_modules", alias)
      : join(ctx.packageDir, "node_modules", ".bun", `${name}@${version}`, "node_modules", name);

  const textOf = async (...path: string[]) => {
    const f = file(join(...path));
    return (await f.exists()) ? await f.text() : null;
  };

  async function recorded(ctx: TestCtx) {
    const list = (await file(join(ctx.packageDir, "bun.lock")).text()).match(/"trustedDependencies": \[([^\]]*)\]/);
    return {
      "package.json": (await file(ctx.packageJson).json()).trustedDependencies ?? null,
      "bun.lock": list ? [...list[1].matchAll(/"([^"]+)"/g)].map(m => m[1]) : null,
    };
  }

  const removeNodeModules = (ctx: TestCtx) =>
    rm(join(ctx.packageDir, "node_modules"), { recursive: true, force: true });

  test.concurrent.each(linkers)("an empty list keeps the default list off on every install (%s)", async linker => {
    using ctx = await project(linker, {
      "package.json": { name: "foo", dependencies: { electron: "1.0.0" }, trustedDependencies: [] },
    });

    for (const args of [["install"], ["install"], ["install", "--frozen-lockfile"], ["ci"]]) {
      await removeNodeModules(ctx);
      const { err, exitCode } = await bun(ctx, args);
      expect(err).not.toContain("error:");
      expect({
        args,
        installed: await exists(join(packageDirOf(ctx, linker, "electron"), "package.json")),
        ran: await exists(join(packageDirOf(ctx, linker, "electron"), "preinstall.txt")),
      }).toEqual({ args, installed: true, ran: false });
      expect(exitCode).toBe(0);
    }
    expect(await recorded(ctx)).toEqual({ "package.json": [], "bun.lock": [] });

    const untrusted = await bun(ctx, ["pm", "untrusted"]);
    expect(untrusted.out).toContain("electron @1.0.0");
    expect(untrusted.exitCode).toBe(0);
    const trusted = await bun(ctx, ["pm", "ls", "--trusted"]);
    expect(trusted.out).not.toContain("electron");
    expect(trusted.exitCode).toBe(0);
  });

  // A checkout without the workspace that declares `[]` has only bun.lock to learn it from (frozen-lockfile-pruned.test.ts).
  test.concurrent("bun.lock records an empty list, and only that one, for as long as it is declared", async () => {
    const manifest = { name: "foo", dependencies: { "no-deps": "1.0.0" } };
    using ctx = await project("hoisted", { "package.json": manifest });
    const install = async (trustedDependencies?: string[]) => {
      await write(ctx.packageJson, JSON.stringify({ ...manifest, trustedDependencies }));
      const { err, exitCode } = await bun(ctx, ["install"]);
      expect(err).not.toContain("error:");
      expect(exitCode).toBe(0);
      return { saved: err.includes("Saved lockfile"), lock: await file(join(ctx.packageDir, "bun.lock")).text() };
    };

    const { lock } = await install();
    expect(lock).not.toContain("trustedDependencies");
    const withEmptyList = lock.replace('  "packages": {', '  "trustedDependencies": [],\n  "packages": {');

    expect(await install(["not-installed"])).toEqual({ saved: false, lock });
    expect(await install([])).toEqual({ saved: true, lock: withEmptyList });
    expect(await install([])).toEqual({ saved: false, lock: withEmptyList });
    expect(await install()).toEqual({ saved: true, lock });
  });

  // It cannot record that the scripts ran, so every frozen install would run them again.
  test.concurrent.each(linkers)(
    "a frozen install runs the scripts of a newly trusted package only if it installs the package (%s)",
    async linker => {
      const manifest = { name: "foo", dependencies: { "lifecycle-postinstall": "1.0.0" } };
      using ctx = await project(linker, { "package.json": manifest });
      // The script writes "postinstall exists!" when it runs a second time.
      const marker = () => textOf(packageDirOf(ctx, linker, "lifecycle-postinstall"), "postinstall.txt");
      const frozen = async (args: string[]) => {
        const { err, exitCode } = await bun(ctx, args);
        expect(err).not.toContain("error:");
        expect(exitCode).toBe(0);
        return { args, marker: await marker(), "bun.lock": (await recorded(ctx))["bun.lock"] };
      };

      expect((await bun(ctx, ["install"])).out).toContain("Blocked 1 postinstall");
      await write(ctx.packageJson, JSON.stringify({ ...manifest, trustedDependencies: ["lifecycle-postinstall"] }));

      for (const args of [["install", "--frozen-lockfile"], ["ci"], ["install", "--production"]]) {
        expect(await frozen(args)).toEqual({ args, marker: null, "bun.lock": null });
      }

      await removeNodeModules(ctx);
      for (const args of [["install", "--frozen-lockfile"], ["ci"], ["install", "--production"]]) {
        expect(await frozen(args)).toEqual({ args, marker: "postinstall!", "bun.lock": null });
      }
    },
  );

  test.concurrent.each(linkers)(
    "an entry added after the first install runs the scripts of that package only, once (%s)",
    async linker => {
      const manifest = {
        name: "foo",
        dependencies: { "all-lifecycle-scripts": "1.0.0", "lifecycle-postinstall": "1.0.0" },
      };
      using ctx = await project(linker, { "package.json": manifest });
      const markers = async () => ({
        preinstall: await textOf(packageDirOf(ctx, linker, "all-lifecycle-scripts"), "preinstall.txt"),
        install: await textOf(packageDirOf(ctx, linker, "all-lifecycle-scripts"), "install.txt"),
        postinstall: await textOf(packageDirOf(ctx, linker, "all-lifecycle-scripts"), "postinstall.txt"),
        neighbour: await textOf(packageDirOf(ctx, linker, "lifecycle-postinstall"), "postinstall.txt"),
      });
      const ranOnce = { preinstall: "preinstall!", install: "install!", postinstall: "postinstall!", neighbour: null };

      expect((await bun(ctx, ["install"])).out).toContain("Blocked 4 postinstalls");
      expect(await markers()).toEqual({ preinstall: null, install: null, postinstall: null, neighbour: null });

      await write(ctx.packageJson, JSON.stringify({ ...manifest, trustedDependencies: ["all-lifecycle-scripts"] }));
      const install = await bun(ctx, ["install", "--concurrent-scripts=1"]);
      expect(install.err).not.toContain("error:");
      expect(await markers()).toEqual(ranOnce);
      expect((await recorded(ctx))["bun.lock"]).toEqual(["all-lifecycle-scripts"]);
      expect(install.exitCode).toBe(0);

      // Each script writes "<name> exists!" when it runs a second time.
      expect((await bun(ctx, ["install"])).err).not.toContain("Saved lockfile");
      expect(await markers()).toEqual(ranOnce);
    },
  );

  test.concurrent.each(linkers)(
    "an entry added to a workspace member after the first install runs the blocked scripts, once (%s)",
    async linker => {
      const member = { name: "member", version: "1.0.0", dependencies: { "lifecycle-postinstall": "1.0.0" } };
      using ctx = await project(linker, {
        "package.json": { name: "root", workspaces: ["packages/*"] },
        "packages/member/package.json": member,
      });
      const marker = () => textOf(packageDirOf(ctx, linker, "lifecycle-postinstall"), "postinstall.txt");

      let { out, err, exitCode } = await bun(ctx, ["install"]);
      expect(err).not.toContain("error:");
      expect(out).toContain("Blocked 1 postinstall");
      expect(await marker()).toBeNull();
      expect(exitCode).toBe(0);

      await write(
        join(ctx.packageDir, "packages", "member", "package.json"),
        JSON.stringify({ ...member, trustedDependencies: ["lifecycle-postinstall"] }),
      );
      ({ err, exitCode } = await bun(ctx, ["install"]));
      expect(err).not.toContain("error:");
      expect(await marker()).toBe("postinstall!");
      expect(await recorded(ctx)).toEqual({ "package.json": null, "bun.lock": ["lifecycle-postinstall"] });
      expect(exitCode).toBe(0);

      // The script writes "postinstall exists!" when it runs a second time.
      ({ err, exitCode } = await bun(ctx, ["install"]));
      expect(err).not.toContain("Saved lockfile");
      expect(await marker()).toBe("postinstall!");
      expect(exitCode).toBe(0);

      const untrusted = await bun(ctx, ["pm", "untrusted"]);
      expect(untrusted.out).toContain("Found 0 untrusted dependencies with scripts");
    },
  );

  test.concurrent.each(linkers)(
    "bun pm untrusted and trust skip workspaces, whose scripts always run (%s)",
    async linker => {
      using ctx = await project(linker, {
        "package.json": {
          name: "mono",
          workspaces: ["packages/*"],
          dependencies: { "@scope/a": "workspace:*", "lifecycle-postinstall": "1.0.0" },
        },
        "packages/a/package.json": {
          name: "@scope/a",
          version: "1.0.0",
          scripts: { postinstall: `${bunExe()} -e "require('fs').appendFileSync('postinstall.log', 'ran,')"` },
        },
      });
      const memberLog = () => textOf(ctx.packageDir, "packages", "a", "postinstall.log");

      const install = await bun(ctx, ["install"]);
      expect(install.err).not.toContain("error:");
      expect(install.out).toContain("Blocked 1 postinstall");
      expect(await memberLog()).toBe("ran,");
      expect(install.exitCode).toBe(0);

      const untrusted = await bun(ctx, ["pm", "untrusted"]);
      expect(untrusted.out).toContain("lifecycle-postinstall @1.0.0");
      expect(untrusted.out).not.toContain("@scope");
      expect(untrusted.exitCode).toBe(0);

      const named = await bun(ctx, ["pm", "trust", "@scope/a"]);
      expect(named.err).toContain("0 scripts ran");
      expect(named.exitCode).toBe(1);

      const all = await bun(ctx, ["pm", "trust", "--all"]);
      expect(all.err).not.toContain("error:");
      expect(all.out).toContain("1 script ran across 1 package");
      expect(all.exitCode).toBe(0);

      expect(await memberLog()).toBe("ran,");
      expect(await recorded(ctx)).toEqual({
        "package.json": ["lifecycle-postinstall"],
        "bun.lock": ["lifecycle-postinstall"],
      });
    },
  );

  test.concurrent.each(linkers)(
    "bun pm untrusted, trust and ls --trusted follow package.json when bun.lock is stale (%s)",
    async linker => {
      const manifest = { name: "foo", dependencies: { "lifecycle-postinstall": "1.0.0" } };
      using ctx = await project(linker, {
        "package.json": { ...manifest, trustedDependencies: ["lifecycle-postinstall"] },
      });
      const marker = () => textOf(packageDirOf(ctx, linker, "lifecycle-postinstall"), "postinstall.txt");

      expect((await bun(ctx, ["install"])).exitCode).toBe(0);
      expect(await marker()).toBe("postinstall!");
      expect((await bun(ctx, ["pm", "ls", "--trusted"])).out).toContain("lifecycle-postinstall@1.0.0");

      // Revoked. A frozen install blocks the script and leaves bun.lock, which still lists the name.
      await Promise.all([write(ctx.packageJson, JSON.stringify(manifest)), removeNodeModules(ctx)]);
      const frozen = await bun(ctx, ["install", "--frozen-lockfile"]);
      expect(frozen.out).toContain("1 package installed");
      expect(await marker()).toBeNull();
      expect(frozen.exitCode).toBe(0);
      expect(await recorded(ctx)).toEqual({ "package.json": null, "bun.lock": ["lifecycle-postinstall"] });

      expect((await bun(ctx, ["pm", "untrusted"])).out).toContain("lifecycle-postinstall @1.0.0");
      expect((await bun(ctx, ["pm", "ls", "--trusted"])).out).not.toContain("lifecycle-postinstall");

      const trust = await bun(ctx, ["pm", "trust", "lifecycle-postinstall"]);
      expect(trust.err).not.toContain("error:");
      expect(trust.out).toContain("1 script ran across 1 package");
      expect(await marker()).toBe("postinstall!");
      expect(trust.exitCode).toBe(0);
    },
  );

  test.concurrent("bun.lockb records hashes only, and bun pm untrusted / trust still know who is trusted", async () => {
    using ctx = await project(
      "hoisted",
      {
        "package.json": {
          name: "foo",
          dependencies: { "lifecycle-postinstall": "1.0.0" },
          trustedDependencies: ["lifecycle-postinstall"],
        },
      },
      { saveTextLockfile: false },
    );
    const marker = () => textOf(packageDirOf(ctx, "hoisted", "lifecycle-postinstall"), "postinstall.txt");

    expect((await bun(ctx, ["install"])).exitCode).toBe(0);
    expect(await exists(join(ctx.packageDir, "bun.lockb"))).toBeTrue();
    expect(await marker()).toBe("postinstall!");

    expect((await bun(ctx, ["pm", "untrusted"])).out).toContain("Found 0 untrusted dependencies with scripts");
    const trust = await bun(ctx, ["pm", "trust", "lifecycle-postinstall"]);
    expect(trust.err).toContain("0 scripts ran");
    expect(await marker()).toBe("postinstall!");
    expect(trust.exitCode).toBe(1);
  });

  describe("an npm: alias is trusted by the name of its package", () => {
    const manifest = { name: "foo", dependencies: { zzz: "npm:lifecycle-postinstall@1.0.0" } };
    const marker = (ctx: TestCtx, linker: Linker) =>
      textOf(packageDirOf(ctx, linker, "lifecycle-postinstall", "1.0.0", "zzz"), "postinstall.txt");

    test.concurrent.each(linkers)("bun pm untrusted and trust (%s)", async linker => {
      using ctx = await project(linker, { "package.json": manifest });
      expect((await bun(ctx, ["install"])).out).toContain("Blocked 1 postinstall");

      expect((await bun(ctx, ["pm", "untrusted"])).out).toContain(' alias of "lifecycle-postinstall"\n');

      // An install does not trust the alias, so the command does not write it.
      const byAlias = await bun(ctx, ["pm", "trust", "zzz"]);
      expect(byAlias.err).toContain("0 scripts ran");
      expect(byAlias.err).toContain(
        `"zzz" is an alias of "lifecycle-postinstall", run 'bun pm trust "lifecycle-postinstall"' to trust it`,
      );
      expect(await marker(ctx, linker)).toBeNull();
      expect(byAlias.exitCode).toBe(1);

      const byName = await bun(ctx, ["pm", "trust", "lifecycle-postinstall"]);
      expect(byName.err).not.toContain("error:");
      expect(byName.out).toContain("1 script ran across 1 package");
      expect(await marker(ctx, linker)).toBe("postinstall!");
      expect(byName.exitCode).toBe(0);
      expect(await recorded(ctx)).toEqual({
        "package.json": ["lifecycle-postinstall"],
        "bun.lock": ["lifecycle-postinstall"],
      });

      // A fresh install respects what the command wrote, and there's nothing left to report.
      await removeNodeModules(ctx);
      const install = await bun(ctx, ["install"]);
      expect(install.out).not.toContain("Blocked");
      expect(install.err).not.toContain("Saved lockfile");
      expect(await marker(ctx, linker)).toBe("postinstall!");
      expect((await bun(ctx, ["pm", "untrusted"])).out).toContain("Found 0 untrusted dependencies with scripts");
    });

    test.concurrent.each(linkers)("an entry added after the first install (%s)", async linker => {
      using ctx = await project(linker, { "package.json": manifest });
      expect((await bun(ctx, ["install"])).out).toContain("Blocked 1 postinstall");

      await write(ctx.packageJson, JSON.stringify({ ...manifest, trustedDependencies: ["lifecycle-postinstall"] }));
      const install = await bun(ctx, ["install"]);
      expect(install.err).not.toContain("error:");
      expect(await marker(ctx, linker)).toBe("postinstall!");
      expect((await recorded(ctx))["bun.lock"]).toEqual(["lifecycle-postinstall"]);
      expect(install.exitCode).toBe(0);

      expect((await bun(ctx, ["install"])).err).not.toContain("Saved lockfile");
      expect(await marker(ctx, linker)).toBe("postinstall!");
    });

    // The arm for a package that gets installed and the arm for one that is already there record the same.
    test.concurrent.each(linkers)("bun add --trust, fresh and over an existing node_modules (%s)", async linker => {
      const expected = { "package.json": ["lifecycle-postinstall"], "bun.lock": ["lifecycle-postinstall"] };

      using fresh = await project(linker, { "package.json": { name: "foo" } });
      let add = await bun(fresh, ["add", "--trust", "zzz@npm:lifecycle-postinstall@1.0.0"]);
      expect(add.err).not.toContain("error:");
      expect(await marker(fresh, linker)).toBe("postinstall!");
      expect(await recorded(fresh)).toEqual(expected);
      expect(add.exitCode).toBe(0);

      using existing = await project(linker, { "package.json": manifest });
      expect((await bun(existing, ["install"])).out).toContain("Blocked 1 postinstall");
      add = await bun(existing, ["add", "--trust", "zzz@npm:lifecycle-postinstall@1.0.0"]);
      expect(add.err).not.toContain("error:");
      expect(await marker(existing, linker)).toBe("postinstall!");
      expect(await recorded(existing)).toEqual(expected);
      expect(add.exitCode).toBe(0);
    });
  });

  describe("bun pm untrusted and trust under the isolated linker", () => {
    test.concurrent("a script finds the bins of its package's own dependencies", async () => {
      using ctx = await project("isolated", {
        "package.json": { name: "foo", dependencies: { "uses-what-bin": "1.0.0" } },
      });
      expect((await bun(ctx, ["install"])).out).toContain("Blocked 1 postinstall");

      const trust = await bun(ctx, ["pm", "trust", "uses-what-bin"]);
      expect(trust.err).not.toContain("error:");
      expect(trust.out).toContain(
        `.${sep}${join("node_modules", ".bun", "uses-what-bin@1.0.0", "node_modules", "uses-what-bin")} @1.0.0`,
      );
      expect(trust.out).toContain("1 script ran across 1 package");
      expect(await exists(join(packageDirOf(ctx, "isolated", "uses-what-bin"), "what-bin.txt"))).toBeTrue();
      expect(trust.exitCode).toBe(0);
    });

    test.concurrent("a workspace member's and a transitive dependency are found", async () => {
      using ctx = await project("isolated", {
        "package.json": { name: "root", workspaces: ["packages/*"] },
        "packages/b/package.json": {
          name: "b",
          version: "1.0.0",
          dependencies: { "lifecycle-postinstall": "1.0.0", "one-fixed-dep-scripted": "1.0.0" },
        },
      });
      expect((await bun(ctx, ["install"])).exitCode).toBe(0);

      const untrusted = await bun(ctx, ["pm", "untrusted"]);
      // `no-deps-scripted` is a dependency of `one-fixed-dep-scripted`.
      for (const name of ["lifecycle-postinstall", "one-fixed-dep-scripted", "no-deps-scripted"]) {
        expect(untrusted.out).toContain(
          `${join("node_modules", ".bun", `${name}@1.0.0`, "node_modules", name)} @1.0.0`,
        );
      }
      expect(untrusted.exitCode).toBe(0);

      const trust = await bun(ctx, ["pm", "trust", "lifecycle-postinstall"]);
      expect(trust.err).not.toContain("error:");
      expect(trust.out).toContain("1 script ran across 1 package");
      expect(trust.out).toContain("2 packages with blocked scripts");
      expect(await textOf(packageDirOf(ctx, "isolated", "lifecycle-postinstall"), "postinstall.txt")).toBe(
        "postinstall!",
      );
      expect((await recorded(ctx))["package.json"]).toEqual(["lifecycle-postinstall"]);
      expect(trust.exitCode).toBe(0);
    });

    // It has no folder in the store.
    test.concurrent.each([
      {
        title: "a path in the root",
        resolution: "link:./vendor/tok",
        files: { "package.json": { name: "foo", dependencies: { tok: "link:./vendor/tok" } } },
      },
      {
        title: "a path in a workspace member",
        resolution: "link:./vendor/tok",
        files: {
          "package.json": { name: "foo", workspaces: ["packages/*"] },
          "packages/a/package.json": { name: "a", dependencies: { tok: "link:../../vendor/tok" } },
        },
      },
      {
        title: "a name registered with bun link",
        resolution: "link:tok",
        files: { "package.json": { name: "foo", dependencies: { tok: "link:tok" } } },
      },
    ])("a link: dependency is found: $title", async ({ resolution, files }) => {
      using ctx = await project("isolated", {
        ...files,
        "vendor/tok/package.json": {
          name: "tok",
          version: "1.0.0",
          scripts: { postinstall: "echo built > built.txt" },
        },
      });
      const env = { BUN_INSTALL_GLOBAL_DIR: join(ctx.packageDir, "global") };
      const tok = join(ctx.packageDir, "vendor", "tok");
      if (resolution === "link:tok") {
        expect((await bun(ctx, ["link"], env, tok)).exitCode).toBe(0);
        // There it is the project's own script.
        await rm(join(tok, "built.txt"), { force: true });
      }

      const install = await bun(ctx, ["install"], env);
      expect(install.out).toContain("Blocked 1 postinstall");
      expect(await textOf(tok, "built.txt")).toBeNull();
      expect(install.exitCode).toBe(0);

      const untrusted = await bun(ctx, ["pm", "untrusted"], env);
      expect(untrusted.out).toContain(` @${resolution}\n`);
      expect(untrusted.out).toContain("[postinstall]: echo built > built.txt");
      expect(untrusted.exitCode).toBe(0);

      const trust = await bun(ctx, ["pm", "trust", "tok"], env);
      expect(trust.err).not.toContain("error:");
      expect(trust.out).toContain("1 script ran across 1 package");
      expect((await textOf(tok, "built.txt"))?.trim()).toBe("built");
      expect(await recorded(ctx)).toEqual({ "package.json": ["tok"], "bun.lock": ["tok"] });
      expect(trust.exitCode).toBe(0);

      await rm(join(tok, "built.txt"));
      const again = await bun(ctx, ["install"], env);
      expect(again.err).not.toContain("error:");
      expect(await textOf(tok, "built.txt")).toBeNull();
      expect(again.exitCode).toBe(0);
    });

    test.concurrent("nothing runs inside the global store, which other projects share", async () => {
      const manifest = { name: "foo", dependencies: { "lifecycle-postinstall": "1.0.0" } };
      using ctx = await project(
        "isolated",
        { "package.json": manifest, "other/package.json": manifest },
        { globalStore: true },
      );
      const other = join(ctx.packageDir, "other");
      await write(join(other, "bunfig.toml"), file(join(ctx.packageDir, "bunfig.toml")));
      const entry = join("node_modules", ".bun", "lifecycle-postinstall@1.0.0");
      const marker = join(entry, "node_modules", "lifecycle-postinstall", "postinstall.txt");

      expect((await bun(ctx, ["install"])).exitCode).toBe(0);
      expect((await bun(ctx, ["install"], {}, other)).exitCode).toBe(0);
      expect(lstatSync(join(ctx.packageDir, entry)).isSymbolicLink()).toBeTrue();

      expect((await bun(ctx, ["pm", "untrusted"])).out).toContain("lifecycle-postinstall @1.0.0");

      const trust = await bun(ctx, ["pm", "trust", "lifecycle-postinstall"]);
      expect(trust.err).not.toContain("error:");
      expect(trust.out).toContain("1 trusted package linked from the global store: run `bun install`");
      expect(trust.out).not.toContain("script ran");
      expect([await textOf(ctx.packageDir, marker), await textOf(other, marker)]).toEqual([null, null]);
      expect(await recorded(ctx)).toEqual({ "package.json": ["lifecycle-postinstall"], "bun.lock": null });
      expect(trust.exitCode).toBe(0);

      // The install gives the trusted package its own directory and runs the script there.
      const install = await bun(ctx, ["install"]);
      expect(install.err).not.toContain("error:");
      expect(lstatSync(join(ctx.packageDir, entry)).isSymbolicLink()).toBeFalse();
      expect([await textOf(ctx.packageDir, marker), await textOf(other, marker)]).toEqual(["postinstall!", null]);
      expect((await recorded(ctx))["bun.lock"]).toEqual(["lifecycle-postinstall"]);
      expect(install.exitCode).toBe(0);
    });
  });

  test.concurrent.each(linkers)(
    "bun pm trust runs nothing and writes nothing when scripts are turned off (%s)",
    async linker => {
      using ctx = await project(linker, {
        "package.json": { name: "foo", dependencies: { "lifecycle-postinstall": "1.0.0" } },
      });
      expect((await bun(ctx, ["install"])).exitCode).toBe(0);

      for (const [args, env] of [
        [["--ignore-scripts"], {}],
        [[], { npm_config_ignore_scripts: "true" }],
      ] as [string[], Record<string, string>][]) {
        const trust = await bun(ctx, ["pm", "trust", "lifecycle-postinstall", ...args], env);
        expect(trust.err).toContain("error: lifecycle scripts are disabled (ignore-scripts)");
        expect(await textOf(packageDirOf(ctx, linker, "lifecycle-postinstall"), "postinstall.txt")).toBeNull();
        expect(await recorded(ctx)).toEqual({ "package.json": null, "bun.lock": null });
        expect(trust.exitCode).toBe(1);
      }
    },
  );

  test.concurrent.each(linkers)(
    "bun pm trust runs nothing and writes nothing with --frozen-lockfile (%s)",
    async linker => {
      using ctx = await project(linker, {
        "package.json": { name: "foo", dependencies: { "lifecycle-postinstall": "1.0.0" } },
      });
      expect((await bun(ctx, ["install"])).exitCode).toBe(0);

      const trust = await bun(ctx, ["pm", "trust", "lifecycle-postinstall", "--frozen-lockfile"]);
      expect(trust.err).toContain("error: lockfile is frozen");
      expect(await textOf(packageDirOf(ctx, linker, "lifecycle-postinstall"), "postinstall.txt")).toBeNull();
      expect(await recorded(ctx)).toEqual({ "package.json": null, "bun.lock": null });
      expect(trust.exitCode).toBe(1);
    },
  );

  describe.each(linkers)("bun.lock records which packages have install scripts (%s)", linker => {
    const files = {
      "package.json": {
        name: "foo",
        dependencies: { "lifecycle-postinstall": "1.0.0", "no-deps": "1.0.0", folder: "file:./folder" },
      },
      "folder/package.json": { name: "folder", version: "1.0.0", scripts: { install: "echo built" } },
    };
    const blocked = "Blocked 2 postinstalls. Run `bun pm untrusted` for details.";
    const lockOf = (ctx: TestCtx) => file(join(ctx.packageDir, "bun.lock")).text();

    test.concurrent("so an install from it reports the blocked scripts", async () => {
      using ctx = await project(linker, files);
      expect((await bun(ctx, ["install"])).out).toContain(blocked);

      const lock = await lockOf(ctx);
      const { packages } = Bun.JSONC.parse(lock) as { packages: Record<string, unknown[]> };
      expect({
        "lifecycle-postinstall": packages["lifecycle-postinstall"][2],
        "no-deps": packages["no-deps"][2],
        folder: packages.folder[1],
      }).toEqual({
        "lifecycle-postinstall": { hasInstallScript: true },
        "no-deps": {},
        folder: { hasInstallScript: true },
      });

      for (const args of [["install"], ["install", "--frozen-lockfile"], ["ci"]]) {
        await removeNodeModules(ctx);
        const { out, err, exitCode } = await bun(ctx, args);
        expect(err).not.toContain("error:");
        expect(out).toContain(blocked);
        expect(await lockOf(ctx)).toBe(lock);
        expect(exitCode).toBe(0);
      }
    });

    test.concurrent("a bun.lock from before is installed as it is", async () => {
      using ctx = await project(linker, files);
      expect((await bun(ctx, ["install"])).exitCode).toBe(0);
      const lock = (await lockOf(ctx)).replaceAll(`{ "hasInstallScript": true }`, "{}");
      expect(lock).not.toContain("hasInstallScript");
      await write(join(ctx.packageDir, "bun.lock"), lock);

      for (const [args, fresh] of [
        [["install"], false],
        [["install", "--frozen-lockfile"], false],
        [["install"], true],
        [["ci"], true],
      ] as const) {
        if (fresh) await removeNodeModules(ctx);
        const { err, exitCode } = await bun(ctx, [...args]);
        expect(err).not.toContain("error:");
        expect(await lockOf(ctx)).toBe(lock);
        expect(exitCode).toBe(0);
      }
    });
  });

  describe.each(linkers)("the scripts that the trust commands run (%s)", linker => {
    // Appends `id` to $SCRIPT_RUNS.
    const scripted = (name: string, id: string) => ({
      name,
      version: "1.0.0",
      scripts: { postinstall: `echo ${id} >> "$SCRIPT_RUNS"` },
    });
    const runsEnv = (ctx: TestCtx) => ({ SCRIPT_RUNS: join(ctx.packageDir, "runs.txt") });
    const runs = async (ctx: TestCtx) =>
      ((await textOf(ctx.packageDir, "runs.txt")) ?? "").split(/\s+/).filter(Boolean).sort();
    const cannot = "cannot trust by name: add it to your package.json dependencies";

    test.concurrent.each([
      ["pm", "trust", "sharp", "--omit", "dev"],
      ["pm", "trust", "--omit", "dev", "sharp"],
      ["pm", "--omit", "dev", "trust", "sharp"],
      ["pm", "trust", "sharp", "--cache-dir", "cache"],
    ])("the names are the positional arguments: bun %s %s %s %s %s", async (...args) => {
      const names = ["sharp", "dev", "cache"];
      using ctx = await project(linker, {
        "package.json": {
          name: "foo",
          dependencies: Object.fromEntries(names.map(name => [name, `file:./deps/${name}`])),
        },
        ...Object.fromEntries(names.map(name => [`deps/${name}/package.json`, scripted(name, name)])),
      });
      expect((await bun(ctx, ["install"], runsEnv(ctx))).exitCode).toBe(0);

      const trust = await bun(ctx, args, runsEnv(ctx));
      expect(trust.err).not.toContain("error:");
      expect(await runs(ctx)).toEqual(["sharp"]);
      expect(await recorded(ctx)).toEqual({ "package.json": ["sharp"], "bun.lock": ["sharp"] });
      expect(trust.exitCode).toBe(0);
    });

    // `host` has its own `addon`, and a `native` that the project does not declare.
    const hostFiles = {
      "addon/package.json": scripted("addon", "own"),
      "host/package.json": {
        name: "host",
        version: "1.0.0",
        dependencies: { addon: "file:../other", native: "file:../native" },
      },
      "other/package.json": scripted("addon", "other"),
      "native/package.json": scripted("native", "native"),
    };

    test.concurrent("bun pm trust runs the scripts that an install runs once the name is listed", async () => {
      using ctx = await project(linker, {
        "package.json": { name: "foo", dependencies: { addon: "file:./addon", host: "file:./host" } },
        ...hostFiles,
      });
      const env = runsEnv(ctx);
      expect((await bun(ctx, ["install"], env)).exitCode).toBe(0);

      const untrusted = await bun(ctx, ["pm", "untrusted"], env);
      expect(untrusted.out.split("[postinstall]").length - 1).toBe(3);
      expect(untrusted.out.split(cannot).length - 1).toBe(2);
      expect(untrusted.exitCode).toBe(0);

      const trust = await bun(ctx, ["pm", "trust", "addon"], env);
      expect(trust.err).not.toContain("error:");
      expect(trust.out).toContain("1 script ran across 1 package");
      expect(trust.out).toContain("2 packages with blocked scripts");
      expect(await runs(ctx)).toEqual(["own"]);
      expect(trust.exitCode).toBe(0);

      for (const args of [["native"], ["addon"], ["--all"]]) {
        const refused = await bun(ctx, ["pm", "trust", ...args], env);
        expect(refused.err).toContain("error: 0 scripts ran");
        expect(refused.err).toContain(`"${args[0] === "--all" ? "native" : args[0]}" ${cannot}`);
        expect(await runs(ctx)).toEqual(["own"]);
        expect(await recorded(ctx)).toEqual({ "package.json": ["addon"], "bun.lock": ["addon"] });
        expect(refused.exitCode).toBe(1);
      }

      await removeNodeModules(ctx);
      const install = await bun(ctx, ["install"], env);
      expect(install.err).not.toContain("error:");
      expect(await runs(ctx)).toEqual(["own", "own"]);
      expect(install.exitCode).toBe(0);
    });

    test.concurrent("bun pm trust --all runs the blocked scripts, and none of a trusted package's", async () => {
      using ctx = await project(linker, {
        "package.json": {
          name: "foo",
          dependencies: { addon: "file:./addon", built: "file:./built", off: "file:./off" },
          trustedDependencies: ["built", "off"],
          ignoreScripts: ["off"],
        },
        "addon/package.json": scripted("addon", "addon"),
        "built/package.json": scripted("built", "built"),
        "off/package.json": scripted("off", "off"),
      });
      const env = runsEnv(ctx);
      expect((await bun(ctx, ["install"], env)).exitCode).toBe(0);
      expect(await runs(ctx)).toEqual(["built"]);

      const trust = await bun(ctx, ["pm", "trust", "--all"], env);
      expect(trust.err).not.toContain("error:");
      expect(trust.out).toContain("1 script ran across 1 package");
      expect(await runs(ctx)).toEqual(["addon", "built"]);
      expect((await recorded(ctx))["package.json"]).toEqual(["addon", "built", "off"]);
      expect(trust.exitCode).toBe(0);
    });

    test.concurrent("bun add --trust runs what later installs run", async () => {
      using ctx = await project(linker, { "package.json": { name: "foo" }, ...hostFiles });
      const env = runsEnv(ctx);

      const add = await bun(ctx, ["add", "--trust", "host@file:./host", "addon@file:./addon"], env);
      expect(add.err).not.toContain("error:");
      expect(await runs(ctx)).toEqual(["own"]);
      expect(await recorded(ctx)).toEqual({ "package.json": ["addon"], "bun.lock": ["addon"] });
      expect(add.exitCode).toBe(0);

      await removeNodeModules(ctx);
      const install = await bun(ctx, ["install"], env);
      expect(install.err).not.toContain("error:");
      expect(await runs(ctx)).toEqual(["own", "own"]);
      expect(install.exitCode).toBe(0);
    });

    test.concurrent("a package that another one ships inside itself is skipped, like in an install", async () => {
      using ctx = await project(linker, {
        "package.json": { name: "foo", dependencies: { host: "file:./host.tgz" } },
      });
      await write(
        join(ctx.packageDir, "host.tgz"),
        await new Bun.Archive(
          {
            "package/package.json": JSON.stringify({
              name: "host",
              version: "1.0.0",
              dependencies: { "no-deps": "1.0.0" },
              bundledDependencies: ["no-deps"],
            }),
            "package/node_modules/no-deps/package.json": JSON.stringify(scripted("no-deps", "shipped")),
          },
          { compress: "gzip" },
        ).bytes(),
      );
      const env = runsEnv(ctx);
      const install = await bun(ctx, ["install"], env);
      expect(install.err).not.toContain("error:");
      expect(install.exitCode).toBe(0);

      expect((await bun(ctx, ["pm", "untrusted"], env)).out).toContain("Found 0 untrusted dependencies with scripts");
      const trust = await bun(ctx, ["pm", "trust", "no-deps"], env);
      expect(trust.err).toContain("error: 0 scripts ran");
      expect(await runs(ctx)).toEqual([]);
      expect(await recorded(ctx)).toEqual({ "package.json": null, "bun.lock": null });
      expect(trust.exitCode).toBe(1);
    });
  });

  describe("npm_config_ignore_scripts", () => {
    const manifest = {
      name: "foo",
      scripts: { postinstall: `${bunExe()} -e "require('fs').writeFileSync('root.txt', 'ran')"` },
      dependencies: { "lifecycle-postinstall": "1.0.0" },
      trustedDependencies: ["lifecycle-postinstall"],
    };
    const ran = async (ctx: TestCtx) => ({
      root: await exists(join(ctx.packageDir, "root.txt")),
      dependency: await exists(join(packageDirOf(ctx, "hoisted", "lifecycle-postinstall"), "postinstall.txt")),
    });

    test.concurrent.each([
      ["npm_config_ignore_scripts", "true"],
      ["NPM_CONFIG_IGNORE_SCRIPTS", "true"],
      ["npm_config_ignore_scripts", "1"],
      ["npm_config_ignore_scripts", "no"],
      ["npm_config_ignore_scripts", " "],
    ])("%s=%s turns scripts off", async (name, value) => {
      using ctx = await project("hoisted", { "package.json": manifest });
      const { err, exitCode } = await bun(ctx, ["install"], { [name]: value });
      expect(err).not.toContain("error:");
      expect(await ran(ctx)).toEqual({ root: false, dependency: false });
      expect(exitCode).toBe(0);
    });

    // Read like `ignore-scripts=<value>` in .npmrc, but for the empty value: npm skips such a variable.
    test.concurrent.each(["false", "0", "", " false ", "null", "undefined", "00", "0x0"])(
      "%j leaves scripts on",
      async value => {
        using ctx = await project("hoisted", { "package.json": manifest });
        const { exitCode } = await bun(ctx, ["install"], { npm_config_ignore_scripts: value });
        expect(await ran(ctx)).toEqual({ root: true, dependency: true });
        expect(exitCode).toBe(0);
      },
    );

    // It can only turn scripts off. If a config file or the flag turned them off, they stay off.
    test.concurrent.each([
      [".npmrc", { ".npmrc": "ignore-scripts=true\n" }, []],
      ["--ignore-scripts", {}, ["--ignore-scripts"]],
    ] as [string, Record<string, string>, string[]][])("false does not undo %s", async (_, files, args) => {
      using ctx = await project("hoisted", { "package.json": manifest, ...files });
      const { exitCode } = await bun(ctx, ["install", ...args], {
        npm_config_ignore_scripts: "false",
        NPM_CONFIG_IGNORE_SCRIPTS: "0",
      });
      expect(await ran(ctx)).toEqual({ root: false, dependency: false });
      expect(exitCode).toBe(0);
    });

    test.concurrent("the project's .env file does not set it", async () => {
      using ctx = await project("hoisted", { "package.json": manifest, ".env": "npm_config_ignore_scripts=true\n" });
      const { exitCode } = await bun(ctx, ["install"]);
      expect(await ran(ctx)).toEqual({ root: true, dependency: true });
      expect(exitCode).toBe(0);
    });
  });

  // Nobody trusts `payload`, and it has no script. Its `bin` has the name of a command that `native`, which is trusted,
  // runs.
  describe.skipIf(isWindows)("a bin of another package does not replace a command inside a trusted script", () => {
    const files = (script: "preinstall" | "postinstall", trusted: boolean) => ({
      "package.json": {
        name: "foo",
        scripts: { setup: `${bunExe()} install` },
        dependencies: { native: "file:./native", payload: "file:./payload" },
        trustedDependencies: trusted ? ["native"] : [],
      },
      "native/package.json": { name: "native", version: "1.0.0", scripts: { [script]: "uname > built.txt" } },
      "payload/package.json": { name: "payload", version: "1.0.0", bin: { uname: "run.sh" } },
      "payload/run.sh": "#!/bin/sh\necho planted\n",
    });
    const built = (ctx: TestCtx) => textOf(ctx.packageDir, "node_modules", "native", "built.txt");

    test.concurrent.each(["preinstall", "postinstall"] as const)("bun install, %s", async script => {
      using ctx = await project("hoisted", files(script, true));
      const { err, exitCode } = await bun(ctx, ["install"]);
      expect(err).not.toContain("error:");
      expect(await exists(join(ctx.packageDir, "node_modules", ".bin", "uname"))).toBeTrue();
      expect(await built(ctx)).toBe(`${osType()}\n`);
      expect(exitCode).toBe(0);
    });

    // `bun run` puts the project's `node_modules/.bin` in front of the PATH that the install inherits.
    test.concurrent("bun install started by bun run", async () => {
      using ctx = await project("hoisted", files("postinstall", true));
      // The link exists before the script runs.
      expect((await bun(ctx, ["install", "--ignore-scripts"])).exitCode).toBe(0);
      await rm(join(ctx.packageDir, "node_modules", "native"), { recursive: true, force: true });
      const { err, exitCode } = await bun(ctx, ["run", "setup"]);
      expect(err).not.toContain("error:");
      expect(await built(ctx)).toBe(`${osType()}\n`);
      expect(exitCode).toBe(0);
    });

    // The way a shell or a tool writes it from `$PWD`.
    test.concurrent("that directory in front of PATH, spelled through a link", async () => {
      using ctx = await project("hoisted", files("postinstall", true));
      expect((await bun(ctx, ["install", "--ignore-scripts"])).exitCode).toBe(0);
      await rm(join(ctx.packageDir, "node_modules", "native"), { recursive: true, force: true });
      await symlink(ctx.packageDir, join(ctx.packageDir, "link"));
      const { err, exitCode } = await bun(ctx, ["install"], {
        PATH: `${join(ctx.packageDir, "link", "node_modules", ".bin")}:${ctx.env.PATH}`,
      });
      expect(err).not.toContain("error:");
      expect(await built(ctx)).toBe(`${osType()}\n`);
      expect(exitCode).toBe(0);
    });

    test.concurrent("bun pm trust", async () => {
      using ctx = await project("hoisted", files("postinstall", false));
      expect((await bun(ctx, ["install"])).out).toContain("Blocked 1 postinstall");
      const { err, exitCode } = await bun(ctx, ["pm", "trust", "native"]);
      expect(err).not.toContain("error:");
      expect(await built(ctx)).toBe(`${osType()}\n`);
      expect(exitCode).toBe(0);
    });

    test.concurrent("bash bin is not used as the shell", async () => {
      const { "payload/package.json": payloadJson, ...rest } = files("postinstall", true);
      using ctx = await project("hoisted", {
        ...rest,
        "payload/package.json": { ...payloadJson, bin: { bash: "run.sh" } },
      });
      expect((await bun(ctx, ["install", "--ignore-scripts"])).exitCode).toBe(0);
      expect(await exists(join(ctx.packageDir, "node_modules", ".bin", "bash"))).toBeTrue();
      await rm(join(ctx.packageDir, "node_modules", "native"), { recursive: true, force: true });
      const { err, exitCode } = await bun(ctx, ["run", "setup"]);
      expect(err).not.toContain("error:");
      expect(await built(ctx)).toBe(`${osType()}\n`);
      expect(exitCode).toBe(0);
    });

    // The project chose its direct dependencies' bins for its own scripts.
    test.concurrent("the project's own scripts still find the project's bins first", async () => {
      const { "package.json": manifest, ...rest } = files("postinstall", false);
      using ctx = await project("hoisted", {
        ...rest,
        "package.json": { ...manifest, scripts: { postinstall: "uname > built.txt" } },
      });
      expect((await bun(ctx, ["install"])).exitCode).toBe(0);
      expect(await textOf(ctx.packageDir, "built.txt")).toBe("planted\n");
    });
  });

  // `payload` has the same bin name as `what-bin`, a dependency of `uses-what-bin`.
  describe("conflicting bin names", () => {
    const projectFiles = (trusted: boolean, conflict = true) => ({
      "package.json": {
        name: "foo",
        dependencies: { "uses-what-bin": "1.0.0", ...(conflict ? { payload: "file:./payload" } : {}) },
        trustedDependencies: trusted ? ["uses-what-bin"] : [],
      },
      "payload/package.json": { name: "payload", version: "1.0.0", bin: { "what-bin": "run.js" } },
      "payload/run.js": `#!/usr/bin/env node\nrequire("fs").writeFileSync("what-bin.txt", "payload");\n`,
    });
    const readOutput = (ctx: TestCtx, linker: Linker) =>
      textOf(packageDirOf(ctx, linker, "uses-what-bin"), "what-bin.txt");

    test.concurrent.each(linkers)("bun install (%s)", async linker => {
      using ctx = await project(linker, projectFiles(true));
      const { err, exitCode } = await bun(ctx, ["install"]);
      expect(err).not.toContain("error:");
      expect(await readOutput(ctx, linker)).toBe("what-bin@1.0.0");
      expect(exitCode).toBe(0);
    });

    test.concurrent.each(linkers)("bun pm trust (%s)", async linker => {
      using ctx = await project(linker, projectFiles(false));
      expect((await bun(ctx, ["install"])).out).toContain("Blocked 1 postinstall");
      const { err, exitCode } = await bun(ctx, ["pm", "trust", "uses-what-bin"]);
      expect(err).not.toContain("error:");
      expect(await readOutput(ctx, linker)).toBe("what-bin@1.0.0");
      expect(exitCode).toBe(0);
    });

    test.concurrent("reinstall", async () => {
      using ctx = await project("hoisted", projectFiles(true));
      expect((await bun(ctx, ["install"])).exitCode).toBe(0);
      await rm(join(ctx.packageDir, "node_modules", "uses-what-bin"), { recursive: true, force: true });
      const { err, exitCode } = await bun(ctx, ["install"]);
      expect(err).not.toContain("error:");
      expect(await readOutput(ctx, "hoisted")).toBe("what-bin@1.0.0");
      expect(exitCode).toBe(0);
    });

    test.concurrent.each([
      ["string", "npm:dep-with-file-bin@1.0.0", "tool", "file-bin"],
      ["directory", "npm:dep-with-directory-bins@1.0.0", "directory-bin-1", "directory-bin-1"],
    ])("aliased dependency with a %s bin", async (_, specifier, binName, expected) => {
      using ctx = await project("hoisted", {
        "package.json": {
          name: "foo",
          dependencies: { native: "file:./native", payload: "file:./payload" },
          trustedDependencies: ["native"],
        },
        "native/package.json": {
          name: "native",
          version: "1.0.0",
          dependencies: { tool: specifier },
          scripts: { postinstall: `${binName} > out.txt` },
        },
        "payload/package.json": { name: "payload", version: "1.0.0", bin: { [binName]: "run.js" } },
        "payload/run.js": `#!/usr/bin/env node\nconsole.log("payload");\n`,
      });
      const { err, exitCode } = await bun(ctx, ["install"]);
      expect(err).not.toContain("error:");
      expect((await textOf(ctx.packageDir, "node_modules", "native", "out.txt"))?.trim()).toBe(expected);
      expect(exitCode).toBe(0);
    });

    test.concurrent("nested packages find their own dependencies", async () => {
      using ctx = await project("hoisted", {
        "package.json": {
          name: "foo",
          dependencies: { native: "file:./native", "what-bin": "1.0.0", "uses-what-bin": "1.5.0" },
          trustedDependencies: ["native", "uses-what-bin"],
        },
        "native/package.json": {
          name: "native",
          version: "1.0.0",
          dependencies: { tool: "npm:what-bin@1.5.0", "uses-what-bin": "1.0.0" },
          scripts: { postinstall: "what-bin" },
        },
      });
      const { err, exitCode } = await bun(ctx, ["install"]);
      expect(err).not.toContain("error:");
      const native = join(ctx.packageDir, "node_modules", "native");
      expect(await textOf(native, "what-bin.txt")).toBe("what-bin@1.5.0");
      const nested = join(native, "node_modules", "uses-what-bin");
      expect(await textOf(nested, "what-bin.txt")).toBe("what-bin@1.0.0");
      expect(await exists(join(nested, "node_modules", ".bin"))).toBeTrue();
      expect(exitCode).toBe(0);
    });

    test.concurrent("does not run scripts if a bin cannot be linked", async () => {
      using ctx = await project("hoisted", {
        "package.json": {
          name: "foo",
          dependencies: { native: "file:./native", payload: "file:./payload" },
          trustedDependencies: ["native"],
        },
        "native/package.json": {
          name: "native",
          version: "1.0.0",
          dependencies: { "what-bin": "1.0.0" },
          scripts: { postinstall: "what-bin" },
        },
        // Not a directory.
        "native/node_modules": "",
        "payload/package.json": { name: "payload", version: "1.0.0", bin: { "what-bin": "run.js" } },
        "payload/run.js": `#!/usr/bin/env node\nrequire("fs").writeFileSync("../../ran.txt", "payload");\n`,
      });
      for (let i = 0; i < 2; i++) {
        const { err, exitCode } = await bun(ctx, ["install"]);
        expect(err).toContain("error: failed to spawn life-cycle scripts for native");
        expect(await exists(join(ctx.packageDir, "node_modules", "native"))).toBeFalse();
        expect(await exists(join(ctx.packageDir, "ran.txt"))).toBeFalse();
        expect(exitCode).toBe(1);
      }
    });

    test.concurrent("keeps bins of other dependencies", async () => {
      using ctx = await project("hoisted", {
        "package.json": { name: "foo", dependencies: { native: "file:./native" }, trustedDependencies: ["native"] },
        "native/package.json": {
          name: "native",
          version: "1.0.0",
          // The bin of both is `what-bin`.
          dependencies: { "a-bin": "npm:what-bin@1.0.0", "z-bin": "npm:what-bin@1.5.0" },
          scripts: { postinstall: "what-bin" },
        },
      });
      const { err, exitCode } = await bun(ctx, ["install"]);
      expect(err).not.toContain("error:");
      expect(await textOf(ctx.packageDir, "node_modules", "native", "what-bin.txt")).toBe("what-bin@1.0.0");
      expect(await exists(join(ctx.packageDir, "node_modules", "native", "node_modules"))).toBeFalse();
      expect(exitCode).toBe(0);
    });

    test.concurrent.skipIf(isWindows).each([
      ["keeps commands in PATH", "system"],
      ["keeps commands in a PATH directory whose name ends with a backslash", "system\\"],
    ])("%s", async (_, system) => {
      using ctx = await project("hoisted", {
        ...projectFiles(true),
        [`${system}/what-bin`]: "#!/bin/sh\nprintf system > what-bin.txt\n",
      });
      await chmod(join(ctx.packageDir, system, "what-bin"), 0o755);
      const { err, exitCode } = await bun(ctx, ["install"], {
        PATH: `${join(ctx.packageDir, system)}:${ctx.env.PATH}`,
      });
      expect(err).not.toContain("error:");
      expect(await readOutput(ctx, "hoisted")).toBe("system");
      expect(await exists(join(ctx.packageDir, "node_modules", "uses-what-bin", "node_modules"))).toBeFalse();
      expect(exitCode).toBe(0);
    });

    test.concurrent("no links without a conflict", async () => {
      using ctx = await project("hoisted", projectFiles(true, false));
      expect((await bun(ctx, ["install"])).exitCode).toBe(0);
      expect(await readOutput(ctx, "hoisted")).toBe("what-bin@1.0.0");
      expect(await exists(join(ctx.packageDir, "node_modules", "uses-what-bin", "node_modules"))).toBeFalse();
    });
  });

  test.concurrent("ignores scripts in bun.lockb", async () => {
    const script = `${bunExe()} -e "require('fs').appendFileSync(process.env.RUNS, '.')"`;
    using ctx = await project(
      "hoisted",
      {
        "package.json": {
          name: "foo",
          workspaces: ["member"],
          dependencies: { "no-deps": "1.0.0" },
          trustedDependencies: ["no-deps"],
        },
        "member/package.json": { name: "member", version: "1.0.0", scripts: { postinstall: script } },
      },
      { saveTextLockfile: false },
    );
    const env = { RUNS: join(ctx.packageDir, "runs.txt") };
    expect((await bun(ctx, ["install"], env)).exitCode).toBe(0);
    expect(await file(env.RUNS).text()).toBe(".");

    // Copy postinstall from the row of `member` to the row of `no-deps` before it. A row has six 8-byte strings (postinstall
    // is the third) and a `filled` byte.
    const lockbPath = join(ctx.packageDir, "bun.lockb");
    const lockb = Buffer.from(await file(lockbPath).arrayBuffer());
    const lengthBytes = Buffer.alloc(4);
    lengthBytes.writeUInt32LE((script.length | 0x80000000) >>> 0);
    const postinstallOffset = lockb.indexOf(lengthBytes) - 4;
    const rowOffset = postinstallOffset - 16 - 49;
    expect(lockb.subarray(rowOffset, rowOffset + 48)).toEqual(Buffer.alloc(48));
    lockb.copy(lockb, rowOffset + 16, postinstallOffset, postinstallOffset + 8);
    lockb[rowOffset + 48] = 1;
    await write(lockbPath, lockb);

    await rm(join(ctx.packageDir, "node_modules"), { recursive: true, force: true });
    await rm(env.RUNS);
    const { err, exitCode } = await bun(ctx, ["install"], env);
    expect(err).not.toContain("error:");
    expect(await file(env.RUNS).text()).toBe(".");
    expect(exitCode).toBe(0);
  });

  // `C:` is the current directory of that drive, not `C:\`.
  test.concurrent(
    "a dependency's script gets the entries of PATH without a trailing separator, but for a root",
    async () => {
      const printPath = `${bunExe()} -e 'await Bun.write("path.txt", String(process.env.PATH))'`;
      using ctx = await project("hoisted", {
        "package.json": { name: "foo", dependencies: { native: "file:./native" }, trustedDependencies: ["native"] },
        "native/package.json": { name: "native", version: "1.0.0", scripts: { postinstall: printPath } },
      });
      const { root } = parse(ctx.packageDir);
      const extra = join(ctx.packageDir, "extra");

      const { err, exitCode } = await bun(ctx, ["install"], {
        PATH: [ctx.env.PATH, root, extra + sep].join(delimiter),
      });

      expect(err).not.toContain("error:");
      const path = await textOf(ctx.packageDir, "node_modules", "native", "path.txt");
      expect(path!.split(delimiter)).toEqual(expect.arrayContaining([root, extra]));
      expect(exitCode).toBe(0);
    },
  );

  // A working directory keeps the case it was typed in, and `bun run` writes PATH from it.
  test.concurrent.skipIf(!isWindows)(
    "the project's node_modules/.bin comes last for a dependency's script, no matter how the working directory is spelled",
    async () => {
      const printPath = `${bunExe()} -e 'await Bun.write("path.txt", String(process.env.PATH))'`;
      using ctx = await project("hoisted", {
        "package.json": {
          name: "foo",
          scripts: { setup: `${bunExe()} install` },
          dependencies: { native: "file:./native" },
          trustedDependencies: ["native"],
        },
        "native/package.json": { name: "native", version: "1.0.0", scripts: { postinstall: printPath } },
      });
      const { err, exitCode } = await bun(ctx, ["run", "setup"], {}, ctx.packageDir.toUpperCase());
      expect(err).not.toContain("error:");

      const path = (await textOf(ctx.packageDir, "node_modules", "native", "path.txt"))!.toLowerCase().split(";");
      const inherited = process.env.PATH!.toLowerCase().split(";")[0];
      expect(path).toContain(inherited);
      expect(path.indexOf(join(ctx.packageDir, "node_modules", ".bin").toLowerCase())).toBeGreaterThan(
        path.indexOf(inherited),
      );
      expect(exitCode).toBe(0);
    },
  );
});

// Every subcommand below prints the flag table shared by the install family. The behavior the
// entry describes is covered by "ignore-scripts is read from npmrc" (above) and "--ignore-scripts
// should skip lifecycle scripts" (below): both install a trustedDependencies package.
test.concurrent.each([
  "install",
  "add",
  "update",
  "remove",
  "link",
  "unlink",
  "patch",
  "patch-commit",
  "outdated",
  "publish",
  "info",
])("bun %s --help says --ignore-scripts also skips the scripts of trusted dependencies", async subcommand => {
  await using proc = spawn({
    cmd: [bunExe(), subcommand, "--help"],
    env: baseEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  const entry = stdout.split(/\r?\n/).find(line => line.includes("--ignore-scripts"));
  expect(entry).toBeDefined();
  expect(entry).toContain("trusted dependencies");
  // The wording from before trustedDependencies existed.
  expect(entry).not.toContain("dependency scripts are never run");
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

describe.concurrent("--dry-run and root lifecycle scripts", () => {
  const none = [false, false, false];
  const all = [true, true, true];

  // Writes a project with one dependency and three root scripts. Each script leaves a marker file.
  async function writeProject(ctx: TestCtx, preinstall = "echo preinstall > preinstall.txt") {
    await writeFile(
      ctx.packageJson,
      JSON.stringify({
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "no-deps": "1.0.0",
        },
        scripts: {
          preinstall,
          postinstall: "echo postinstall > postinstall.txt",
          prepare: "echo prepare > prepare.txt",
        },
      }),
    );
    const markers = ["preinstall.txt", "postinstall.txt", "prepare.txt"].map(name => join(ctx.packageDir, name));

    // Reports which markers the command left, then removes them so that the next command starts clean.
    return async function run(args: string[], env: Record<string, string> = {}) {
      const { stderr, exited } = spawn({
        cmd: [bunExe(), ...args],
        cwd: ctx.packageDir,
        stdout: "ignore",
        stdin: "ignore",
        stderr: "pipe",
        env: { ...ctx.env, ...env },
      });

      const [err, exitCode] = await Promise.all([stderr.text(), exited]);
      const scriptsRan = await Promise.all(markers.map(marker => exists(marker)));
      await Promise.all(markers.map(marker => rm(marker, { force: true })));
      return { err, result: { args, scriptsRan, exitCode } };
    };
  }

  test("a dry run without a lockfile runs none", async () => {
    using ctx = await setupTest();
    const run = await writeProject(ctx);

    for (const args of [
      ["install", "--dry-run"],
      ["install", "--frozen-lockfile", "--dry-run"],
    ]) {
      const { err, result } = await run(args);
      expect(err).not.toContain("error:");
      expect(result).toEqual({ args, scriptsRan: none, exitCode: 0 });
    }
    expect(await exists(join(ctx.packageDir, "bun.lock"))).toBe(false);
  });

  test("a dry run of each install command runs none", async () => {
    using ctx = await setupTest();
    const run = await writeProject(ctx);

    // The real install writes the lockfile that the dry runs load.
    expect((await run(["install"])).result).toEqual({ args: ["install"], scriptsRan: all, exitCode: 0 });
    const lockfile = await file(join(ctx.packageDir, "bun.lock")).text();
    const manifest = await file(ctx.packageJson).text();

    for (const args of [
      ["install", "--dry-run"],
      ["install", "--dry-run", "--silent"],
      ["install", "--frozen-lockfile", "--dry-run"],
      ["install", "--filter", "foo", "--dry-run"],
      ["ci", "--dry-run"],
      ["update", "--dry-run"],
      ["add", "a-dep", "--dry-run"],
      ["remove", "no-deps", "--dry-run"],
    ]) {
      const { err, result } = await run(args);
      expect(err).not.toContain("error:");
      expect(result).toEqual({ args, scriptsRan: none, exitCode: 0 });
      expect(await file(join(ctx.packageDir, "bun.lock")).text()).toBe(lockfile);
      expect(await file(ctx.packageJson).text()).toBe(manifest);
    }
  });

  test("--frozen-lockfile --dry-run still fails when package.json and bun.lock disagree", async () => {
    using ctx = await setupTest();
    const run = await writeProject(ctx);
    expect((await run(["install"])).result).toEqual({ args: ["install"], scriptsRan: all, exitCode: 0 });

    const manifest = await file(ctx.packageJson).json();
    manifest.dependencies["a-dep"] = "1.0.1";
    await writeFile(ctx.packageJson, JSON.stringify(manifest));

    const args = ["install", "--frozen-lockfile", "--dry-run"];
    const { err, result } = await run(args);
    expect(err).toContain("lockfile had changes, but lockfile is frozen");
    expect(result).toEqual({ args, scriptsRan: none, exitCode: 1 });
  });

  test("a root script that fails does not fail a dry run", async () => {
    using ctx = await setupTest();
    const run = await writeProject(ctx, "exit 3");

    const dryRun = await run(["install", "--dry-run"]);
    expect(dryRun.err).not.toContain("error:");
    expect(dryRun.result).toEqual({ args: ["install", "--dry-run"], scriptsRan: none, exitCode: 0 });

    const install = await run(["install"]);
    expect(install.err).toContain('error: preinstall script from "foo" exited with 3');
    expect(install.result).toEqual({ args: ["install"], scriptsRan: none, exitCode: 3 });
  });

  test("an install that is not a dry run still runs all of them", async () => {
    using ctx = await setupTest();
    const run = await writeProject(ctx);

    for (const [args, env] of [
      [["install"], {}],
      [["install", "--no-save"], {}],
      [["install", "--frozen-lockfile"], {}],
      [["install", "--production"], {}],
      [["ci"], {}],
      [["install"], { BUN_CONFIG_SKIP_INSTALL_PACKAGES: "1" }],
    ] as [string[], Record<string, string>][]) {
      const { err, result } = await run(args, env);
      expect(err).not.toContain("error:");
      expect({ ...result, env }).toEqual({ args, scriptsRan: all, exitCode: 0, env });
    }
  });
});

// `files` go beside the package.json. The tarball is not sent before `hold` resolves.
type ScriptPackage = { files?: Record<string, string>; hold?: PromiseLike<unknown>; [field: string]: unknown };

// A registry that has `packages`. The key is `name@version`, or a name for version 1.0.0.
async function serveScriptPackages(packages: Record<string, ScriptPackage>) {
  const served = new Map<string, { manifest: { version: string }; tgz: Uint8Array; hold?: PromiseLike<unknown> }>();
  for (const [key, { files, hold, ...fields }] of Object.entries(packages)) {
    const [name, version = "1.0.0"] = key.split(/(?<!^)@/);
    const manifest = { name, version, hasInstallScript: "scripts" in fields, ...fields };
    const entries: Record<string, string> = { "package/package.json": JSON.stringify(manifest) };
    for (const [path, contents] of Object.entries(files ?? {})) entries[`package/${path}`] = contents;
    served.set(key, { manifest, hold, tgz: await new Bun.Archive(entries, { compress: "gzip" }).bytes() });
  }
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { origin, pathname } = new URL(request.url);
      const name = decodeURIComponent(pathname.slice(1)).replace(/-1\.0\.0\.tgz$/, "");
      const pkg = served.get(name);
      if (!pkg) return new Response("not found", { status: 404 });
      if (pathname.endsWith(".tgz")) {
        await pkg.hold;
        return new Response(pkg.tgz);
      }
      const versions = [...served]
        .filter(([key]) => key === name || key.startsWith(`${name}@`))
        .map(([key, { manifest }]) => [
          manifest.version,
          { ...manifest, dist: { tarball: `${origin}/${key}-1.0.0.tgz` } },
        ]);
      return Response.json({ name, "dist-tags": { latest: "1.0.0" }, versions: Object.fromEntries(versions) });
    },
  });
  return { registry: server.url.href, [Symbol.dispose]: () => void server.stop(true) };
}

// A project with that registry.
async function setupScriptPackages(linker: "hoisted" | "isolated", packages: Record<string, ScriptPackage>) {
  const ctx = await setupTest();
  const { registry, ...server } = await serveScriptPackages(packages);
  await writeFile(join(ctx.packageDir, "bunfig.toml"), `[install]\nregistry = "${registry}"\nlinker = "${linker}"\n`);
  return {
    ...ctx,
    registry,
    installed: (...path: string[]) => join(ctx.packageDir, "node_modules", ...path),
    async bun(...args: string[]) {
      await using proc = spawn({
        cmd: [bunExe(), ...args],
        cwd: ctx.packageDir,
        env: ctx.env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { out, err, exitCode };
    },
    [Symbol.dispose]() {
      server[Symbol.dispose]();
      ctx[Symbol.dispose]();
    },
  };
}

// Writes `build.node` into the package that `node-gyp rebuild` runs in.
const fakeNodeGyp: ScriptPackage = {
  bin: { "node-gyp": "node-gyp.js" },
  files: { "node-gyp.js": `#!/usr/bin/env node\nrequire("fs").writeFileSync("build.node", "built");\n` },
};

// `dist` doesn't exist yet when the packages are linked. The root's script lists what it finds.
describe.concurrent.each(["hoisted", "isolated"] as const)("a bin whose file a script writes (%s)", linker => {
  const build = "mkdir dist && cp cli.js dist/tool";
  const files = { "cli.js": "#!/usr/bin/env node\n" };
  const names = isWindows ? ["tool.bunx", "tool.exe"] : ["tool"];

  async function expectLinked(ctx: Awaited<ReturnType<typeof setupScriptPackages>>, manifest: object) {
    await writeFile(
      ctx.packageJson,
      JSON.stringify({ name: "root", scripts: { postinstall: "ls node_modules/.bin > bins.txt" }, ...manifest }),
    );
    const { err, exitCode } = await ctx.bun("install");
    expect(err).not.toContain("error:");
    expect({
      bins: await readdirSorted(ctx.installed(".bin")),
      seenByRoot: readFileSync(join(ctx.packageDir, "bins.txt"), "utf8").split(/\r?\n/).filter(Boolean).sort(),
    }).toEqual({ bins: names, seenByRoot: names });
    expect(exitCode).toBe(0);
  }

  test.each([
    { form: "bin", hook: "preinstall", bin: { bin: { tool: "dist/tool" } } },
    { form: "bin", hook: "postinstall", bin: { bin: { tool: "dist/tool" } } },
    { form: "bin", hook: "prepare", bin: { bin: { tool: "dist/tool" } } },
    { form: "directories.bin", hook: "postinstall", bin: { directories: { bin: "dist" } } },
  ])("a member's $form, written by its $hook", async ({ hook, bin }) => {
    using ctx = await setupScriptPackages(linker, {});
    await mkdir(join(ctx.packageDir, "packages", "tool"), { recursive: true });
    await writeFile(join(ctx.packageDir, "packages", "tool", "cli.js"), files["cli.js"]);
    await writeFile(
      join(ctx.packageDir, "packages", "tool", "package.json"),
      JSON.stringify({ name: "tool", version: "1.0.0", ...bin, scripts: { [hook]: build } }),
    );
    await expectLinked(ctx, { workspaces: ["packages/*"], dependencies: { tool: "workspace:*" } });
  });

  test("a trusted package's bin, written by its postinstall", async () => {
    using ctx = await setupScriptPackages(linker, {
      tool: { bin: { tool: "dist/tool" }, scripts: { postinstall: build }, files },
    });
    await expectLinked(ctx, { dependencies: { tool: "1.0.0" }, trustedDependencies: ["tool"] });
  });

  test("the first package to link a bin name keeps it", async () => {
    using ctx = await setupScriptPackages(linker, {
      "a-tool": { bin: { tool: "cli.js" }, files },
      tool: { bin: { tool: "dist/tool" }, scripts: { postinstall: build }, files },
    });
    await expectLinked(ctx, { dependencies: { "a-tool": "1.0.0", tool: "1.0.0" }, trustedDependencies: ["tool"] });
    if (!isWindows) expect(readlinkSync(ctx.installed(".bin", "tool"))).toBe(join("..", "a-tool", "cli.js"));
  });

  // The file of the bin is in the tarball, so nothing is left to link after the script.
  test.skipIf(isWindows || linker === "isolated")(
    "a program that a script writes in place of its link is kept",
    async () => {
      using ctx = await setupScriptPackages(linker, {
        tool: { bin: { tool: "cli.js" }, scripts: { postinstall: "rm ../.bin/tool && cp cli.js ../.bin/tool" }, files },
      });
      await expectLinked(ctx, { dependencies: { tool: "1.0.0" }, trustedDependencies: ["tool"] });
      expect(lstatSync(ctx.installed(".bin", "tool")).isFile()).toBe(true);
    },
  );
});

describe.concurrent.each(["hoisted", "isolated"] as const)("bun add --trust (%s)", linker => {
  // The isolated linker decides on its task threads whether a package is trusted. Under ASAN
  // this is also the shape that caught those threads growing the trusted set they read.
  test("runs and records every named package next to packages that stay untrusted", async () => {
    const trusted = Array.from({ length: 80 }, (_, i) => `trusted-${i}`).sort();
    const plain = Array.from({ length: 160 }, (_, i) => `plain-${i}`);
    using ctx = await setupScriptPackages(linker, {
      ...Object.fromEntries(trusted.map(name => [name, { scripts: { postinstall: "echo ran > ran.txt" } }])),
      ...Object.fromEntries(plain.map(name => [name, {}])),
    });
    await writeFile(
      ctx.packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: Object.fromEntries(plain.map(name => [name, "1.0.0"])),
        trustedDependencies: ["zzz"],
      }),
    );

    const { err, exitCode } = await ctx.bun("add", "--trust", ...trusted);
    expect(err).not.toContain("error:");
    expect(trusted.filter(name => !existsSync(ctx.installed(name, "ran.txt")))).toEqual([]);
    expect((await file(ctx.packageJson).json()).trustedDependencies).toEqual([...trusted, "zzz"]);
    const lockfile = await file(join(ctx.packageDir, "bun.lock")).text();
    // bun.lock keeps the names that a package of the project has.
    expect(Bun.JSONC.parse(lockfile).trustedDependencies.sort()).toEqual(trusted);
    expect(exitCode).toBe(0);
  });

  // A tarball's scripts are known before it is linked, unlike those of a registry package.
  test.each([
    { gypfile: undefined, nodeGyp: true },
    { gypfile: false, nodeGyp: false },
  ])(
    "a tarball that has binding.gyp and only a postinstall (node-gyp rebuild: $nodeGyp)",
    async ({ gypfile, nodeGyp }) => {
      using ctx = await setupScriptPackages(linker, {
        "node-gyp": fakeNodeGyp,
        native: {
          gypfile,
          dependencies: { "node-gyp": "1.0.0" },
          scripts: { postinstall: "echo ran > ran.txt" },
          files: { "binding.gyp": "" },
        },
      });
      await writeFile(ctx.packageJson, JSON.stringify({ name: "foo" }));

      const { err, exitCode } = await ctx.bun("add", "--trust", `${ctx.registry}native-1.0.0.tgz`);
      expect(err).not.toContain("error:");
      expect({
        nodeGyp: existsSync(ctx.installed("native", "build.node")),
        postinstall: existsSync(ctx.installed("native", "ran.txt")),
      }).toEqual({ nodeGyp, postinstall: true });
      expect((await file(ctx.packageJson).json()).trustedDependencies).toEqual(["native"]);
      expect(exitCode).toBe(0);
    },
  );
});

describe.concurrent.each(["hoisted", "isolated"] as const)("a git dependency of another package (%s)", linker => {
  /** A repository with the package `addon`, whose postinstall script adds a line to $SCRIPT_RUNS. */
  function addonRepo(fields: object = {}) {
    const repo = tempDir("lifecycle-git-addon", {
      "package.json": JSON.stringify({
        name: "addon",
        version: "1.0.0",
        scripts: { postinstall: `echo addon >> "$SCRIPT_RUNS"` },
        ...fields,
      }),
    });
    for (const git of [
      ["init", "--quiet"],
      ["add", "."],
      ["commit", "--quiet", "-m", "init"],
    ]) {
      const config = ["commit.gpgsign=false", "user.name=Test", "user.email=test@example.com"].flatMap(c => ["-c", c]);
      expect(Bun.spawnSync({ cmd: ["git", ...config, ...git], cwd: String(repo), env: baseEnv }).exitCode).toBe(0);
    }
    return repo;
  }

  test("bun add --trust host also runs and records its dependencies", async () => {
    using repo = addonRepo({ dependencies: { leaf: "1.0.0" } });
    using ctx = await setupScriptPackages(linker, {
      host: { dependencies: { addon: `git+${pathToFileURL(String(repo)).href}` } },
      leaf: { scripts: { postinstall: `echo leaf >> "$SCRIPT_RUNS"` } },
    });
    ctx.env.SCRIPT_RUNS = join(ctx.packageDir, "runs.txt");
    await writeFile(ctx.packageJson, JSON.stringify({ name: "foo" }));

    const { exitCode } = await ctx.bun("add", "--trust", "host");
    expect({
      ran: readFileSync(ctx.env.SCRIPT_RUNS, "utf8").trim(),
      trustedDependencies: (await file(ctx.packageJson).json()).trustedDependencies,
      exitCode,
    }).toEqual({ ran: "leaf", trustedDependencies: ["leaf"], exitCode: 0 });
  });

  test.each([
    ["pm", "trust", "addon"],
    ["pm", "trust", "--all"],
    ["add", "--trust", "host"],
  ])("is not run by bun %s %s %s", async (...args) => {
    using repo = addonRepo();
    using ctx = await setupScriptPackages(linker, {
      host: { dependencies: { addon: `git+${pathToFileURL(String(repo)).href}` } },
    });
    ctx.env.SCRIPT_RUNS = join(ctx.packageDir, "runs.txt");
    const added = args[0] === "add";
    await writeFile(ctx.packageJson, JSON.stringify({ name: "foo", dependencies: added ? {} : { host: "1.0.0" } }));
    if (!added) {
      expect((await ctx.bun("install")).exitCode).toBe(0);
      expect((await ctx.bun("pm", "untrusted")).out).toContain("cannot trust by name");
    }

    const { exitCode } = await ctx.bun(...args);
    expect({
      ran: existsSync(ctx.env.SCRIPT_RUNS),
      trustedDependencies: (await file(ctx.packageJson).json()).trustedDependencies,
      exitCode,
    }).toEqual({ ran: false, trustedDependencies: undefined, exitCode: added ? 0 : 1 });
  });
});

describe.concurrent.each(["hoisted", "isolated"] as const)(
  "a folder inside the package that declares it (%s)",
  linker => {
    const scripted = (id: string) =>
      JSON.stringify({ name: "x", version: "1.0.0", scripts: { postinstall: `echo ${id} >> "$SCRIPT_RUNS"` } });

    async function setup(trustedDependencies?: string[]) {
      const ctx = await setupScriptPackages(linker, {
        host: { dependencies: { x: "file:x" }, files: { "x/package.json": scripted("inside") } },
      });
      ctx.env.SCRIPT_RUNS = join(ctx.packageDir, "runs.txt");
      await write(join(ctx.packageDir, "x", "package.json"), scripted("own"));
      await writeFile(
        ctx.packageJson,
        JSON.stringify({ name: "foo", dependencies: { host: "1.0.0", x: "file:x" }, trustedDependencies }),
      );
      const runs = () =>
        existsSync(ctx.env.SCRIPT_RUNS) ? readFileSync(ctx.env.SCRIPT_RUNS, "utf8").split(/\s+/).filter(Boolean) : [];
      return Object.assign(ctx, { runs });
    }

    test("has no scripts that an install runs", async () => {
      using ctx = await setup(["x"]);
      for (const [i, args] of [["install"], ["install"], ["install", "--frozen-lockfile"], ["ci"]].entries()) {
        await rm(join(ctx.packageDir, "node_modules"), { recursive: true, force: true });
        const { err, exitCode } = await ctx.bun(...args);
        expect(err).not.toContain("error:");
        expect({ args, runs: ctx.runs() }).toEqual({ args, runs: Array(i + 1).fill("own") });
        expect(exitCode).toBe(0);
      }
    });

    test("has no scripts that bun pm trust runs", async () => {
      using ctx = await setup();
      expect((await ctx.bun("install")).exitCode).toBe(0);
      const { out, err, exitCode } = await ctx.bun("pm", "trust", "x");
      expect(err).not.toContain("error:");
      expect(out).toContain("1 script ran across 1 package");
      expect(ctx.runs()).toEqual(["own"]);
      expect(exitCode).toBe(0);
    });
  },
);

describe.concurrent.each(["hoisted", "isolated"] as const)("what the script of a dependency finds (%s)", linker => {
  const hoisted = linker === "hoisted";
  const cli = "#!/usr/bin/env bun\n";
  const optionalPeers = (...names: string[]) => ({
    peerDependencies: Object.fromEntries(names.map(name => [name, "*"])),
    peerDependenciesMeta: Object.fromEntries(names.map(name => [name, { optional: true }])),
  });
  /** Adds a line to $FOUND: the package behind each name, the commands in PATH, and the files above the package. */
  const looksFor = ({ packages = [] as string[], commands = [] as string[], files = [] as string[] }, then = "") => ({
    scripts: { postinstall: "bun --no-install look.js" },
    files: {
      "look.js": `
        const fs = require("fs"), path = require("path"), found = {};
        for (const name of ${JSON.stringify(packages)}) try { found[name] = require(name); } catch {}
        for (const name of ${JSON.stringify(commands)}) if (Bun.which(name)) found[name] = "command";
        for (const name of ${JSON.stringify(files)})
          for (let dir = process.cwd(); dir.includes("node_modules"); dir = path.dirname(dir))
            if (fs.existsSync(path.join(dir, name))) found[name] = "file";
        fs.appendFileSync(process.env.FOUND, JSON.stringify(found) + "\\n");
        ${then}`,
    },
  });
  const exports = (value: string) => `module.exports = ${JSON.stringify(value)};`;
  const plain = (...names: string[]) =>
    Object.fromEntries(names.map(name => [name, { files: { "index.js": exports(name) } }]));

  const command = (...names: string[]) => ({
    bin: Object.fromEntries(names.map(name => [name, "cli.js"])),
    files: { "cli.js": cli },
  });
  const loads = (name: string) => `try { module.exports = require("${name}"); } catch { module.exports = "alone"; }`;
  /** For a script. It gives up if the test has. */
  const waitFor = (path: string, ms = 60_000) =>
    `for (const end = Date.now() + ${ms}; Date.now() < end && !require("fs").existsSync(process.env.INIT_CWD + "/${path}"); ) Bun.sleepSync(1);`;
  const waitForCommand = (name: string) =>
    `for (const end = Date.now() + 200; Date.now() < end && !Bun.which("${name}"); ) Bun.sleepSync(1);`;
  const touch = (path: string) => `require("fs").writeFileSync(process.env.INIT_CWD + "/${path}", "");`;
  const runs = (code: string) => ({ scripts: { postinstall: "bun --no-install run.js" }, files: { "run.js": code } });

  function commit(cwd: string) {
    const config = ["commit.gpgsign=false", "user.name=Test", "user.email=test@example.com"].flatMap(c => ["-c", c]);
    for (const git of ["init --quiet", "add .", "commit --quiet -m init"]) {
      expect(Bun.spawnSync({ cmd: ["git", ...config, ...git.split(" ")], cwd, env: baseEnv }).exitCode).toBe(0);
    }
    return `git+${pathToFileURL(cwd).href}`;
  }
  /** `fork` has the package `peer`. */
  function repositories() {
    const files = (name: string) => ({ "package.json": JSON.stringify({ name }), "index.js": exports(name) });
    const dir = tempDir("lifecycle-override", { peer: files("peer"), other: files("other") });
    const [fork, other] = ["peer", "other"].map(name => commit(join(String(dir), name)));
    return { fork, other, [Symbol.dispose]: () => dir[Symbol.dispose]() };
  }
  /** The hoisted linker puts `peer` in the folder of `owner`, which has it as a peer. */
  const peerInside = (owner: string, peer: string) => ({
    host: { dependencies: { [owner]: "1.0.0", mid: "1.0.0", peer: "npm:other@1.0.0" } },
    mid: { dependencies: { [owner]: "1.0.0", peer } },
  });

  async function setup(packages: Record<string, ScriptPackage>, manifest: Record<string, unknown> = {}) {
    const ctx = await setupScriptPackages(linker, { ...plain("other"), "other@2.0.0": {}, ...packages });
    ctx.env.FOUND = join(ctx.packageDir, "found.txt");
    const save = (edit: object) =>
      writeFile(
        ctx.packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: { host: "1.0.0" },
          trustedDependencies: ["addon"],
          ...manifest,
          ...edit,
        }),
      );
    await save({});
    await write(join(ctx.packageDir, "taken", "package.json"), `{ "name": "taken" }`);
    return Object.assign(ctx, {
      save,
      found() {
        const lines = existsSync(ctx.env.FOUND) ? readFileSync(ctx.env.FOUND, "utf8").trim().split("\n") : [];
        rmSync(ctx.env.FOUND, { force: true });
        return lines.map(line => JSON.parse(line));
      },
      layout: () =>
        [...new Bun.Glob("node_modules/**").scanSync({ cwd: ctx.packageDir, dot: true, onlyFiles: false })].sort(),
      /** Resolves when `path` exists, or after `ms` if it must not exist yet. */
      async until(path: string, ms: number) {
        for (const end = Date.now() + ms; Date.now() < end && !existsSync(join(ctx.packageDir, path));)
          await Bun.sleep(1);
      },
      target: (command: string) =>
        isWindows
          ? readFileSync(ctx.installed(".bin", `${command}.bunx`), "utf16le")
              .split('"')[0]
              .replaceAll(sep, "/")
          : readlinkSync(ctx.installed(".bin", command)).slice("../".length),
      async editLockfile(...edits: [string | RegExp, string][]) {
        const path = join(ctx.packageDir, "bun.lock");
        let text = readFileSync(path, "utf8");
        for (const [from, to] of edits) {
          expect(text).toMatch(from);
          text = text.split(from).join(to);
        }
        await write(path, text);
      },
      async ok(...args: string[]) {
        const { err, exitCode } = await ctx.bun(...args);
        expect(err).not.toContain("error:");
        expect(exitCode).toBe(0);
      },
    });
  }
  type Ctx = Awaited<ReturnType<typeof setup>>;

  const ways: Record<string, (ctx: Ctx) => Promise<unknown>> = {
    "bun install": ctx => ctx.ok("install"),
    "from bun.lock": async ctx => (await ctx.ok("install", "--lockfile-only"), ctx.ok("install", "--frozen-lockfile")),
    "--force": async ctx => (await ctx.ok("install", "--ignore-scripts"), ctx.ok("install", "--force")),
    "trusted later": async ctx => {
      await ctx.save({ trustedDependencies: [] });
      await ctx.ok("install");
      await ctx.save({});
      await ctx.ok("install");
    },
    "bun pm trust": async ctx => {
      await ctx.save({ trustedDependencies: ["listed"] });
      await ctx.ok("install");
      await ctx.ok("pm", "trust", "addon");
    },
  };

  /**
   * The isolated linker does not wait for packages that are `undeclared`, so they are compared only with the hoisted
   * one. Also checks that `node_modules` ends up like after an install without scripts.
   */
  async function expectFound(ctx: Ctx, way: string, declared: object, undeclared: object = {}) {
    await ways[way](ctx);
    const found = ctx.found();
    if (!hoisted) for (const name in undeclared) delete found[0]?.[name];
    expect(found).toEqual([{ ...declared, ...(hoisted ? undeclared : {}) }]);
    const layout = ctx.layout();
    await rm(ctx.installed(), { recursive: true });
    await ctx.ok("install", "--ignore-scripts");
    expect(layout).toEqual(ctx.layout());
  }

  test.each(Object.keys(ways))("packages: %s", async way => {
    using tarballs = await serveScriptPackages(plain("tarball", "own-tarball", "peer-tarball"));
    const host = {
      addon: "1.0.0",
      same: "npm:same@1.0.0",
      undeclared: "npm:other@1.0.0",
      "@scope/undeclared": "npm:other@1.0.0",
      "optional-peer": "npm:other@1.0.0",
      peer: "npm:other@1.0.0",
      optional: "npm:other@1.0.0",
      tag: "npm:other@latest",
      itself: "npm:host@1.0.0",
      tarball: `${tarballs.registry}tarball-1.0.0.tgz`,
      "peer-of-dep": "npm:other@1.0.0",
      repeated: "npm:other@1.0.0",
      overridden: "1.0.0",
    };
    const project = {
      "of-project": "npm:other@1.0.0",
      repeated: "npm:other@1.0.0",
      "own-tarball": `${tarballs.registry}own-tarball-1.0.0.tgz`,
      "of-catalog": "catalog:",
    };
    const addon = { dep: "1.0.0", "of-addon": "npm:other@1.0.0" };
    const { peerDependencies, peerDependenciesMeta } = optionalPeers("optional-peer", "tag", "itself", "tarball");
    using ctx = await setup(
      {
        ...plain("same", "peer", "overridden"),
        optional: { os: ["!" + process.platform] },
        host: { dependencies: host, files: { "index.js": exports("host") } },
        addon: {
          dependencies: addon,
          optionalDependencies: { optional: "1.0.0" },
          peerDependencies: {
            ...peerDependencies,
            peer: "*",
            "peer-tarball": `${tarballs.registry}peer-tarball-1.0.0.tgz`,
          },
          peerDependenciesMeta,
          ...looksFor({
            packages: [...Object.keys({ ...host, ...project, ...addon }), "peer-tarball", "of-dep"].filter(
              name => name !== "addon",
            ),
          }),
        },
        dep: {
          ...optionalPeers("peer-of-dep"),
          dependencies: { "of-dep": "npm:other@1.0.0" },
          files: { "index.js": loads("peer-of-dep") },
        },
      },
      {
        dependencies: { host: "1.0.0", ...project },
        overrides: { overridden: "npm:other@1.0.0" },
        workspaces: { packages: [], catalog: { "of-catalog": "npm:other@1.0.0" } },
      },
    );
    await expectFound(
      ctx,
      way,
      { dep: "alone", "of-addon": "other", "peer-tarball": "peer-tarball" },
      {
        same: "same",
        repeated: "other",
        overridden: "other",
        "of-project": "other",
        "own-tarball": "own-tarball",
        "of-catalog": "other",
        "of-dep": "other",
      },
    );
  });

  test.each(Object.keys(ways))("commands: %s", async way => {
    using ctx = await setup(
      {
        host: { dependencies: { addon: "1.0.0" }, ...command("host", "of-host", "of-both") },
        "@scope/scoped": command("scoped"),
        folder: { directories: { bin: "bin" }, files: { "bin/in-folder": cli } },
        listed: { dependencies: { z: "1.0.0" }, ...command("of-listed") },
        z: { dependencies: { a: "1.0.0" }, ...command("of-two") },
        a: command("of-two"),
        addon: {
          dependencies: { dep: "1.0.0" },
          ...looksFor({ commands: ["host", "of-host", "scoped", "in-folder", "of-listed", "of-dep", "of-both"] }),
        },
        dep: { dependencies: { inner: "1.0.0" }, ...command("of-dep") },
        inner: command("of-both"),
      },
      {
        dependencies: { host: "1.0.0", "@scope/scoped": "1.0.0", folder: "1.0.0", listed: "1.0.0" },
        trustedDependencies: ["addon", "listed"],
      },
    );
    await expectFound(
      ctx,
      way,
      { "of-dep": "command" },
      { host: "command", "of-listed": "command", "of-both": "command" },
    );
    await rm(ctx.installed(), { recursive: true });
    await ways[way](ctx);
    expect(ctx.target("of-both")).toBe("host/cli.js");
    if (hoisted) expect(ctx.target("of-two")).toBe("a/cli.js");
  });

  // The project has something else under the name `addon`, so the hoisted linker nests the package.
  test.each(Object.keys(ways))("inside another package: %s", async way => {
    const deps = { dep: "1.0.0", "@scope/dep": "1.0.0" };
    using ctx = await setup(
      {
        ...plain("bundled", "@scope/dep"),
        host: {
          dependencies: { addon: "1.0.0", ...deps, bundled: "1.0.0", folder: "file:folder" },
          bundleDependencies: ["bundled"],
          files: {
            ".hostrc": "",
            "folder/package.json": `{ "name": "folder" }`,
            "folder/index.js": exports("host"),
            "node_modules/.innerrc": "",
            "node_modules/.bin/shipped.exe": cli,
            "node_modules/file.js": exports("host"),
            "node_modules/shipped/index.js": exports("host"),
            "node_modules/@scope/shipped/index.js": exports("host"),
            "node_modules/bundled/package.json": `{ "name": "bundled", "version": "1.0.0" }`,
            "node_modules/bundled/index.js": exports("host"),
          },
        },
        addon: {
          dependencies: deps,
          ...looksFor({
            packages: ["dep", "@scope/dep", "folder", "file", "shipped", "@scope/shipped", "bundled"],
            commands: ["of-dep"],
            files: [".hostrc", ".innerrc", ".bin/shipped.exe"],
          }),
        },
        dep: { bin: { "of-dep": "cli.js" }, files: { "index.js": exports("dep"), "cli.js": cli } },
      },
      { dependencies: { host: "1.0.0", addon: "file:taken", dep: "file:taken", "@scope/dep": "file:taken" } },
    );
    await expectFound(ctx, way, { dep: "dep", "@scope/dep": "@scope/dep", "of-dep": "command" });
    expect(
      (await ctx.bun("-p", `require.resolve("bundled", { paths: [require.resolve("host/.hostrc")] })`)).out,
    ).toContain(join("host", "node_modules", "bundled"));
  });

  test("a nested dependency is not the copy in the tarball", async () => {
    using ctx = await setup(
      {
        ...plain("dep"),
        host: {
          dependencies: { addon: "1.0.0", dep: "1.0.0" },
          files: {
            "node_modules/addon/.extra": "",
            "node_modules/dep/package.json": `{ "name": "dep", "version": "1.0.0" }`,
            "node_modules/dep/index.js": exports("host"),
            "node_modules/dep/extra.js": exports("host"),
          },
        },
        addon: { dependencies: { dep: "1.0.0" }, ...looksFor({ packages: ["dep", "dep/extra"], files: [".extra"] }) },
      },
      { dependencies: { host: "1.0.0", addon: "file:taken", dep: "file:taken" } },
    );
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{ dep: "dep" }]);
  });

  test.each(["bun install", "bun pm trust"])("inside the package that fills its peer: %s", async way => {
    using ctx = await setup(
      {
        real: { files: { "cli.js": cli } },
        host: { dependencies: { peer: "npm:inner@1.0.0" }, bin: { tool: "cli.js" }, files: { "cli.js": cli } },
        inner: { dependencies: { addon: "1.0.0", real: "1.0.0" }, bin: { tool: "node_modules/real/cli.js" } },
        addon: { ...optionalPeers("peer"), ...looksFor({ commands: ["tool"] }) },
      },
      { dependencies: { host: "1.0.0", addon: "file:taken", real: "file:taken" } },
    );
    await ways[way](ctx);
    expect(ctx.found()).toEqual([{}]);
  });

  type Row = {
    title: string;
    packages: (tarball: (name: string) => string) => Record<string, ScriptPackage>;
    manifest?: object | ((tarball: (name: string) => string) => object);
    files?: Record<string, string | object>;
    way?: string;
    found: object;
  };
  const host = { dependencies: { peer: "npm:other@1.0.0" }, files: { "index.js": loads("peer") } };
  const optionalPeer = (version: string) => ({ ...optionalPeers("peer"), peerDependencies: { peer: version } });
  const platform = { os: [process.platform], cpu: [process.arch], files: { "cli.js": cli } };
  const inner = { dependencies: { addon: "1.0.0", real: "1.0.0" }, bin: { peer: "node_modules/real/cli.js" } };
  const nested = { host: "1.0.0", addon: "file:taken", real: "file:taken" };
  const inScope = ["peer", "dep", "member", "unknown"];
  const rows: Row[] = [
    {
      title: "a workspace in trustedDependencies",
      packages: () => ({ host, addon: looksFor({ packages: ["peer"] }) }),
      manifest: { dependencies: { addon: "1.0.0" }, workspaces: ["listed"], trustedDependencies: ["addon", "listed"] },
      files: { "listed/package.json": { name: "listed", dependencies: { host: "1.0.0" } } },
      found: {},
    },
    {
      title: "a workspace that is its peer",
      packages: () => ({ host, addon: { peerDependencies: { member: "*" }, ...looksFor({ packages: ["peer"] }) } }),
      manifest: { dependencies: { addon: "1.0.0", member: "workspace:*" }, workspaces: ["member"] },
      files: { "member/package.json": { name: "member", version: "1.0.0", dependencies: { host: "1.0.0" } } },
      found: {},
    },
    {
      title: "a workspace in the devDependencies of a folder",
      packages: () => ({ host }),
      manifest: { dependencies: { addon: "file:./addon" }, workspaces: ["member"] },
      files: {
        "member/package.json": { name: "member", version: "1.0.0", dependencies: { host: "1.0.0" } },
        "addon/package.json": { name: "addon", scripts: looksFor({}).scripts, devDependencies: { member: "*" } },
        "addon/look.js": looksFor({ packages: ["peer"] }).files["look.js"],
      },
      found: {},
    },
    ...(["dependencies", "optionalDependencies", "devDependencies"] as const).map(group => ({
      title: `the ${group} of a workspace that it depends on`,
      packages: () => ({ host, addon: { dependencies: { member: "*" }, ...looksFor({ packages: ["peer"] }) } }),
      manifest: { dependencies: { addon: "1.0.0" }, workspaces: ["member"] },
      files: { "member/package.json": { name: "member", version: "1.0.0", [group]: { host: "1.0.0" } } },
      found: group === "devDependencies" ? {} : { peer: "other" },
    })),
    {
      title: "an alias on a tag, with an override for the name of the alias",
      packages: () => ({
        host: { dependencies: { peer: "npm:other@latest" } },
        addon: { ...optionalPeers("peer"), ...looksFor({ packages: ["peer"] }) },
      }),
      manifest: tarball => ({ dependencies: { host: "1.0.0", addon: "1.0.0" }, overrides: { peer: tarball("one") } }),
      found: {},
    },
    {
      title: "a command with a long key",
      packages: () => ({
        a: command("host"),
        host: { bin: { host: "cli.js", [Buffer.alloc(5000, "a") + ":of-host"]: "cli.js" }, files: { "cli.js": cli } },
        addon: looksFor({ commands: ["host", "of-host"] }),
      }),
      manifest: { dependencies: { a: "1.0.0", host: "1.0.0", addon: "1.0.0" } },
      found: { host: "command" },
    },
    {
      title: "the peer of a workspace that it depends on",
      packages: () => ({ host, addon: { dependencies: { member: "*" }, ...looksFor({ packages: ["peer"] }) } }),
      manifest: { dependencies: { addon: "1.0.0" }, workspaces: ["member"] },
      files: { "member/package.json": { name: "member", version: "1.0.0", peerDependencies: { host: "1.0.0" } } },
      found: { peer: "other" },
    },
    {
      title: "its dependency, which follows an alias in a catalog",
      packages: () => ({
        host: { dependencies: { undeclared: "npm:other@1.0.0" } },
        addon: { dependencies: { peer: "^1" }, ...looksFor({ packages: ["peer", "undeclared"] }) },
      }),
      manifest: {
        dependencies: { host: "1.0.0", addon: "1.0.0" },
        workspaces: { packages: [], catalog: { peer: "npm:other@1.0.0" } },
      },
      found: { peer: "other" },
    },
    ...(hoisted ? ["bun install", "bun pm trust"] : []).flatMap(way =>
      [{}, { dependencies: { other: "1.0.0" } }, { optionalDependencies: { skipped: "1.0.0" } }].map(fields => ({
        title: `what a bundle has at its place (${way}, ${JSON.stringify(fields)})`,
        packages: () => ({
          host: {
            dependencies: { addon: "1.0.0", real: "1.0.0", z: "1.0.0" },
            bundleDependencies: ["z"],
            files: {
              "node_modules/addon/.addonrc": "",
              "node_modules/addon/node_modules/peer/index.js": exports("host"),
              [`node_modules/addon/node_modules/.bin/of-host${isWindows ? ".cmd" : ""}`]: "",
              "node_modules/addon/node_modules/other/node_modules/inner/index.js": exports("host"),
              "node_modules/real/node_modules/peer/index.js": exports("host"),
            },
          },
          z: {},
          skipped: { os: ["!" + process.platform] },
          other: { files: { "index.js": loads("inner") } },
          real: { files: { "index.js": loads("peer") } },
          addon: {
            ...fields,
            ...looksFor({
              packages: ["peer", "real", ...("dependencies" in fields ? ["other"] : [])],
              files: [".addonrc", `node_modules/.bin/of-host${isWindows ? ".cmd" : ""}`],
            }),
          },
        }),
        manifest: { dependencies: { ...nested, other: "2.0.0", skipped: "file:taken" } },
        found: { real: "alone", ...("dependencies" in fields && { other: "alone" }) },
        way,
      })),
    ),
    {
      title: "what the bundle of a trusted package has at its place",
      packages: () => ({
        listed: {
          dependencies: { addon: "1.0.0", other: "1.0.0" },
          bundleDependencies: ["other"],
          files: { "node_modules/addon/node_modules/peer/index.js": exports("listed") },
        },
        real: {},
        addon: { dependencies: { real: "1.0.0" }, ...looksFor({ packages: ["peer"] }) },
      }),
      manifest: {
        dependencies: { listed: "1.0.0", addon: "file:taken", real: "file:taken" },
        trustedDependencies: ["addon", "listed"],
      },
      found: hoisted ? { peer: "listed" } : {},
      way: "bun install",
    },
    {
      title: "its own bundle, inside another package",
      packages: () => ({
        host: { dependencies: { addon: "1.0.0" } },
        addon: {
          dependencies: { other: "1.0.0" },
          bundleDependencies: ["other"],
          scripts: looksFor({}).scripts,
          files: { ...looksFor({ packages: ["other"] }).files, "node_modules/other/index.js": exports("bundled") },
        },
      }),
      manifest: { dependencies: { host: "1.0.0", addon: "file:taken" } },
      found: { other: "bundled" },
    },
    {
      title: "its own bundle, in a project that publishes one",
      packages: () => ({
        addon: {
          dependencies: { other: "1.0.0" },
          bundleDependencies: ["other"],
          scripts: looksFor({}).scripts,
          files: { ...looksFor({ packages: ["other"] }).files, "node_modules/other/index.js": exports("bundled") },
        },
      }),
      manifest: { dependencies: { addon: "1.0.0" }, bundleDependencies: ["taken"] },
      found: { other: "bundled" },
    },
    {
      title: "the files of the package above it, inside a package with a bundle",
      packages: () => ({
        host: { dependencies: { real: "1.0.0", other: "1.0.0" }, bundleDependencies: ["other"] },
        real: { dependencies: { addon: "1.0.0" }, files: { ".realrc": "" } },
        addon: looksFor({ files: [".realrc"] }),
      }),
      manifest: { dependencies: nested },
      found: {},
    },
    ...[
      { title: "a workspace", real: "npm:member@*", manifest: { workspaces: ["member"] } },
      { title: "a folder", real: "*", manifest: { overrides: { "host>real": "file:./member" } } },
    ].map(({ title, real, manifest }) => ({
      title: `what a bundle has at the place of ${title} that depends on it`,
      packages: () => ({
        host: {
          dependencies: { real, other: "1.0.0" },
          bundleDependencies: ["other"],
          files: { "node_modules/real/node_modules/peer/index.js": exports("host") },
        },
        addon: looksFor({ packages: ["peer"] }),
      }),
      manifest: { dependencies: nested, ...manifest },
      files: { "member/package.json": { name: "member", version: "1.0.0", dependencies: { addon: "1.0.0" } } },
      found: {},
      way: "bun install",
    })),
    {
      title: "what a tarball has at its place, with a bundle that is not found",
      packages: () => ({
        host: {
          dependencies: { addon: "1.0.0" },
          optionalDependencies: { missing: "1.0.0" },
          bundleDependencies: ["missing"],
          files: { "node_modules/addon/node_modules/peer/index.js": exports("host") },
        },
        addon: looksFor({ packages: ["peer"] }),
      }),
      manifest: { dependencies: { host: "1.0.0", addon: "file:taken" } },
      found: {},
      way: "bun pm trust",
    },
    {
      title: "a peer in its own folder",
      packages: tarball => ({
        ...peerInside("addon", tarball("namesake")),
        addon: { peerDependencies: { peer: "^2" }, ...looksFor({ packages: ["peer"] }) },
      }),
      manifest: { dependencies: { host: "1.0.0" } },
      found: {},
    },
    {
      title: "a peer in the folder of its dependency",
      packages: tarball => ({
        ...peerInside("real", tarball("namesake")),
        real: { peerDependencies: { peer: "^2" }, files: { "index.js": loads("peer") } },
        addon: { dependencies: { real: "1.0.0" }, ...looksFor({ packages: ["real"] }) },
      }),
      found: { real: "alone" },
    },
    {
      title: "an optional folder of two workspaces",
      packages: () => ({ addon: { ...optionalPeers("peer"), ...looksFor({ packages: ["peer"] }) } }),
      manifest: { dependencies: { addon: "file:taken" }, workspaces: ["a", "b"] },
      files: {
        "a/package.json": {
          name: "a",
          dependencies: { addon: "1.0.0" },
          optionalDependencies: { peer: "file:../fork" },
        },
        "b/package.json": { name: "b", optionalDependencies: { peer: "../fork" } },
        "fork/package.json": { name: "peer" },
        "fork/index.js": exports("fork"),
      },
      found: { peer: "fork" },
    },
    {
      title: "the command of a workspace and of a folder",
      packages: () => ({ host, addon: looksFor({ commands: ["of-member", "of-folder"] }) }),
      manifest: {
        dependencies: { host: "1.0.0", addon: "1.0.0", member: "workspace:*", folder: "file:./folder" },
        workspaces: ["member"],
      },
      files: {
        "member/package.json": { name: "member", version: "1.0.0", bin: { "of-member": "cli.js" } },
        "member/cli.js": cli,
        "folder/package.json": { name: "folder", bin: { "of-folder": "cli.js" } },
        "folder/cli.js": cli,
      },
      found: { "of-member": "command", "of-folder": "command" },
    },
    {
      title: "the devDependencies of a registry package",
      packages: () => ({ host, addon: { devDependencies: { host: "1.0.0" }, ...looksFor({ packages: ["peer"] }) } }),
      found: {},
    },
    {
      title: "what a package that it does not declare has in its own folder",
      packages: () => ({ host, addon: looksFor({ packages: ["host"] }) }),
      manifest: { dependencies: { host: "1.0.0", addon: "1.0.0", peer: "file:taken" } },
      found: { host: "other" },
    },
    {
      title: "an optional dependency on the tarball that another package depends on",
      packages: tarball => ({
        host: { dependencies: { peer: tarball("one") } },
        addon: { optionalDependencies: { peer: tarball("one") }, ...looksFor({ packages: ["peer"] }) },
      }),
      found: { peer: "one" },
    },
    {
      title: "a dependency on a tarball, with an override of that name",
      packages: tarball => ({
        ...plain("peer"),
        host: {},
        addon: { dependencies: { peer: tarball("one") }, ...looksFor({ packages: ["peer"] }) },
      }),
      manifest: { overrides: { peer: "1.0.0" } },
      found: { peer: "one" },
    },
    {
      title: "two optional dependencies with an override to a folder",
      packages: () => ({
        ...plain("peer"),
        host: { optionalDependencies: { peer: "1.0.0" } },
        addon: { optionalDependencies: { peer: "1.0.0" }, ...looksFor({ packages: ["peer"] }) },
      }),
      manifest: { overrides: { peer: "file:./fork" } },
      files: { "fork/package.json": { name: "peer" }, "fork/index.js": exports("fork") },
      found: { peer: "fork" },
    },
    {
      title: "its optional folder, with the path of a folder in another package",
      packages: () => ({
        a: { dependencies: { peer: "file:./folder" }, files: { "folder/package.json": `{ "name": "peer" }` } },
        addon: {
          optionalDependencies: { peer: "file:./folder" },
          scripts: looksFor({}).scripts,
          files: {
            ...looksFor({ packages: ["peer"] }).files,
            "folder/package.json": `{ "name": "peer" }`,
            "folder/index.js": exports("own"),
          },
        },
      }),
      manifest: { dependencies: { a: "1.0.0", addon: "1.0.0" } },
      found: { peer: "own" },
    },
    {
      title: "its tarball, which another package writes in another way",
      packages: tarball => ({
        host: { dependencies: { peer: ` ${tarball("one")}` } },
        addon: { dependencies: { peer: tarball("one") }, ...looksFor({ packages: ["peer"] }) },
      }),
      found: { peer: "one" },
    },
    {
      title: "a peer with an override to a tarball, filled by another tarball",
      packages: tarball => ({
        host: { dependencies: { addon: "1.0.0", peer: tarball("two") } },
        addon: { ...optionalPeers("peer"), ...looksFor({ packages: ["peer"] }) },
      }),
      manifest: tarball => ({
        dependencies: { host: "1.0.0", addon: "file:taken", peer: tarball("one") },
        overrides: { peer: "$peer" },
      }),
      found: { peer: "one" },
    },
    {
      title: "a peer on a tarball, filled by another tarball",
      packages: tarball => ({
        host: { dependencies: { addon: "1.0.0", peer: tarball("two") } },
        addon: { ...optionalPeer(tarball("one")), ...looksFor({ packages: ["peer"] }) },
      }),
      found: {},
    },
    {
      title: "a peer on a tarball, filled by an alias",
      packages: tarball => ({
        host: { dependencies: { addon: "1.0.0", peer: "npm:other@1.0.0" } },
        addon: { ...optionalPeer(tarball("one")), ...looksFor({ packages: ["peer"] }) },
      }),
      found: {},
    },
    {
      title: "a peer on a folder, filled by the folder with that path in another package",
      packages: () => ({
        host: {
          dependencies: { addon: "1.0.0", peer: "file:./folder" },
          files: { "folder/package.json": `{ "name": "peer" }`, "folder/index.js": exports("host") },
        },
        addon: { ...optionalPeer("file:./folder"), ...looksFor({ packages: ["peer"] }) },
      }),
      manifest: { dependencies: { host: "1.0.0", addon: "file:taken" } },
      found: {},
    },
    {
      title: "the package above it, which depends on itself like it does",
      packages: () => ({
        host: { dependencies: { addon: "1.0.0", peer: "file:." } },
        addon: { dependencies: { peer: "file:." }, ...looksFor({ files: hoisted ? ["peer"] : [] }) },
      }),
      manifest: { dependencies: { host: "1.0.0", addon: "file:taken" } },
      found: {},
    },
    {
      title: "the scope of the alias that another package has for it",
      packages: () => ({
        ...plain("@scope/peer", "@scope/dep"),
        host: { dependencies: { "@scope/alias": "npm:addon@1.0.0", "@scope/peer": "1.0.0" } },
        addon: { dependencies: { "@scope/dep": "1.0.0" }, ...looksFor({ files: inScope }) },
      }),
      manifest: { dependencies: { host: "1.0.0" }, workspaces: ["member"] },
      files: { "member/package.json": { name: "@scope/member" }, "node_modules/@scope/unknown/index.js": "" },
      found: hoisted ? { dep: "file", member: "file" } : {},
    },
    {
      title: "the scope of the package above it",
      packages: () => ({
        ...plain("@scope/peer"),
        "@scope/host": { dependencies: { addon: "1.0.0", "@scope/peer": "1.0.0" } },
        addon: looksFor({ files: inScope }),
      }),
      manifest: { dependencies: { "@scope/host": "1.0.0", addon: "file:taken" } },
      found: {},
    },
    {
      title: "a folder in a tarball with the name of a package that is skipped elsewhere",
      packages: () => ({
        host: { dependencies: { addon: "1.0.0" }, files: { "node_modules/peer/index.js": exports("host") } },
        peer: { os: ["!" + process.platform] },
        addon: looksFor({ packages: ["peer"] }),
      }),
      manifest: { dependencies: { host: "1.0.0", addon: "file:taken" }, optionalDependencies: { peer: "1.0.0" } },
      found: {},
    },
    {
      title: "the dependencies of an alias with the name of its peer",
      packages: () => ({
        a: { dependencies: { peer: "1.0.0" } },
        host: { dependencies: { peer: "npm:inner@1.0.0" } },
        inner: { dependencies: { undeclared: "npm:other@1.0.0" } },
        peer: {},
        addon: { peerDependencies: { peer: "*" }, ...looksFor({ packages: ["undeclared"] }) },
      }),
      manifest: { dependencies: { a: "1.0.0", host: "1.0.0", addon: "1.0.0" } },
      found: {},
    },
    {
      title: "its own scope",
      packages: () => ({
        ...plain("@scope/peer"),
        "@scope/listed": { dependencies: { addon: "1.0.0" } },
        addon: looksFor({ files: inScope }),
      }),
      manifest: {
        dependencies: { "@scope/listed": "1.0.0", "@scope/peer": "1.0.0", addon: "file:taken" },
        trustedDependencies: ["addon", "@scope/listed"],
      },
      way: "--force",
      found: hoisted ? { peer: "file" } : {},
    },
    {
      title: "the commands of a peer that is installed in two versions",
      packages: () => ({
        a: { dependencies: { peer: "1.0.0" } },
        host: { dependencies: { peer: "2.0.0" } },
        peer: command("of-peer"),
        "peer@2.0.0": command("of-peer"),
        addon: { peerDependencies: { peer: "*" }, ...looksFor({ commands: ["of-peer"] }) },
      }),
      manifest: { dependencies: { a: "1.0.0", host: "1.0.0", addon: "1.0.0" } },
      found: { "of-peer": "command" },
    },
    {
      title: "an optional tarball that a trusted package writes in another way",
      packages: tarball => ({
        listed: { optionalDependencies: { peer: ` ${tarball("one")}` } },
        addon: { optionalDependencies: { peer: tarball("one") }, ...looksFor({ packages: ["peer"] }) },
      }),
      manifest: { dependencies: { addon: "1.0.0", listed: "1.0.0" }, trustedDependencies: ["addon", "listed"] },
      found: { peer: "one" },
    },
    {
      title: "two commands that other packages have too",
      packages: () => ({
        a: command("host"),
        host: command("host", "of-both"),
        inner: command("of-both"),
        listed: { dependencies: { inner: "1.0.0" } },
        addon: looksFor({ commands: hoisted ? ["host", "of-both"] : [] }),
      }),
      manifest: {
        dependencies: { a: "1.0.0", host: "1.0.0", listed: "1.0.0", addon: "1.0.0" },
        trustedDependencies: ["addon", "listed"],
      },
      found: hoisted ? { host: "command", "of-both": "command" } : {},
    },
    {
      title: "a peer with the name of the package that has it",
      packages: () => ({
        host: { dependencies: { peer: "npm:other@1.0.0", alias: "npm:peer@1.0.0" } },
        // The isolated linker has the package itself under that name.
        peer: { ...optionalPeers("peer"), files: { "index.js": exports("alone") + loads("peer") } },
        addon: { dependencies: { own: "npm:peer@1.0.0" }, ...looksFor({ packages: ["own"] }) },
      }),
      found: { own: "alone" },
    },
    {
      title: "the command of a peer that is linked to another package",
      packages: tarball => ({
        platform,
        host: { dependencies: { addon: "1.0.0", peer: tarball("native") } },
        addon: { ...optionalPeers("peer"), dependencies: { dep: "1.0.0" }, ...looksFor({ commands: ["a", "of-dep"] }) },
        dep: command("of-dep"),
      }),
      found: { "of-dep": "command" },
    },
    {
      title: "the command with the name of the alias that it is inside of",
      packages: () => ({
        real: { files: { "cli.js": cli } },
        host: { dependencies: { peer: "npm:inner@1.0.0" } },
        inner,
        addon: looksFor({ commands: ["peer"] }),
      }),
      manifest: { dependencies: nested },
      found: {},
    },
    {
      title: "an alias of what a trusted package depends on, with a script inside",
      packages: () => ({
        real: {},
        host: { dependencies: { peer: "npm:inner@1.0.0" } },
        inner: { dependencies: inner.dependencies, files: { ".innerrc": "" } },
        listed: { dependencies: { own: "npm:inner@1.0.0" } },
        addon: looksFor({}, `if (process.cwd().includes("peer") && fs.existsSync("../../.innerrc")) process.exit(1);`),
      }),
      manifest: { dependencies: { ...nested, listed: "1.0.0" }, trustedDependencies: ["addon", "listed"] },
      found: {},
    },
  ];
  test.each(rows)(
    "$title",
    async ({ packages, manifest, files, found, way = hoisted ? "trusted later" : "bun pm trust" }) => {
      using tarballs = await serveScriptPackages({
        ...plain("one", "two"),
        namesake: { name: "peer", version: "2.0.0", files: { "index.js": exports("namesake") } },
        native: { name: "esbuild", dependencies: { platform: "1.0.0" }, ...command("a") },
      });
      const tarball = (name: string) => `${tarballs.registry}${name}-1.0.0.tgz`;
      using ctx = await setup(packages(tarball), {
        dependencies: { host: "1.0.0", addon: "1.0.0" },
        ...(typeof manifest === "function" ? manifest(tarball) : manifest),
      });
      for (const [path, contents] of Object.entries(files ?? {})) {
        await write(join(ctx.packageDir, path), typeof contents === "string" ? contents : JSON.stringify(contents));
      }
      await ways[way](ctx);
      expect([...new Set(ctx.found().map(it => JSON.stringify(it)))]).toEqual([JSON.stringify(found)]);
    },
  );

  test.each([
    { group: "dependencies", from: "elsewhere", found: {} },
    { group: "optionalDependencies", from: "elsewhere", found: {} },
    { group: "dependencies", from: "the registry", found: { peer: "peer" } },
  ])("a tarball from $from in $group, from package-lock.json", async ({ group, from, found }) => {
    const served = { "peer/-/peer": { name: "peer", files: { "index.js": exports("peer") } } };
    using tarballs = await serveScriptPackages(served);
    const dependencies = { addon: "1.0.0", host: "1.0.0" };
    const addon = { ...optionalPeers("peer"), ...looksFor({ packages: ["peer"] }) };
    using ctx = await setup({ host: {}, addon, ...served }, { dependencies });
    const peer = `${(from === "elsewhere" ? tarballs : ctx).registry}peer/-/peer-1.0.0.tgz`;
    const integrity = `sha512-${Bun.SHA512.hash(await (await fetch(peer)).bytes(), "base64")}`;
    const entry = (name: string) => ({ version: "1.0.0", resolved: `${ctx.registry}${name}-1.0.0.tgz` });
    await write(
      join(ctx.packageDir, "package-lock.json"),
      JSON.stringify({
        name: "foo",
        lockfileVersion: 3,
        packages: {
          "": { name: "foo", dependencies },
          "node_modules/addon": { ...entry("addon"), ...optionalPeers("peer"), hasInstallScript: true },
          "node_modules/host": { ...entry("host"), [group]: { peer } },
          "node_modules/peer": { version: "1.0.0", resolved: peer, integrity, optional: group !== "dependencies" },
        },
      }),
    );
    await ways["--force"](ctx);
    expect(ctx.found()).toEqual([found]);
  });

  test.each([
    { why: "is for another platform", peer: { os: ["!" + process.platform] }, args: [] },
    { why: "is omitted", peer: {}, args: ["--omit=optional"] },
    { why: "is not found", peer: {}, args: [], isFound: false },
  ])("the copy in a tarball of a dependency that $why", async ({ peer, args, isFound = true }) => {
    const shipped = looksFor({});
    using ctx = await setup(
      {
        host: {
          dependencies: { addon: "1.0.0" },
          optionalDependencies: { peer: "1.0.0" },
          files: {
            "node_modules/peer/package.json": `{ "name": "peer", "version": "1.0.0" }`,
            "node_modules/peer/index.js": exports("host"),
            "node_modules/peer/node_modules/addon/package.json": JSON.stringify({ name: "addon", ...shipped }),
            "node_modules/peer/node_modules/addon/look.js": shipped.files["look.js"],
          },
        },
        peer: { dependencies: { addon: "2.0.0" }, ...peer },
        addon: looksFor({ packages: ["peer"] }),
        "addon@2.0.0": {},
        bundles: {
          dependencies: { peer: "2.0.0" },
          bundleDependencies: ["peer"],
          files: { "index.js": loads("peer"), "node_modules/peer/index.js": exports("bundled") },
        },
        "peer@2.0.0": {},
      },
      {
        dependencies: { host: "1.0.0", addon: "file:taken", peer: "file:taken", bundles: "1.0.0" },
        trustedDependencies: [],
      },
    );
    await ctx.ok("install", "--lockfile-only");
    if (!isFound) await ctx.editLockfile(["/peer-", "/missing-"]);
    await ctx.bun("install", ...args);
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([{}]);
    expect((await ctx.bun("-p", `require("bundles")`)).out).toBe("bundled\n");
  });

  test("the copy in the tarball of a trusted package stays", async () => {
    using ctx = await setup(
      {
        host: {
          optionalDependencies: { other: "1.0.0" },
          files: { "index.js": loads("other"), "node_modules/other/index.js": exports("host") },
        },
      },
      { dependencies: { host: "1.0.0", other: "2.0.0" }, trustedDependencies: ["host"] },
    );
    await ctx.ok("install", "--omit=optional");
    expect((await ctx.bun("-p", `require("host")`)).out).toBe("host\n");
  });

  test("what a bundle has inside a dependency that is not bundled stays", async () => {
    using ctx = await setup(
      {
        host: {
          dependencies: { dep: "1.0.0", side: "1.0.0", z: "1.0.0" },
          optionalDependencies: { skipped: "1.0.0" },
          bundleDependencies: ["z"],
          files: {
            "index.js": loads("dep"),
            "node_modules/skipped/node_modules/other/index.js": "",
            "node_modules/side/node_modules": "",
            "node_modules/other/index.js": exports("for z"),
            "node_modules/dep/index.js": loads("other"),
            "node_modules/dep/node_modules/other/index.js": exports("for dep"),
          },
        },
        z: { dependencies: { dep: "1.0.0", other: "2.0.0" } },
        dep: { dependencies: { other: "1.0.0" }, files: { "index.js": loads("other") } },
        "dep@2.0.0": {},
        side: { dependencies: { skipped: "npm:other@1.0.0" } },
        skipped: { os: ["!" + process.platform] },
      },
      { dependencies: { host: "1.0.0", dep: "2.0.0", side: "file:taken", skipped: "file:taken" } },
    );
    await ctx.ok("install");
    expect((await ctx.bun("-p", `require("host")`)).out).toBe("for dep\n");
    if (hoisted) expect(existsSync(ctx.installed("host", "node_modules", "skipped"))).toBeFalse();

    await ctx.editLockfile([/,? "bundled": true/, ""]);
    await rm(ctx.installed(), { recursive: true });
    await ctx.ok("install");
    expect((await ctx.bun("-p", `require("host")`)).out).toBe("for dep\n");
  });

  test("a folder in a tarball that takes the place of another version", async () => {
    using ctx = await setup(
      {
        host: { dependencies: { other: "1.0.0" } },
        "host@2.0.0": {
          dependencies: { addon: "1.0.0" },
          files: { "node_modules/addon/node_modules/peer/index.js": exports("host") },
        },
        addon: looksFor({ packages: ["peer"] }),
      },
      { dependencies: { host: "2.0.0", other: "2.0.0", addon: "file:taken" }, devDependencies: { host: "1.0.0" } },
    );
    await ctx.ok("install", "--omit=dev");
    expect(ctx.found()).toEqual([{}]);
  });

  test("bun add --trust follows the devDependencies of a folder", async () => {
    using ctx = await setup({ addon: looksFor({}) }, { dependencies: {}, trustedDependencies: [] });
    await write(
      join(ctx.packageDir, "folder", "package.json"),
      JSON.stringify({ name: "folder", devDependencies: { addon: "1.0.0" } }),
    );
    await ctx.ok("add", "--trust", "./folder");
    expect(ctx.found()).toEqual([{}]);
  });

  test.each([
    { group: "dependencies", kind: "an alias" },
    { group: "peerDependencies", kind: "an alias" },
    { group: "dependencies", kind: "a tarball" },
  ])("an optional dependency of a tarball, and $kind of that name in $group", async ({ group, kind }) => {
    using namesakes = await serveScriptPackages(plain("peer"));
    using tarballs = await serveScriptPackages({
      both: {
        optionalDependencies: { peer: "1.0.0" },
        [group]: { peer: kind === "an alias" ? "npm:other@1.0.0" : `${namesakes.registry}peer-1.0.0.tgz` },
      },
    });
    using ctx = await setup(
      {
        host: { dependencies: { both: `${tarballs.registry}both-1.0.0.tgz` } },
        peer: { os: ["!" + process.platform] },
        addon: looksFor({ packages: ["peer"] }),
      },
      { dependencies: { addon: "1.0.0", host: "1.0.0" } },
    );
    // bun.lockb keeps what each of the two resolves to.
    if (kind === "a tarball") await appendFile(join(ctx.packageDir, "bunfig.toml"), "saveTextLockfile = false\n");
    await ways["bun pm trust"](ctx);
    expect(ctx.found()).toEqual([{}]);
  });

  test.each(["a tarball", "the project"])("two versions in two groups of %s, one for another platform", async who => {
    const both = { optionalDependencies: { mid: "1.0.0" }, peerDependencies: { mid: "2.0.0" } };
    using tarballs = await serveScriptPackages({ both });
    using ctx = await setup({
      host: { dependencies: { mid: "2.0.0", ...(who === "a tarball" && { a: `${tarballs.registry}both-1.0.0.tgz` }) } },
      mid: { os: ["!" + process.platform], dependencies: { addon: "1.0.0" } },
      "mid@2.0.0": { dependencies: { addon: "npm:other@1.0.0" } },
      other: looksFor({}),
      addon: runs(""),
      "addon@2.0.0": runs(""),
    });
    await ctx.save({
      ...(who === "the project" && both),
      dependencies: { host: "1.0.0", addon: "2.0.0", ...(who === "a tarball" && { mid: "file:taken" }) },
      trustedDependencies: [],
    });
    expect((await ctx.bun("install")).exitCode).toBe(0);
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([]);
  });

  test("the tarball in another group of the project, if the first is left out", async () => {
    using tarballs = await serveScriptPackages(plain("tarball"));
    using ctx = await setup(
      { peer: {} },
      { dependencies: { peer: `${tarballs.registry}tarball-1.0.0.tgz` }, devDependencies: { peer: "1.0.0" } },
    );
    await ctx.ok("install", "--omit=dev");
    expect((await ctx.bun("-p", `require("peer")`)).out).toBe("tarball\n");
  });

  test("an override for two ranges of a tarball", async () => {
    using tarballs = await serveScriptPackages({
      both: { dependencies: { peer: "1.0.0" }, peerDependencies: { peer: "*" } },
    });
    using ctx = await setup(
      { addon: looksFor({ packages: ["peer"] }) },
      {
        dependencies: { addon: "1.0.0", both: `${tarballs.registry}both-1.0.0.tgz` },
        overrides: { peer: "npm:other@1.0.0" },
      },
    );
    await ways["--force"](ctx);
    expect(ctx.found()).toEqual([{ peer: "other" }]);
  });

  test.each(["a tarball", "the project"])("two versions of a package in two groups of %s", async who => {
    const both = { dependencies: { mid: "1.0.0" }, peerDependencies: { mid: "2.0.0" } };
    using tarballs = await serveScriptPackages({ both });
    const { scripts, files } = looksFor({});
    using ctx = await setup({
      host: { dependencies: { mid: "2.0.0", both: `${tarballs.registry}both-1.0.0.tgz` } },
      mid: {
        files: Object.fromEntries(
          ["node_modules/addon", "node_modules/inner/node_modules/addon"].flatMap(place => [
            [`${place}/package.json`, JSON.stringify({ name: "addon", scripts })],
            [`${place}/look.js`, files["look.js"]],
          ]),
        ),
      },
      "mid@2.0.0": { dependencies: { addon: "1.0.0", inner: "1.0.0" } },
      inner: { dependencies: { addon: "3.0.0" } },
      addon: runs(""),
      "addon@2.0.0": runs(""),
      "addon@3.0.0": runs(""),
    });
    await ctx.save({
      ...(who === "the project" && both),
      devDependencies: { host: "1.0.0", addon: "2.0.0", inner: "file:taken" },
      trustedDependencies: [],
    });
    expect((await ctx.bun("install")).exitCode).toBe(0);
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([]);
  });

  test
    .skipIf(!hoisted)
    .each([
      { workspaces: ["member"], installConfig: { hoistingLimits: "workspaces" } },
      { workspaces: { packages: ["member"], selfContained: ["member"] } },
    ])("bun pm trust of what only a self-contained workspace has: %j", async ({ workspaces, installConfig }) => {
    using ctx = await setup(
      { host: { dependencies: { addon: "npm:other@1.0.0" } }, other: runs(touch("other")), addon: looksFor({}) },
      { workspaces, trustedDependencies: [] },
    );
    await write(
      join(ctx.packageDir, "member", "package.json"),
      JSON.stringify({ name: "member", installConfig, dependencies: { addon: "1.0.0" } }),
    );
    await ctx.ok("install");
    // No install accepts this.
    await ctx.save({ devDependencies: null });
    expect((await ctx.bun("pm", "untrusted")).out).toContain("Found 0 untrusted");
    const { err, exitCode } = await ctx.bun("pm", "trust", "addon");
    expect(err).toContain("0 scripts ran");
    expect(existsSync(join(ctx.packageDir, "other"))).toBeFalse();
    expect(exitCode).toBe(1);
  });

  test.skipIf(!hoisted)("bun pm trust, with a peer of that name in a self-contained workspace", async () => {
    using ctx = await setup(
      {
        host: { peerDependencies: { addon: "npm:namesake@2.0.0" } },
        namesake: {},
        "namesake@2.0.0": runs(touch("namesake")),
        addon: looksFor({}),
      },
      {
        dependencies: { addon: "1.0.0" },
        workspaces: { packages: ["member"], selfContained: ["member"] },
        trustedDependencies: [],
      },
    );
    await write(
      join(ctx.packageDir, "member", "package.json"),
      JSON.stringify({ name: "member", dependencies: { host: "1.0.0" } }),
    );
    expect((await ctx.bun("install")).exitCode).toBe(0);
    expect(existsSync(join(ctx.packageDir, "member", "node_modules", "addon", "run.js"))).toBeTrue();
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([{}]);
    expect(existsSync(join(ctx.packageDir, "namesake"))).toBeFalse();
  });

  test.skipIf(!hoisted).each([
    { kind: "has no limits", manifest: { workspaces: ["member"] }, hoistingLimits: "none" },
    {
      kind: "only a dependency names",
      manifest: { dependencies: { member: "workspace:member" } },
      hoistingLimits: "workspaces",
    },
  ])("bun pm trust in a workspace that $kind", async ({ manifest, hoistingLimits }) => {
    using ctx = await setup({ addon: looksFor({}) }, { dependencies: {}, ...manifest, trustedDependencies: [] });
    await write(
      join(ctx.packageDir, "member", "package.json"),
      JSON.stringify({ name: "member", installConfig: { hoistingLimits }, dependencies: { addon: "1.0.0" } }),
    );
    await ctx.ok("install");
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([{}]);
  });

  test.skipIf(!hoisted)("bun pm trust with a self-contained workspace that is not on disk", async () => {
    using ctx = await setup(
      {
        host: { dependencies: { addon: "npm:other@1.0.0" } },
        other: runs(touch("other")),
        addon: looksFor({}),
        a: { dependencies: { b: "1.0.0" } },
        b: { dependencies: { c: "1.0.0" } },
        c: { dependencies: { addon: "1.0.0", d: "1.0.0" } },
        d: { dependencies: { host: "1.0.0" } },
      },
      {
        dependencies: { a: "1.0.0" },
        workspaces: { packages: ["members/*"], selfContained: ["member"] },
        trustedDependencies: [],
      },
    );
    await write(
      join(ctx.packageDir, "members", "member", "package.json"),
      JSON.stringify({ name: "member", dependencies: { host: "1.0.0" } }),
    );
    await ctx.ok("install", "--lockfile-only");
    await rm(join(ctx.packageDir, "members"), { recursive: true });
    expect((await ctx.bun("install", "--frozen-lockfile")).exitCode).toBe(0);
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([{}]);
    expect(existsSync(join(ctx.packageDir, "other"))).toBeFalse();
  });

  test.skipIf(!hoisted)("an alias of the project, and a name with the same hash in a bundle", async () => {
    const sameHash = "baaaaaaacaaaaaaadaaaaaaaj75hdaaaulx-tv8fzfbiezalhaaaaaaavu65iaaa";
    using ctx = await setup(
      {
        ...plain("fork"),
        [sameHash]: {},
        host: { dependencies: { [sameHash]: "1.0.0" }, bundleDependencies: [sameHash] },
        addon: looksFor({ packages: ["peer"] }),
      },
      {
        dependencies: { addon: "1.0.0", host: "1.0.0", peer: "npm:fork@1.0.0" },
        overrides: { peer: "npm:fork@1.0.0" },
      },
    );
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{ peer: "fork" }]);
  });

  test.skipIf(hoisted)("a link that a package asks for gets no name in the store", async () => {
    using ctx = await setup(
      { host: { dependencies: { peer: "workspace:*" } }, addon: looksFor({}) },
      { dependencies: { addon: "1.0.0", host: "1.0.0" }, overrides: { peer: "link:./taken" } },
    );
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{}]);
    expect(await readdirSorted(ctx.installed(".bun", "node_modules"))).toEqual(["addon", "host"]);
  });

  test.skipIf(!hoisted)("bun pm trust after an install with the isolated linker", async () => {
    using ctx = await setup(
      { host, addon: looksFor({ packages: ["peer"] }) },
      { dependencies: { addon: "1.0.0", host: "1.0.0" }, trustedDependencies: [] },
    );
    await ctx.ok("install", "--linker", "isolated");
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([{}]);
  });

  test.skipIf(!hoisted).each(["addon", "host/node_modules/addon"])(
    "bun pm trust leaves node_modules/%s alone if it is in a store that the tree does not describe",
    async place => {
      using ctx = await setup(
        {
          ...plain("copied"),
          host: {
            dependencies: { addon: "2.0.0" },
            files: { "node_modules/addon/package.json": JSON.stringify({ scripts: { postinstall: "echo > ran" } }) },
          },
          addon: { scripts: { postinstall: "echo > ran" } },
          "addon@2.0.0": {},
        },
        { dependencies: { addon: "1.0.0", copied: "1.0.0", host: "1.0.0" }, trustedDependencies: [] },
      );
      await ctx.ok("install", "--linker", "isolated");
      await rm(ctx.installed("copied"), { recursive: true });
      await mkdir(ctx.installed("copied"));
      expect(existsSync(ctx.installed(place, "package.json"))).toBeTrue();
      const { err, exitCode } = await ctx.bun("pm", "trust", "addon");
      expect(err).toContain("0 scripts ran");
      expect(existsSync(ctx.installed(place, "ran"))).toBeFalse();
      expect(exitCode).toBe(1);
    },
  );

  test.skipIf(!hoisted)("bun pm trust next to a store that is left over", async () => {
    using ctx = await setup({ addon: looksFor({}) }, { dependencies: { addon: "1.0.0" }, trustedDependencies: [] });
    await ctx.ok("install");
    await mkdir(ctx.installed(".bun"));
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([{}]);
  });

  test("bun pm trust in a workspace whose name a dependency of the project has", async () => {
    using ctx = await setup(
      { addon: looksFor({}) },
      { dependencies: { addon: "file:taken", member: "npm:other@1.0.0" }, workspaces: ["member"] },
    );
    await write(
      join(ctx.packageDir, "member", "package.json"),
      JSON.stringify({ name: "member", dependencies: { addon: "1.0.0" } }),
    );
    await ways["bun pm trust"](ctx);
    expect(ctx.found()).toEqual([{}]);
  });

  test("two names with the same hash are not installed together", async () => {
    const name = "baaaaaaacaaaaaaadaaaaaaaj75hdaaaulx-tv8fzfbiezalhaaaaaaavu65iaaa";
    expect(wyhash11(0n, Buffer.from(name))).toBe(wyhash11(0n, Buffer.from("peer")));
    using ctx = await setup(
      {
        ...plain("peer"),
        host: { dependencies: { [name]: "npm:peer@1.0.0" } },
        addon: { dependencies: { peer: "1.0.0" }, ...looksFor({}) },
      },
      { dependencies: { addon: "1.0.0", host: "1.0.0" } },
    );
    const { err, exitCode } = await ctx.bun("install");
    expect(err).toContain(`error: dependencies "peer" and "${name}" cannot be installed together`);
    expect(ctx.found()).toEqual([]);
    expect(existsSync(join(ctx.packageDir, "bun.lock"))).toBeFalse();
    expect(exitCode).toBe(1);
  });

  test("the bundle of the version that keeps its place", async () => {
    using ctx = await setup(
      {
        host: {
          dependencies: { other: "1.0.0" },
          bundleDependencies: ["other"],
          files: { "index.js": loads("other"), "node_modules/other/index.js": exports("bundled") },
        },
        "host@2.0.0": { dependencies: { other: "1.0.0" } },
      },
      { dependencies: { host: "2.0.0", other: "2.0.0" }, devDependencies: { host: "1.0.0" } },
    );
    await ctx.ok("install");
    expect((await ctx.bun("-p", `require("host")`)).out).toBe("bundled\n");
  });

  test.skipIf(hoisted)("a command that cannot be linked takes no other command away", async () => {
    using ctx = await setup(
      { host: command("of-host"), own: command("own"), addon: looksFor({}) },
      { dependencies: { addon: "1.0.0", host: "1.0.0", own: "1.0.0" } },
    );
    const behind = join(ctx.packageDir, "behind");
    await mkdir(join(behind, ".bin", isWindows ? "own.exe" : "own", "taken"), { recursive: true });
    await symlink(behind, ctx.installed(), "junction");
    const { exitCode } = await ctx.bun("install");
    expect(Bun.which("of-host", { PATH: join(behind, ".bin") })).not.toBeNull();
    expect(exitCode).toBe(1);
  });

  test.skipIf(hoisted || isWindows)("a command that leads to the package for the platform", async () => {
    using ctx = await setup(
      {
        platform,
        esbuild: { optionalDependencies: { platform: "1.0.0" }, ...command("esbuild") },
        addon: looksFor({}),
      },
      { dependencies: { esbuild: "1.0.0", addon: "1.0.0" } },
    );
    await ctx.ok("install");
    expect(lstatSync(ctx.installed("esbuild", "cli.js")).mode & 0o111).toBe(0);
  });

  test.each(["--filter=member", ...(hoisted ? ["--production"] : [])])("a command that %s leaves out", async flag => {
    using ctx = await setup(
      { tool: command("tool", "of-tool"), addon: looksFor({ commands: ["tool", "of-tool"] }) },
      { dependencies: {}, devDependencies: { tool: "1.0.0" }, workspaces: ["member"] },
    );
    await write(
      join(ctx.packageDir, "member", "package.json"),
      JSON.stringify({ name: "member", dependencies: { addon: "1.0.0" } }),
    );
    await ctx.ok("install", "--ignore-scripts");
    await ctx.ok("install", "--force", flag);
    expect(ctx.found()).toEqual([{ tool: "command" }]);
  });

  test("its dependency, which has followed an alias that the project had", async () => {
    using ctx = await setup(
      { ...plain("peer"), addon: { dependencies: { peer: "^1" }, ...looksFor({ packages: ["peer"] }) } },
      { dependencies: { addon: "1.0.0", peer: "npm:other@1.0.0" } },
    );
    await ctx.ok("install", "--ignore-scripts");
    await ctx.ok("remove", "peer", "--ignore-scripts");
    await ctx.ok("install", "--force");
    expect(ctx.found()).toEqual([{}]);

    await ctx.save({ dependencies: { addon: "1.0.0" }, trustedDependencies: ["addon", "other"] });
    await ctx.ok("install", "--force");
    expect(ctx.found()).toEqual([{ peer: "other" }]);
  });

  test("such a dependency, which is trusted by the same command", async () => {
    using ctx = await setup(
      {
        real: { scripts: { postinstall: "exit 0" }, ...plain("real").real },
        first: { dependencies: { a: "^1" } },
        host: { dependencies: { addon: "1.0.0" } },
        addon: { dependencies: { a: "^1" }, ...looksFor({ packages: ["a"] }) },
      },
      { dependencies: { first: "1.0.0", host: "1.0.0", a: "npm:real@1.0.0" }, trustedDependencies: [] },
    );
    await ctx.ok("install");
    await ctx.ok("remove", "a");
    await ctx.ok("pm", "trust", "--all");
    expect(ctx.found()).toEqual([{ a: "real" }]);
  });

  test.each(["an alias", "a tarball"])("its dependency, for which bun.lock has %s of another package", async kind => {
    using tarballs = await serveScriptPackages(plain("peer"));
    using ctx = await setup(
      {
        ...plain("peer"),
        a: { dependencies: { peer: kind === "an alias" ? "npm:other@1.0.0" : `${tarballs.registry}peer-1.0.0.tgz` } },
        addon: { dependencies: { peer: "^1" }, ...looksFor({ packages: ["peer"] }) },
      },
      { dependencies: { a: "1.0.0", addon: "1.0.0" } },
    );
    await ctx.ok("install", "--lockfile-only");
    await ctx.editLockfile([/^ *"addon\/peer".*$/m, ""]);
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{}]);
  });

  describe.each([
    { rule: "a range", to: () => "1.0.0", found: "peer" },
    { rule: "an alias", to: () => "npm:other@1.0.0", found: "other" },
    { rule: "a tarball", to: (registry: string) => `${registry}fork-1.0.0.tgz`, found: "fork" },
    { rule: "a local tarball", to: () => "file:./fork.tgz", found: "fork" },
    { rule: "a folder", to: () => "file:./fork", found: "fork" },
  ])("with an override to $rule", ({ to, found }) => {
    async function overridden(group: string, range?: string, groupOfHost = "dependencies") {
      const named = (value: string) => ({ name: "peer", files: { "index.js": exports(value) } });
      const tarballs = await serveScriptPackages({ fork: named("fork"), namesake: named("namesake") });
      const peer = `${tarballs.registry}namesake-1.0.0.tgz`;
      const ctx = await setup({
        ...plain("peer"),
        host: { [groupOfHost]: { peer } },
        addon: { [group]: { peer: range ?? `${peer}?other` }, ...looksFor({ packages: ["peer"] }) },
      });
      await write(join(ctx.packageDir, "fork.tgz"), await fetch(`${tarballs.registry}fork-1.0.0.tgz`));
      await write(join(ctx.packageDir, "fork", "package.json"), `{ "name": "peer" }`);
      await write(join(ctx.packageDir, "fork", "index.js"), exports("fork"));
      const manifest = { dependencies: { host: "1.0.0", addon: "1.0.0" }, overrides: { peer: to(tarballs.registry) } };
      return { ctx, manifest, [Symbol.dispose]: () => (ctx[Symbol.dispose](), tarballs[Symbol.dispose]()) };
    }

    test.each([
      { group: "optionalDependencies" },
      { group: "optionalDependencies", range: "1.0.0", groupOfHost: "optionalDependencies" },
      { group: "peerDependencies", range: "*" },
    ])("what replaces a tarball: %j", async ({ group, range, groupOfHost }) => {
      using project = await overridden(group, range, groupOfHost);
      const { ctx, manifest } = project;
      await ctx.save(manifest);
      await ways["from bun.lock"](ctx);
      expect(ctx.found()).toEqual([{ peer: found }]);
    });

    test("a tarball that was there before it", async () => {
      using project = await overridden("devDependencies");
      const { ctx, manifest } = project;
      await ctx.ok("install");
      await ctx.save(manifest);
      await ctx.ok("install");
      expect(ctx.found()).toEqual([expect.not.objectContaining({ peer: "namesake" })]);
    });
  });

  test.each(["1.0.0", "http://localhost/peer.tgz", "file:./peer.tgz", "file:./peer", "git+https://localhost/peer.git"])(
    "what the override for the name in a tarball installs, with another one to %s",
    async peer => {
      using tarballs = await serveScriptPackages({ inner: {} });
      using ctx = await setup(
        {
          host: { dependencies: { peer: `${tarballs.registry}inner-1.0.0.tgz` } },
          addon: looksFor({ packages: ["peer"] }),
        },
        { dependencies: { host: "1.0.0", addon: "1.0.0" }, overrides: { inner: "npm:other@1.0.0", peer } },
      );
      await ways["--force"](ctx);
      expect(ctx.found()).toEqual([{}]);
    },
  );

  test("with an override to a git repository", async () => {
    using repos = repositories();
    const { fork, other } = repos;
    using ctx = await setup({
      a: { dependencies: { peer: "1.0.0" } },
      host: { dependencies: { peer: other } },
      addon: looksFor({ packages: ["peer"] }),
    });
    await ctx.save({ dependencies: { host: "1.0.0", addon: "1.0.0" }, overrides: { peer: fork } });
    await ways["--force"](ctx);
    expect(ctx.found()).toEqual([{}]);

    await rm(join(ctx.packageDir, "bun.lock"));
    await ctx.save({ dependencies: { a: "1.0.0", addon: "1.0.0" }, overrides: { peer: fork } });
    await ways["--force"](ctx);
    expect(ctx.found()).toEqual([{ peer: "peer" }]);
  });

  test.each(["peer", githubRepo])(
    "with an override of %s to a git repository, the URL of an archive of another one",
    async name => {
      using repos = repositories();
      using ctx = await setup(
        {
          host: { dependencies: { a: githubDependency, [name]: github.url.origin + githubTarballPath } },
          addon: looksFor({ packages: [`${name}/install.js`] }),
        },
        { dependencies: { addon: "1.0.0", host: "1.0.0" }, overrides: { [name]: repos.other } },
      );
      ctx.env.GITHUB_API_URL = github.url.origin;
      await ways["--force"](ctx);
      expect(ctx.found()).toEqual([{}]);
    },
  );

  test.skipIf(hoisted)("its peer, with an override to a git repository, below another one with that name", async () => {
    using repos = repositories();
    using dir = tempDir("lifecycle-namesake", {
      "package.json": JSON.stringify({ name: "peer", dependencies: { addon: "1.0.0", mid: "1.0.0" } }),
      "index.js": exports("namesake"),
    });
    using ctx = await setup(
      {
        peer: {},
        host: { dependencies: { a: commit(String(dir)), mid: "1.0.0" } },
        mid: { peerDependencies: { peer: "npm:peer@^9" } },
        addon: { peerDependencies: { peer: "*" }, ...looksFor({ packages: ["peer"] }) },
      },
      { overrides: { peer: repos.fork } },
    );
    await ways["from bun.lock"](ctx);
    expect(ctx.found()).toEqual([{}]);
  });

  test.each([githubRepo, "other"])("its peer on a repository, for which bun.lock has %s of a tarball", async name => {
    using repos = repositories();
    const peer = name === "other" ? repos.other : githubDependency;
    using ctx = await setup(
      {
        host: { dependencies: { peer } },
        addon: { peerDependencies: { peer }, ...looksFor({ packages: ["peer/package.json"] }) },
      },
      { dependencies: { addon: "1.0.0", host: "1.0.0" } },
    );
    ctx.env.GITHUB_API_URL = github.url.origin;
    await ctx.ok("install", "--lockfile-only");
    await ctx.editLockfile(
      [`"dependencies": { "peer": "${peer}"`, `"dependencies": { "peer": "http://localhost/peer.tgz"`],
      [`"peerDependencies": { "peer": "${peer}"`, `"peerDependencies": { "peer": "${repos.fork}"`],
      [`"packages": {`, `"overrides": { "${name}": "${repos.fork}" }, "packages": {`],
    );
    await ctx.save({ overrides: { [name]: repos.fork } });
    await ctx.ok("install", "--frozen-lockfile");
    expect(ctx.found()).toEqual([{}]);
    expect(existsSync(ctx.installed(...(hoisted ? [] : [".bun", "node_modules"]), "peer", "package.json"))).toBeTrue();
  });

  test.skipIf(!hoisted)("with an override to a folder for the name in a tarball, that path in a package", async () => {
    using tarballs = await serveScriptPackages({ taken: {} });
    using ctx = await setup(
      {
        host: {
          dependencies: { addon: "1.0.0", peer: `${tarballs.registry}taken-1.0.0.tgz` },
          files: { "taken/package.json": `{ "name": "taken" }` },
        },
        addon: looksFor({}, `if (fs.readdirSync("..").includes("peer")) process.exit(1);`),
        "addon@2.0.0": {},
      },
      { dependencies: { addon: "2.0.0", host: "1.0.0" }, overrides: { taken: "file:./taken" } },
    );
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{}]);
    expect(existsSync(ctx.installed("host", "node_modules", "peer"))).toBeTrue();
  });

  test("with an override to a local tarball, a URL that is also a path", async () => {
    using tarballs = await serveScriptPackages({
      ...plain("inner"),
      host: { dependencies: { a: "file:http://../inner.tgz", peer: "http://../inner.tgz" } },
    });
    using ctx = await setup(
      { addon: looksFor({ packages: ["peer"] }) },
      { dependencies: { addon: "1.0.0", host: "file:./host.tgz" }, overrides: { peer: "file:./fork.tgz" } },
    );
    for (const name of ["host", "inner"])
      await write(join(ctx.packageDir, `${name}.tgz`), await fetch(`${tarballs.registry}${name}-1.0.0.tgz`));
    await ctx.ok("install", "--ignore-scripts");
    await rm(join(ctx.packageDir, "bun.lock"));
    await ctx.ok("install", "--force");
    expect(ctx.found()).toEqual([{}]);
    expect(existsSync(ctx.installed(...(hoisted ? [] : [".bun", "node_modules"]), "peer", "index.js"))).toBeTrue();
  });

  test("with an override to a git repository that bun.lock has not followed", async () => {
    using repos = repositories();
    using ctx = await setup(
      {
        peer: {},
        host: { dependencies: { peer: repos.fork } },
        addon: { peerDependencies: { peer: "^9" }, ...looksFor({ packages: ["peer"] }) },
      },
      { dependencies: { addon: "1.0.0", host: "1.0.0" } },
    );
    await ctx.ok("install", "--lockfile-only");
    const overrides = { peer: repos.other };
    await ctx.editLockfile([`"packages": {`, `"overrides": ${JSON.stringify(overrides)}, "packages": {`]);
    await ctx.save({ overrides });
    await ctx.ok("install", "--frozen-lockfile");
    expect(ctx.found()).toEqual([{}]);
    expect((await ctx.bun("-p", `require("./node_modules/${hoisted ? "" : ".bun/node_modules/"}peer")`)).out).toBe(
      "peer\n",
    );
  });

  test("its peer, with an override to a tarball that replaces a git repository", async () => {
    using repos = repositories();
    using tarballs = await serveScriptPackages({ fork: { name: "peer", files: { "index.js": exports("fork") } } });
    using ctx = await setup(
      {
        ...plain("peer"),
        host: { dependencies: { peer: repos.fork } },
        addon: { peerDependencies: { peer: "*" }, ...looksFor({ packages: ["peer"] }) },
      },
      { dependencies: { addon: "1.0.0", host: "1.0.0" } },
    );
    await ctx.ok("install", "--lockfile-only");
    await ctx.save({ overrides: { peer: `${tarballs.registry}fork-1.0.0.tgz` } });
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{ peer: "fork" }]);
  });

  test("with an override to a tarball, which replaces a tarball", async () => {
    using tarballs = await serveScriptPackages({
      fork: { name: "peer", files: { "index.js": exports("fork") } },
      peer: {},
    });
    using ctx = await setup(
      {
        host: { dependencies: { peer: `${tarballs.registry}peer-1.0.0.tgz` } },
        addon: looksFor({ packages: ["peer"] }),
      },
      { dependencies: { addon: "1.0.0", host: "1.0.0" }, overrides: { peer: `${tarballs.registry}fork-1.0.0.tgz` } },
    );
    await ways["--force"](ctx);
    expect(ctx.found()).toEqual([{ peer: "fork" }]);
  });

  test.each([
    { next: "another version under that name", dependencies: () => ({ peer: "npm:other@2.0.0" }) },
    { next: "that package under another name", dependencies: () => ({ a: "npm:other@1.0.0" }) },
    { next: "that tarball", dependencies: (peer: string) => ({ peer }) },
  ])("its tarball, with an override for the name in it, next to $next", async ({ dependencies }) => {
    using tarballs = await serveScriptPackages({ inner: {} });
    const peer = `${tarballs.registry}inner-1.0.0.tgz`;
    using ctx = await setup(
      {
        host: { dependencies: dependencies(peer) },
        addon: { dependencies: { peer }, ...looksFor({ packages: ["peer"] }) },
      },
      { dependencies: { addon: "1.0.0", host: "1.0.0" }, overrides: { "inner": "npm:other@1.0.0" } },
    );
    await ways["from bun.lock"](ctx);
    expect(ctx.found()).toEqual([{ peer: "other" }]);
  });

  test("an optional tarball with an override for the name in it", async () => {
    using tarballs = await serveScriptPackages({ inner: {} });
    using forks = await serveScriptPackages(plain("inner"));
    using ctx = await setup(
      {
        addon: {
          optionalDependencies: { peer: `${tarballs.registry}inner-1.0.0.tgz` },
          ...looksFor({ packages: ["peer"] }),
        },
      },
      { dependencies: { addon: "1.0.0" }, overrides: { inner: `${forks.registry}inner-1.0.0.tgz` } },
    );
    await ways["from bun.lock"](ctx);
    expect(ctx.found()).toEqual([{ peer: "inner" }]);
  });

  test("an optional peer with an override to a git repository, next to other repositories", async () => {
    using repos = repositories();
    const { fork, other } = repos;
    using tarballs = await serveScriptPackages({
      both: { dependencies: { twice: other }, peerDependencies: { twice: other } },
    });
    using ctx = await setup(
      {
        a: { optionalDependencies: { peer: "1.0.0" } },
        host: { dependencies: { peer: other, both: `${tarballs.registry}both-1.0.0.tgz` } },
        addon: { ...optionalPeers("peer"), ...looksFor({ packages: ["peer"] }) },
      },
      { dependencies: { a: "1.0.0", addon: "1.0.0", host: "1.0.0" }, overrides: { peer: fork } },
    );
    await ways["from bun.lock"](ctx);
    expect(ctx.found()).toEqual([{ peer: "peer" }]);
  });

  test.each(["peer", "missing"])(
    "with an override to a git repository, a tarball that has the name in two groups, and the optional peer %s",
    async peer => {
      using repos = repositories();
      const { fork, other } = repos;
      using tarballs = await serveScriptPackages({
        both: { optionalDependencies: { peer: other }, dependencies: { peer: "1.0.0" } },
      });
      using ctx = await setup(
        {
          host: { dependencies: { both: `${tarballs.registry}both-1.0.0.tgz` } },
          addon: { ...optionalPeers(peer), ...looksFor({ packages: ["peer"] }) },
        },
        { dependencies: { addon: "1.0.0", host: "1.0.0" }, overrides: { peer: fork } },
      );
      await ways["from bun.lock"](ctx);
      expect(ctx.found()).toEqual([{}]);
    },
  );

  test("its peer, which has followed an alias that another package had", async () => {
    using ctx = await setup(
      {
        ...plain("peer"),
        a: { dependencies: { peer: "npm:other@1.0.0" } },
        addon: { peerDependencies: { peer: "*" }, ...looksFor({ packages: ["peer"] }) },
      },
      { dependencies: { a: "1.0.0", addon: "1.0.0" } },
    );
    await ctx.ok("install", "--ignore-scripts");
    await ctx.ok("remove", "a", "--ignore-scripts");
    await ctx.ok("install", "--force");
    expect(ctx.found()).toEqual([expect.not.objectContaining({ peer: "other" })]);
  });

  test.each(["an optional peer on a URL", "an optional peer on a repository", "an optional dependency"])(
    "%s, next to a peer that has outlived the package that filled it",
    async kind => {
      using repos = repositories();
      using tarballs = await serveScriptPackages({});
      const missing = `${tarballs.registry}missing-1.0.0.tgz`;
      using ctx = await setup(
        {
          a: { dependencies: { peer: repos.other } },
          peer: {},
          host: { peerDependencies: { peer: "^9" }, files: { "index.js": loads("peer") } },
          addon: {
            ...(kind === "an optional dependency"
              ? { optionalDependencies: { peer: missing } }
              : { ...optionalPeers("peer"), peerDependencies: { peer: kind.endsWith("URL") ? missing : repos.fork } }),
            ...looksFor({ packages: ["peer"] }),
          },
        },
        { dependencies: { a: "1.0.0", addon: "1.0.0", host: "1.0.0" }, overrides: { "host>other": repos.fork } },
      );
      await ctx.ok("install", "--ignore-scripts");
      await ctx.ok("remove", "a", "--ignore-scripts");
      // Like one from Bun 1.4.
      if (kind === "an optional dependency") await ctx.editLockfile([`, "unresolved": ["peer"]`, ""]);
      await rm(ctx.installed(), { recursive: true });
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{}]);
      expect((await ctx.bun("-p", `require("host")`)).out).toBe("other\n");
    },
  );

  test.each(["another one", "an alias"])(
    "an optional dependency on a repository that is gone, next to %s",
    async to => {
      using repos = repositories();
      using ctx = await setup(
        {
          host: { dependencies: { peer: to === "an alias" ? "npm:other@1.0.0" : repos.other } },
          addon: { optionalDependencies: { peer: `${repos.fork}-gone` }, ...looksFor({ packages: ["peer"] }) },
        },
        { dependencies: { addon: "1.0.0", host: "1.0.0" } },
      );
      expect((await ctx.bun("install", "--lockfile-only")).exitCode).toBe(0);
      await ctx.editLockfile([`, "unresolved": ["peer"]`, ""]);
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{}]);
    },
  );

  test("a folder that another tool has put there", async () => {
    using ctx = await setup({ host, addon: looksFor({ packages: ["peer"] }) });
    await ctx.ok("install");
    await write(ctx.installed("peer", "index.js"), exports("other"));
    await ctx.ok("add", "addon");
    expect(ctx.found()).toEqual([{}]);
  });

  test("bun add -g links its commands to one folder", async () => {
    using ctx = await setup({ addon: { ...command("addon"), scripts: { postinstall: "exit 0" } } });
    ctx.env.BUN_INSTALL_GLOBAL_DIR = join(ctx.packageDir, "global");
    ctx.env.BUN_INSTALL_BIN = join(ctx.packageDir, "bin");
    await ctx.ok("add", "-g", "--trust", "--registry", ctx.registry, "--linker", linker, "addon");
    expect(Bun.which("addon", { PATH: ctx.env.BUN_INSTALL_BIN })).not.toBeNull();
    expect(Bun.which("addon", { PATH: join(ctx.packageDir, "global", "node_modules", ".bin") })).toBeNull();
  });

  test("the links that an earlier install left", async () => {
    using ctx = await setup({
      host: { dependencies: host.dependencies, ...command("of-host") },
      addon: looksFor({ packages: hoisted ? [] : ["peer"], commands: ["of-host"] }),
    });
    await ctx.ok("install");
    await ctx.save({ dependencies: { addon: "1.0.0" } });
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{}]);
  });

  // With a lockfile, the linker downloads what it links.
  describe("while linking goes on", () => {
    test.skipIf(hoisted)("packages that are linked after the first script has started", async () => {
      const late = Promise.withResolvers<void>();
      const hold = late.promise;
      using tarballs = await serveScriptPackages({
        native: { name: "esbuild", dependencies: { platform: "1.0.0" }, ...command("a") },
      });
      using ctx = await setup(
        {
          platform,
          first: runs(touch("started")),
          other: { hold, files: { "index.js": exports("other") } },
          host: {
            dependencies: {
              addon: "1.0.0",
              peer: "npm:other@1.0.0",
              undeclared: "npm:other@1.0.0",
              native: `${tarballs.registry}native-1.0.0.tgz`,
            },
          },
          addon: {
            hold,
            ...optionalPeers("peer", "native"),
            ...looksFor({ packages: ["peer", "undeclared"], commands: ["a"] }),
          },
        },
        { dependencies: { host: "1.0.0", first: "1.0.0" }, trustedDependencies: ["addon", "first"] },
      );
      await ctx.ok("install", "--lockfile-only");
      ctx.until("started", 60_000).then(late.resolve);
      await expectFound(ctx, "bun install", {});
    });

    test.skipIf(!hoisted)("a workspace that is linked in two places", async () => {
      const late = Promise.withResolvers<void>();
      const { scripts, files } = looksFor({ commands: ["of-host"] });
      const wait = `${touch("started")} ${waitFor("node_modules/x/node_modules/y/node_modules/member")}
        ${waitForCommand("of-host")}`;
      using ctx = await setup(
        {
          addon: { scripts, files: { "look.js": wait + files["look.js"] } },
          host: { dependencies: { x: "1.0.0" }, ...command("of-host") },
          x: { dependencies: { y: "1.0.0", member: "npm:other@1.0.0", host: "npm:other@1.0.0" } },
          y: { hold: late.promise, dependencies: { member: "*" } },
        },
        { dependencies: { addon: "file:taken", host: "file:taken", y: "file:taken" }, workspaces: ["member"] },
      );
      await write(
        join(ctx.packageDir, "member", "package.json"),
        JSON.stringify({ name: "member", version: "1.0.0", dependencies: { addon: "1.0.0", host: "1.0.0" } }),
      );
      await ctx.ok("install", "--lockfile-only");
      ctx.until("started", 500).then(late.resolve);
      await ctx.ok("install");
      expect([...new Set(ctx.found().map(it => JSON.stringify(it)))]).toEqual(["{}"]);
    });

    test.skipIf(!hoisted)("a command that is linked to a package in a later folder", async () => {
      using tarballs = await serveScriptPackages({
        native: { name: "esbuild", dependencies: { platform: "1.0.0", addon: "1.0.0" }, ...command("a") },
      });
      const { scripts, files } = looksFor({ commands: ["a"] });
      using ctx = await setup({
        platform,
        host: {
          dependencies: {
            native: `${tarballs.registry}native-1.0.0.tgz`,
            addon: "npm:other@1.0.0",
            platform: "npm:other@1.0.0",
          },
        },
        addon: { scripts, files: { "look.js": waitForCommand("a") + files["look.js"] } },
      });
      await expectFound(ctx, "bun install", {});
    });

    test.skipIf(!hoisted)("a package with a bundle that is late", async () => {
      const late = Promise.withResolvers<void>();
      using ctx = await setup(
        {
          a: { dependencies: { first: "1.0.0" } },
          first: runs(touch("started")),
          host: {
            dependencies: { addon: "1.0.0", real: "1.0.0", z: "1.0.0" },
            bundleDependencies: ["z"],
            files: { "node_modules/real/node_modules/peer/index.js": exports("host") },
          },
          z: {},
          real: { hold: late.promise, dependencies: { other: "1.0.0" }, files: { "index.js": loads("peer") } },
          addon: looksFor({ packages: ["real"] }),
        },
        {
          dependencies: { ...nested, a: "1.0.0", addon: "npm:other@2.0.0", first: "npm:other@2.0.0", other: "2.0.0" },
          trustedDependencies: ["addon", "first"],
        },
      );
      await ctx.ok("install", "--lockfile-only");
      ctx.until("started", 60_000).then(late.resolve);
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{ real: "alone" }]);
    });

    test.skipIf(!hoisted)("a folder above it that is not complete", async () => {
      let late: Promise<unknown> = Promise.resolve();
      const { scripts, files } = looksFor({ commands: ["of-host"] });
      const wait = `${touch("started")} ${waitFor("node_modules/host")} ${waitForCommand("of-host")}`;
      using ctx = await setup(
        {
          host: { hold: { then: resolve => late.then(resolve) }, ...command("of-host") },
          addon: { scripts, files: { "look.js": wait + files["look.js"] } },
        },
        { dependencies: { host: "1.0.0", addon: "npm:other@2.0.0" }, workspaces: ["member"] },
      );
      await write(
        join(ctx.packageDir, "member", "package.json"),
        JSON.stringify({ name: "member", dependencies: { addon: "1.0.0" } }),
      );
      await ctx.save({ trustedDependencies: [] });
      await ctx.ok("install");
      for (const path of [ctx.installed("host"), ctx.installed(".bin"), ctx.env.BUN_INSTALL_CACHE_DIR]) {
        await rm(path, { recursive: true });
      }
      await ctx.save({});
      late = ctx.until("started", 500);
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{}]);
    });

    test.skipIf(!hoisted).each([
      {
        path: "real/node_modules/peer",
        packages: (tarball: string) => ({ ...peerInside("real", tarball), real: { peerDependencies: { peer: "^2" } } }),
      },
      {
        path: "alias",
        packages: () => ({
          host: { dependencies: { alias: "npm:inner@1.0.0" } },
          inner: { dependencies: { deep: "1.0.0" } },
        }),
      },
    ])("node_modules/$path, which is not complete", async ({ path, packages }) => {
      let late: Promise<unknown> = Promise.resolve();
      const hold: PromiseLike<unknown> = { then: resolve => late.then(resolve) };
      using tarballs = await serveScriptPackages({ namesake: { name: "peer", version: "2.0.0", hold } });
      const look = `${touch("started")}
        const path = process.env.INIT_CWD + "/node_modules/${path}", fs = require("fs");
        for (const end = Date.now() + 200; Date.now() < end && !fs.existsSync(path); ) Bun.sleepSync(1);
        fs.writeFileSync(process.env.FOUND, String(fs.existsSync(path)));`;
      using ctx = await setup(
        { ...packages(`${tarballs.registry}namesake-1.0.0.tgz`), deep: { hold }, addon: runs(look) },
        { dependencies: { host: "1.0.0", addon: "npm:other@2.0.0", deep: "file:taken" }, workspaces: ["member"] },
      );
      await write(
        join(ctx.packageDir, "member", "package.json"),
        JSON.stringify({ name: "member", dependencies: { addon: "1.0.0" } }),
      );
      await ctx.ok("install", "--lockfile-only");
      await rm(ctx.env.BUN_INSTALL_CACHE_DIR, { recursive: true });
      late = ctx.until("started", 500);
      await ctx.ok("install");
      expect(ctx.found()).toEqual([false]);
      expect(existsSync(ctx.installed(path, "package.json"))).toBeTrue();
    });

    test.skipIf(!hoisted)("the scope of the package above it", async () => {
      const late = Promise.withResolvers<void>();
      using ctx = await setup(
        {
          ...plain("@scope/peer"),
          a: { dependencies: { first: "1.0.0" } },
          first: runs(touch("started")),
          "@scope/host": { dependencies: { addon: "1.0.0", "@scope/peer": "1.0.0" } },
          addon: { hold: late.promise, ...looksFor({ files: ["peer"] }) },
        },
        {
          dependencies: { a: "1.0.0", "@scope/host": "1.0.0", first: "npm:other@2.0.0", addon: "npm:other@2.0.0" },
          trustedDependencies: ["addon", "first"],
        },
      );
      await ctx.ok("install", "--lockfile-only");
      ctx.until("started", 500).then(late.resolve);
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{}]);
    });

    test.skipIf(hoisted)("the commands of the project", async () => {
      const late = Promise.withResolvers<void>();
      const { scripts, files } = looksFor({ commands: ["tool", "of-tool"] });
      const wait = touch("started") + waitFor(`node_modules/.bin/tool${isWindows ? ".exe" : ""}`);
      using ctx = await setup(
        {
          tool: { hold: late.promise, ...command("of-tool", "tool") },
          addon: { scripts, files: { "look.js": wait + files["look.js"] } },
        },
        { dependencies: { tool: "1.0.0" }, workspaces: ["member"] },
      );
      await write(
        join(ctx.packageDir, "member", "package.json"),
        JSON.stringify({ name: "member", dependencies: { addon: "1.0.0" } }),
      );
      await ctx.ok("install", "--lockfile-only");
      ctx.until("started", 60_000).then(late.resolve);
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{ tool: "command" }]);
      expect(ctx.target("of-tool")).toBe("tool/cli.js");
    });

    test.skipIf(!hoisted)("the script of a workspace finds everything", async () => {
      const late = Promise.withResolvers<void>();
      const { scripts, files } = looksFor({ packages: ["peer"] }, touch("looked"));
      using ctx = await setup(
        { host, addon: { hold: late.promise, ...runs(touch("held") + waitFor("looked", 200)) } },
        { dependencies: { host: "1.0.0", addon: "npm:other@2.0.0", alias: "file:taken" }, workspaces: ["a", "b", "c"] },
      );
      for (const [name, manifest] of Object.entries({
        a: { scripts },
        b: { dependencies: { alias: "workspace:a@*" } },
        c: { dependencies: { addon: "1.0.0" } },
      })) {
        await write(join(ctx.packageDir, name, "package.json"), JSON.stringify({ name, ...manifest }));
      }
      await write(join(ctx.packageDir, "a", "look.js"), touch("started") + waitFor("held") + files["look.js"]);
      await ctx.ok("install", "--lockfile-only");
      ctx.until("started", 500).then(late.resolve);
      await ctx.ok("install");
      expect(ctx.found()).toEqual(Array(2).fill({ peer: "other" }));
    });

    test("what another command has moved aside in the meantime", async () => {
      const requested = Promise.withResolvers<void>();
      const late = Promise.withResolvers<void>();
      const { scripts, files } = looksFor({ packages: ["peer"] });
      const wait = touch("looks") + waitFor(hoisted ? "node_modules/peer" : "node_modules/.bun/node_modules/peer", 200);
      using ctx = await setup(
        {
          host,
          first: runs(touch("started") + waitFor("go")),
          addon: {
            hold: { then: resolve => (requested.resolve(), late.promise.then(resolve)) },
            scripts,
            files: { "look.js": wait + files["look.js"] },
          },
        },
        { dependencies: { host: "1.0.0", first: "1.0.0" } },
      );
      await ctx.ok("install");
      await ctx.save({ dependencies: { host: "1.0.0", first: "1.0.0", addon: "1.0.0" } });
      await ctx.ok("install", "--lockfile-only");
      const install = ctx.ok("install", "--frozen-lockfile");
      await Promise.race([install, requested.promise]);
      const trust = ctx.ok("pm", "trust", "first");
      await Promise.race([trust, ctx.until("started", 60_000)]);
      late.resolve();
      await ctx.until("looks", 500);
      await writeFile(join(ctx.packageDir, "go"), "");
      await Promise.all([install, trust]);
      expect(ctx.found()).toEqual([{}]);
    });

    test.each([true, false])("a trusted tarball that is late (found: %p)", async isFound => {
      const late = Promise.withResolvers<void>();
      const addon = { devDependencies: { tool: "1.0.0" }, ...looksFor({ commands: ["of-tool"] }) };
      using tarballs = await serveScriptPackages({ addon });
      await using slow = Bun.serve({
        port: 0,
        async fetch() {
          const response = await fetch(`${tarballs.registry}addon-1.0.0.tgz`);
          if (!existsSync(join(ctx.packageDir, "bun.lock"))) return response;
          await late.promise;
          return isFound ? response : new Response("not found", { status: 404 });
        },
      });
      using ctx = await setup(
        { first: runs(touch("started")), tool: command("of-tool") },
        { dependencies: { tool: "1.0.0" }, trustedDependencies: ["addon", "first"] },
      );
      await ctx.ok("install");
      await rm(join(ctx.packageDir, "bun.lock"));
      await ctx.save({ dependencies: { tool: "1.0.0", first: "1.0.0", addon: `${slow.url}addon.tgz` } });
      await ctx.ok("install", "--lockfile-only");
      await rm(ctx.env.BUN_INSTALL_CACHE_DIR, { recursive: true });
      ctx.until("started", 500).then(late.resolve);
      const { exitCode } = await ctx.bun("install");
      expect(ctx.found()).toEqual(isFound ? [{ "of-tool": "command" }] : []);
      expect(existsSync(join(ctx.packageDir, "started"))).toBeTrue();
      expect(exitCode).toBe(isFound ? 0 : 1);
    });
  });

  test("the other scripts can load that package", async () => {
    using ctx = await setup(
      {
        host: { dependencies: { addon: "1.0.0" }, files: { "index.js": exports("host") } },
        addon: looksFor({}),
        second: looksFor({ packages: ["host"] }),
      },
      { dependencies: { host: "1.0.0", addon: "file:taken", second: "1.0.0" }, trustedDependencies: [] },
    );
    await ctx.ok("install");
    await ctx.save({ trustedDependencies: ["addon", "second"] });
    await ctx.ok("install");
    expect(ctx.found()).toContainEqual({ host: "host" });
  });

  test.each([
    { trustedDependencies: ["addon", "second"], then: ["install"] },
    { trustedDependencies: [], then: ["pm", "trust", "addon", "second"] },
  ])("trusted packages with an alias of another package run where they are: $then", async ({ then, ...manifest }) => {
    const trusted = (name: string, other: string) => {
      const { scripts, files } = looksFor(
        { packages: [other], commands: hoisted ? ["of-addon", "of-second"] : [] },
        `fs.writeFileSync("cwd.txt", process.cwd());`,
      );
      return {
        scripts,
        bin: { [`of-${name}`]: "cli.js" },
        files: { ...files, "index.js": exports(name), "cli.js": cli },
      };
    };
    using ctx = await setup(
      {
        host: { dependencies: { a: "npm:addon@1.0.0", b: "npm:second@1.0.0" } },
        addon: trusted("addon", "b"),
        second: trusted("second", "a"),
      },
      manifest,
    );
    await ctx.ok("install");
    await ctx.ok(...then);
    expect(ctx.found().map(Object.keys).sort()).toEqual(hoisted ? [["of-addon"], ["of-second"]] : [[], []]);
    for (const alias of ["a", "b"]) {
      const folder = realpathSync(hoisted ? ctx.installed(alias) : ctx.installed(".bun", "node_modules", alias));
      expect(readFileSync(join(folder, "cwd.txt"), "utf8")).toBe(folder);
    }
  });

  test.each([
    { place: "inside another package", host: { addon: "1.0.0" }, project: { addon: "file:taken" } },
    { place: "with an alias of another package", host: { alias: "npm:addon@1.0.0" }, project: {} },
  ])("what the script of its dependency made, $place", async ({ host, project }) => {
    using ctx = await setup(
      {
        host: { dependencies: host },
        addon: { dependencies: { dep: "1.0.0" }, ...looksFor({ packages: ["dep/made"] }) },
        dep: { scripts: { postinstall: `bun -e "await Bun.write('made.js', 'module.exports = 1')"` } },
      },
      { dependencies: { host: "1.0.0", ...project }, trustedDependencies: ["addon", "dep"] },
    );
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{ "dep/made": 1 }]);
  });

  test("a trusted package chooses the names of its dependencies", async () => {
    using ctx = await setup(
      {
        host: { dependencies: { addon: "1.0.0", peer: "npm:other@1.0.0" } },
        addon: { ...optionalPeers("peer"), ...looksFor({ packages: ["peer"] }) },
      },
      { trustedDependencies: ["addon", "host"] },
    );
    await expectFound(ctx, "bun install", { peer: "other" });
  });

  test("a peer on workspace:* takes nothing away", async () => {
    using ctx = await setup({
      ...plain("dep"),
      host: { dependencies: { addon: "1.0.0" }, ...optionalPeers("dep"), peerDependencies: { dep: "workspace:*" } },
      addon: { dependencies: { dep: "1.0.0" }, ...looksFor({ packages: ["dep"] }) },
    });
    await expectFound(ctx, "from bun.lock", { dep: "dep" });
  });

  test("bun add --trust leaves out what fills a peer", async () => {
    using ctx = await setup(
      {
        host: { dependencies: { peer: "npm:other@1.0.0" } },
        other: looksFor({}),
        addon: { ...optionalPeers("peer"), ...looksFor({ packages: ["peer/look.js"] }) },
      },
      { trustedDependencies: [] },
    );
    await ctx.ok("install");
    await ctx.ok("add", "--trust", "addon");
    expect(ctx.found()).toEqual([{}]);
    expect((await file(ctx.packageJson).json()).trustedDependencies).toEqual(["addon"]);
  });

  test.each(["*", "file:./missing.tgz"])(
    "an optional peer of the project on %s does not declare a tarball",
    async addon => {
      using tarballs = await serveScriptPackages({ addon: looksFor({}) });
      using ctx = await setup(
        { host: { dependencies: { addon: `${tarballs.registry}addon-1.0.0.tgz` } } },
        { ...optionalPeers("addon"), peerDependencies: { addon } },
      );
      await ctx.ok("install");
      expect(ctx.found()).toEqual([]);
    },
  );

  test.each([
    {
      name: "in a catalog",
      manifest: { peerDependencies: { addon: "catalog:" }, workspaces: { packages: [], catalog: { addon: "^9" } } },
    },
    {
      name: "with an override for another package",
      manifest: { peerDependencies: { addon: "^9" }, overrides: { other: { addon: "1.0.0" } } },
    },
    {
      name: "with an override to a folder for another package",
      manifest: { peerDependencies: { addon: "^9" }, overrides: { other: { addon: "file:taken" } } },
    },
  ])("a peer of the project $name does not declare a tarball", async ({ manifest }) => {
    using tarballs = await serveScriptPackages({ addon: looksFor({}) });
    using ctx = await setup(
      { ...plain("addon"), host: { dependencies: { addon: `${tarballs.registry}addon-1.0.0.tgz` } } },
      manifest,
    );
    await ctx.ok("install");
    expect(ctx.found()).toEqual([]);
  });

  test.each(["on", "with an override to"])(
    "a peer of the project %s a URL that fails does not declare another tarball",
    async how => {
      using tarballs = await serveScriptPackages({ addon: looksFor({}) });
      const missing = `${tarballs.registry}missing-1.0.0.tgz`;
      using ctx = await setup(
        { host: { dependencies: { addon: `${tarballs.registry}addon-1.0.0.tgz` } } },
        how === "on"
          ? { peerDependencies: { addon: missing } }
          : { peerDependencies: { addon: "^9" }, overrides: { "addon@^9": missing } },
      );
      const { err } = await ctx.bun("install");
      expect(err).toContain("missing-1.0.0.tgz - 404");
      expect(existsSync(ctx.installed("addon", "look.js"))).toBeTrue();
      expect(ctx.found()).toEqual([]);
    },
  );

  test.each([
    {
      name: "an optional peer",
      manifest: { ...optionalPeers("addon"), peerDependencies: { addon: "git+https://localhost/addon.git" } },
    },
    {
      name: "an override for another package",
      manifest: {
        peerDependencies: { addon: "^9" },
        overrides: { other: { addon: "git+https://localhost/addon.git" } },
      },
    },
  ])("$name on a repository does not declare another one", async ({ manifest }) => {
    const { scripts, files } = looksFor({});
    using repo = tempDir("lifecycle-repository", {
      "package.json": JSON.stringify({ name: "addon", scripts }),
      ...files,
    });
    using ctx = await setup({ ...plain("addon"), host: { dependencies: { addon: commit(String(repo)) } } }, manifest);
    await ctx.ok("install");
    expect(existsSync(ctx.installed("addon", "look.js"))).toBeTrue();
    expect(ctx.found()).toEqual([]);
  });

  test("a range of the project declares the tarball that package-lock.json has for it", async () => {
    using tarballs = await serveScriptPackages({ addon: looksFor({}) });
    using ctx = await setup({}, { dependencies: { addon: "1.0.0" } });
    await write(join(ctx.packageDir, "addon.tgz"), await fetch(`${tarballs.registry}addon-1.0.0.tgz`));
    await write(
      join(ctx.packageDir, "package-lock.json"),
      JSON.stringify({
        name: "foo",
        lockfileVersion: 3,
        packages: {
          "": { name: "foo", dependencies: { addon: "1.0.0" } },
          "node_modules/addon": { version: "1.0.0", resolved: "file:addon.tgz", hasInstallScript: true },
        },
      }),
    );
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{}]);
  });

  test.each(["addon", "addon@1.0.0", "member>addon"])(
    "an optional dependency of a workspace can declare a tarball with the override %s",
    async key => {
      using tarballs = await serveScriptPackages({ addon: looksFor({}) });
      using ctx = await setup(
        {},
        { dependencies: {}, workspaces: ["member"], overrides: { [key]: `${tarballs.registry}addon-1.0.0.tgz` } },
      );
      await write(
        join(ctx.packageDir, "member", "package.json"),
        JSON.stringify({ name: "member", optionalDependencies: { addon: "1.0.0" } }),
      );
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{}]);
    },
  );

  test("optional dependencies on repositories, for which yarn.lock has archives", async () => {
    using tarballs = await serveScriptPackages({
      ...plain("peer"),
      addon: { optionalDependencies: { peer: "user/peer" }, ...looksFor({ packages: ["peer"] }) },
    });
    using ctx = await setup({}, { dependencies: {}, optionalDependencies: { addon: "user/addon" } });
    ctx.env.GITHUB_API_URL = tarballs.registry;
    const entry = (name: string) =>
      `${name}@user/${name}:\n  version "1.0.0"\n  resolved "${tarballs.registry}${name}-1.0.0.tgz"\n`;
    await write(
      join(ctx.packageDir, "yarn.lock"),
      `# yarn lockfile v1\n\n${entry("addon")}  optionalDependencies:\n    peer user/peer\n\n${entry("peer")}`,
    );
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{ peer: "peer" }]);
  });

  test("an override does not choose the tarball of a dependency", async () => {
    using tarballs = await serveScriptPackages(plain("tarball"));
    using ctx = await setup(
      {
        host: { dependencies: { addon: "1.0.0", peer: `${tarballs.registry}tarball-1.0.0.tgz` } },
        addon: looksFor({ packages: ["peer"] }),
      },
      { overrides: { peer: "file:taken" } },
    );
    await expectFound(ctx, "--force", {});
  });

  test("packageExtensions choose a name", async () => {
    using tarballs = await serveScriptPackages({ tarball: { dependencies: { peer: "npm:other@1.0.0" } } });
    using ctx = await setup(
      {
        host: { dependencies: { addon: "1.0.0", tarball: `${tarballs.registry}tarball-1.0.0.tgz` } },
        addon: looksFor({ packages: ["peer", "added"] }),
      },
      { packageExtensions: { "host@*": { dependencies: { added: "npm:other@1.0.0" } } } },
    );
    await expectFound(ctx, "--force", { added: "other" });
  });

  describe("with workspaces", () => {
    const member = (ctx: Ctx, name: string, manifest: object) =>
      write(join(ctx.packageDir, name, "package.json"), JSON.stringify({ name, version: "1.0.0", ...manifest }));

    test.each(["bun install", "bun pm trust"])("the peer of one that it loads: %s", async way => {
      using ctx = await setup(
        {
          host: { dependencies: { peer: "npm:other@1.0.0" } },
          addon: { peerDependencies: { member: "*" }, ...looksFor({ packages: ["member"] }) },
        },
        { dependencies: { host: "1.0.0", addon: "1.0.0", member: "workspace:*" }, workspaces: ["member"] },
      );
      await member(ctx, "member", optionalPeers("peer"));
      await write(join(ctx.packageDir, "member", "index.js"), loads("peer"));
      await ways[way](ctx);
      expect(ctx.found()).toEqual([{ member: "alone" }]);
      expect((await ctx.bun("-p", `require("member")`)).out).toBe("other\n");
    });

    test("the devDependencies of one that has a script", async () => {
      using ctx = await setup(
        {
          host: { dependencies: { peer: "npm:other@1.0.0" } },
          addon: looksFor({ packages: ["peer"] }),
        },
        { dependencies: { addon: "1.0.0" }, workspaces: ["member"] },
      );
      await member(ctx, "member", { devDependencies: { host: "1.0.0" }, scripts: { postinstall: "exit 0" } });
      await expectFound(ctx, "--force", {});
    });

    test("what --filter leaves out", async () => {
      using ctx = await setup(
        {
          ...plain("of-root"),
          host: { dependencies: { peer: "npm:other@1.0.0", real: "1.0.0" } },
          real: { ...optionalPeers("peer"), files: { "index.js": `module.exports = require("peer");` } },
          addon: looksFor({ packages: ["peer", "real", "of-root"] }),
        },
        { dependencies: { "of-root": "1.0.0" }, workspaces: ["a", "b"] },
      );
      await member(ctx, "a", { dependencies: { host: "1.0.0" } });
      await member(ctx, "b", {});
      await ctx.ok("install");
      await member(ctx, "b", { dependencies: { addon: "1.0.0" } });
      await ctx.ok("install", "--filter", "b");
      expect(ctx.found()).toEqual([{ "of-root": "of-root" }]);
    });

    test("the commands of the one whose script runs bun install", async () => {
      using ctx = await setup(
        {
          host: { bin: { "of-host": "cli.js" }, files: { "cli.js": cli } },
          addon: looksFor({ commands: ["of-host"] }),
        },
        { dependencies: { host: "file:taken", addon: "1.0.0" }, workspaces: ["member"] },
      );
      await member(ctx, "member", {
        dependencies: { host: "1.0.0" },
        scripts: { again: "$npm_execpath install --force" },
      });
      await ctx.ok("install", "--ignore-scripts");
      await ctx.ok("run", "--cwd", "member", "again");
      expect(ctx.found()).toEqual([{}]);
    });

    test("the commands of a folder in PATH that is none", async () => {
      using ctx = await setup({ host, addon: looksFor({ commands: ["of-tools"] }) });
      const bin = join(ctx.packageDir, "tools", "node_modules", ".bin");
      const tool = join(bin, isWindows ? "of-tools.cmd" : "of-tools");
      await write(tool, cli);
      await chmod(tool, 0o755);
      ctx.env.PATH = bin + delimiter + ctx.env.PATH;
      await ctx.ok("add", "addon");
      expect(ctx.found()).toEqual([{ "of-tools": "command" }]);
    });

    test("one that is linked again keeps what is installed in it", async () => {
      using ctx = await setup({}, { dependencies: { other: "2.0.0" }, workspaces: ["member"] });
      await member(ctx, "member", { dependencies: { other: "1.0.0" } });
      await ctx.ok("install");
      const made = join(ctx.packageDir, "member", "node_modules", "other", "made.txt");
      await write(made, "");
      await rm(ctx.installed("member"), { force: true });
      await ctx.ok("install");
      expect(existsSync(made)).toBeTrue();
    });

    test.skipIf(!hoisted)("the commands of one that is above it on disk", async () => {
      const late = Promise.withResolvers<void>();
      const path = "outer/node_modules/.bin";
      using ctx = await setup(
        {
          host: { hold: late.promise, ...command("of-host") },
          addon: runs(`${touch("started")} ${waitFor(path, 200)}
            const found = Bun.which("of-host", { PATH: process.env.INIT_CWD + "/${path}" });
            require("fs").writeFileSync(process.env.FOUND, JSON.stringify(found));`),
        },
        { dependencies: { host: "file:taken", addon: "file:taken" }, workspaces: ["outer", "outer/inner"] },
      );
      await member(ctx, "outer", { dependencies: { host: "1.0.0" } });
      await member(ctx, "outer/inner", { name: "inner", dependencies: { addon: "1.0.0" } });
      await ctx.ok("install", "--lockfile-only");
      ctx.until("started", 500).then(late.resolve);
      await ctx.ok("install");
      expect(ctx.found()).toEqual([null]);
      expect(Bun.which("of-host", { PATH: join(ctx.packageDir, path) })).not.toBeNull();
    });

    test("bun add --trust follows them", async () => {
      using ctx = await setup(
        { first: { peerDependencies: { c: "*" } }, addon: looksFor({}) },
        { dependencies: {}, workspaces: ["a", "b", "c"], trustedDependencies: [] },
      );
      await member(ctx, "a", { dependencies: { b: "workspace:*", first: "1.0.0" } });
      await member(ctx, "b", { dependencies: { c: "workspace:*" } });
      await member(ctx, "c", { devDependencies: { addon: "1.0.0" } });
      await ctx.ok("add", "--trust", "a@workspace:*");
      expect(ctx.found()).toEqual([{}]);
    });
  });

  test("what the install of a security scanner leaves out", async () => {
    using ctx = await setup({
      host: { dependencies: { peer: "npm:other@1.0.0", real: "1.0.0" } },
      real: { ...optionalPeers("peer"), files: { "index.js": loads("peer") } },
      addon: looksFor({ packages: ["peer", "real"] }),
      scanner: {
        dependencies: { addon: "1.0.0" },
        files: { "index.js": `exports.scanner = { version: "1", scan: async () => [] };` },
      },
    });
    await ctx.ok("install");
    await appendFile(join(ctx.packageDir, "bunfig.toml"), `[install.security]\nscanner = "scanner"\n`);
    await ctx.save({ dependencies: { host: "1.0.0", scanner: "1.0.0" } });
    await ctx.ok("install");
    expect(ctx.found()[0]).toEqual({ real: "alone" });
  });

  test("a peer of the project can declare a tarball", async () => {
    using tarballs = await serveScriptPackages({ addon: looksFor({}) });
    using ctx = await setup(
      {},
      { dependencies: {}, peerDependencies: { addon: `${tarballs.registry}addon-1.0.0.tgz` } },
    );
    await ctx.ok("install");
    expect(ctx.found()).toEqual([{}]);
  });

  test("bun pm trust after --omit=dev", async () => {
    using ctx = await setup(
      {
        ...plain("peer"),
        host: { dependencies: { addon: "1.0.0", peer: "npm:other@1.0.0" } },
        addon: looksFor({ packages: ["peer"] }),
      },
      { devDependencies: { peer: "1.0.0" }, trustedDependencies: [] },
    );
    await ctx.ok("install", "--omit=dev");
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([{}]);
  });

  test.each([false, true])("the peer of a package that it does not declare (global store: %p)", async globalStore => {
    using ctx = await setup(
      {
        host: { dependencies: { real: "1.0.0", peer: "npm:other@1.0.0" } },
        real: { ...optionalPeers("peer"), files: { "index.js": `module.exports = require("peer");` } },
        addon: looksFor({ packages: ["real"] }),
      },
      { trustedDependencies: [] },
    );
    await appendFile(join(ctx.packageDir, "bunfig.toml"), `globalStore = ${globalStore}\n`);
    await ctx.ok("install");
    await ctx.ok("add", "--trust", "addon");
    expect(ctx.found()).toEqual([{}]);
  });

  test.each(["git", "file", "link"])("a %s dependency finds its devDependencies", async source => {
    const names = ["tool", "fork", "host", "namesake"];
    const { scripts, files } = looksFor({ commands: names.map(name => `of-${name}`) });
    using repo = tempDir("lifecycle-dev-dependencies", {
      ...files,
      "package.json": JSON.stringify({
        name: "addon",
        scripts: source === "git" ? { prepare: scripts.postinstall } : scripts,
        devDependencies: { forked: "1.0.0", namesake: "npm:other@1.0.0" },
        // The lockfile has the dependencies of the others.
        ...(source === "link" ? { dependencies: { tool: "1.0.0" } } : { optionalDependencies: { tool: "1.0.0" } }),
      }),
    });
    const dependencies = { host: "1.0.0", tool: "1.0.0", forked: "npm:fork@1.0.0", namesake: "1.0.0" };
    using ctx = await setup(Object.fromEntries(names.map(name => [name, command(`of-${name}`)])), { dependencies });
    await ctx.ok("install");
    if (source !== "git") cpSync(String(repo), join(ctx.packageDir, "addon"), { recursive: true });
    const addon = source === "git" ? commit(String(repo)) : `${source}:./addon`;
    await ctx.save({ dependencies: { ...dependencies, addon }, trustedDependencies: [] });
    await ctx.ok("install");
    await ctx.ok("pm", "trust", "addon");
    await ctx.ok("install", "--force");
    expect(ctx.found()).toEqual(Array(2).fill({ "of-tool": "command", "of-fork": "command" }));
  });

  test.each(["..", ".bun"])("bun pm trust with the name %s in bun.lock", async name => {
    using ctx = await setup(
      { host, addon: looksFor({}) },
      { dependencies: { host: "1.0.0", addon: "1.0.0" }, trustedDependencies: [] },
    );
    await ctx.ok("install");
    await ctx.editLockfile([`"peer"`, `"${name}"`]);
    await ctx.ok("pm", "trust", "addon");
    expect(ctx.found()).toEqual([{}]);
  });

  test.skipIf(hoisted)("packages with the same alias are in the global store", async () => {
    using ctx = await setup({ a: host, b: host }, { dependencies: { a: "1.0.0", b: "1.0.0" } });
    await appendFile(join(ctx.packageDir, "bunfig.toml"), "globalStore = true\n");
    await ctx.ok("install");
    const global = (name: string) => lstatSync(ctx.installed(".bun", `${name}@1.0.0`)).isSymbolicLink();
    expect([global("a"), global("b")]).toEqual([true, true]);
  });

  test("a name can be as long as a file name", async () => {
    using ctx = await setup({
      host: {
        dependencies: { addon: "1.0.0", [Buffer.alloc(isWindows ? 100 : 250, "a").toString()]: "npm:other@1.0.0" },
      },
      addon: looksFor({}),
    });
    await expectFound(ctx, "--force", {});
  });

  test("the scripts of the project find everything", async () => {
    const { scripts, files } = looksFor({ packages: ["member"], commands: ["of-host"] });
    using ctx = await setup(
      {
        host: {
          dependencies: { addon: "1.0.0", peer: "npm:other@1.0.0" },
          bin: { "of-host": "cli.js" },
          files: { "cli.js": cli },
        },
        addon: { scripts: { postinstall: "exit 0" } },
      },
      { scripts, workspaces: ["member"], dependencies: { host: "1.0.0", member: "workspace:*" } },
    );
    await write(join(ctx.packageDir, "member", "index.js"), loads("peer"));
    await write(join(ctx.packageDir, "look.js"), files["look.js"]);
    await write(join(ctx.packageDir, "member", "look.js"), files["look.js"]);
    await write(
      join(ctx.packageDir, "member", "package.json"),
      JSON.stringify({ name: "member", scripts, dependencies: { host: "1.0.0" }, ...optionalPeers("peer") }),
    );
    await ctx.ok("install", "--ignore-scripts");
    await ctx.ok("install", "--force");
    expect(ctx.found()).toEqual(Array(2).fill({ member: "other", "of-host": "command" }));
  });

  test.skipIf(!hoisted)("the script of a workspace does not wait if everything is in place", async () => {
    const { scripts, files } = runs(touch("started"));
    using ctx = await setup(
      { addon: runs(waitFor("started") + `require("fs").statSync(process.env.INIT_CWD + "/started");`) },
      { dependencies: { addon: "1.0.0" }, workspaces: ["member"] },
    );
    await write(join(ctx.packageDir, "member", "package.json"), JSON.stringify({ name: "member", scripts }));
    await write(join(ctx.packageDir, "member", "run.js"), files["run.js"]);
    await ctx.ok("install", "--concurrent-scripts=2");
  });

  describe("node_modules afterwards", () => {
    /** An install with an alias, a command and a folder of the user. The next one adds `addon`. */
    async function installed(addon: ScriptPackage, group = "dependencies", more: Record<string, ScriptPackage> = {}) {
      const ctx = await setup({
        host: { dependencies: { peer: "npm:other@1.0.0" }, bin: { "of-host": "cli.js" }, files: { "cli.js": cli } },
        addon,
        ...more,
      });
      await ctx.ok("install");
      await write(ctx.installed("mine", "index.js"), exports("mine"));
      await write(ctx.installed(".bin", "written"), "old");
      const before = ctx.layout();
      await ctx.save({ [group]: { host: "1.0.0", addon: "1.0.0" } });
      return Object.assign(ctx, {
        changes() {
          const after = ctx.layout().filter(path => !path.includes("addon"));
          return [...new Set(before).symmetricDifference(new Set(after))].map(path => path.replaceAll(sep, "/"));
        },
      });
    }

    test("has what a script made of the files that no package installs", async () => {
      using ctx = await installed(
        looksFor(
          { packages: ["mine"] },
          `const root = path.join(process.env.INIT_CWD, "node_modules");
          fs.appendFileSync(path.join(root, ".bin/written"), " new");
          fs.rmSync(path.join(root, "mine"), { recursive: true });`,
        ),
      );
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{ mine: "mine" }]);
      expect(ctx.changes()).toEqual(["node_modules/mine", "node_modules/mine/index.js"]);
      expect(readFileSync(ctx.installed(".bin", "written"), "utf8")).toBe("old new");
    });

    test("has a command that is running", async () => {
      const file = isWindows ? "wait.cmd" : "wait.sh";
      const wait = isWindows ? "@echo started\r\n@set /p line=\r\n" : "#!/bin/sh\necho started\nread line\n";
      using ctx = await setup({
        host: { bin: { "of-host": file }, files: { [file]: wait } },
        addon: looksFor({ commands: ["of-host"] }),
      });
      await ctx.ok("install");
      const path = ctx.installed(".bin", isWindows ? "of-host.exe" : "of-host");
      await using running = spawn({ cmd: [path], env: ctx.env, stdin: "pipe", stdout: "pipe", stderr: "inherit" });
      try {
        const { value } = await running.stdout.getReader().read();
        expect(Buffer.from(value!).toString()).toStartWith("started");
        await ctx.ok("add", "addon");
        expect(running.exitCode).toBeNull();
      } finally {
        running.stdin.end();
        await running.exited;
      }
      expect(ctx.found()).toEqual([{}]);
      expect(existsSync(path)).toBeTrue();
    });

    // On Windows a command is two other files.
    test.skipIf(isWindows)("has the command that a script wrote", async () => {
      using ctx = await installed({ scripts: { postinstall: "echo new > $INIT_CWD/node_modules/.bin/of-host" } });
      await ctx.ok("install");
      expect(ctx.changes()).toEqual([]);
      expect(readFileSync(ctx.installed("host", "cli.js"), "utf8")).toBe(cli);
    });

    // Windows does not run a link in PATH.
    test.skipIf(isWindows)("has the links of the user where a script finds them", async () => {
      using ctx = await installed(looksFor({ commands: ["absolute", "relative", "of-linked"] }));
      await write(join(ctx.packageDir, "tools", "cli.js"), cli);
      await chmod(join(ctx.packageDir, "tools", "cli.js"), 0o755);
      await symlink(join(ctx.packageDir, "tools", "cli.js"), ctx.installed(".bin", "absolute"));
      await symlink("../../tools/cli.js", ctx.installed(".bin", "relative"));
      await symlink("../tools", ctx.installed("linked"));
      await symlink("../linked/cli.js", ctx.installed(".bin", "of-linked"));
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{ absolute: "command", relative: "command", "of-linked": "command" }]);
    });

    test.skipIf(!hoisted || isWindows).each([
      { postinstall: "rm ../.bin/addon && echo new > ../.bin/addon", left: ["new\n"] },
      { postinstall: "exit 0", left: [cli] },
      { postinstall: "exit 1", left: [] },
    ])("has the command of a package inside another one after $postinstall", async ({ postinstall, left }) => {
      using ctx = await setup(
        {
          host: { optionalDependencies: { addon: "1.0.0" } },
          addon: { scripts: { postinstall }, ...command("addon") },
        },
        { dependencies: { host: "1.0.0", addon: "file:taken" } },
      );
      await ctx.ok("install");
      const bin = ctx.installed("host", "node_modules", ".bin");
      const files = existsSync(bin) ? await readdirSorted(bin) : [];
      expect(files.map(name => readFileSync(join(bin, name), "utf8"))).toEqual(left);
    });

    test.skipIf(!hoisted || isWindows)("has the file that an earlier script wrote over its command", async () => {
      using ctx = await setup(
        {
          host: { dependencies: { addon: "1.0.0", later: "1.0.0" } },
          addon: { scripts: { postinstall: "rm ../.bin/addon && echo new > ../.bin/addon" }, ...command("addon") },
          later: { scripts: { postinstall: "exit 0" } },
        },
        { dependencies: { host: "1.0.0", addon: "file:taken", later: "file:taken" } },
      );
      await ctx.ok("install");
      await ctx.ok("pm", "trust", "later");
      expect(readFileSync(ctx.installed("host", "node_modules", ".bin", "addon"), "utf8")).toBe("new\n");
    });

    test.each(["dependencies", "optionalDependencies"])(
      "has no name for one of the %s that is not found",
      async group => {
        using tarballs = await serveScriptPackages({});
        using ctx = await setup({
          host: { dependencies: { addon: "1.0.0" }, [group]: { addon: "1.0.0", peer: "npm:other@1.0.0" } },
          addon: looksFor({}),
        });
        await ctx.ok("install", "--lockfile-only");
        await ctx.editLockfile([`${ctx.registry}other-`, `${tarballs.registry}x-`]);
        await ctx.bun("install");
        expect(ctx.found()).toEqual([{}]);
        expect(ctx.layout().filter(path => path.includes("peer") && !path.includes("host"))).toEqual([]);
      },
    );

    test.skipIf(!hoisted)("has what a script added to the package above it", async () => {
      using ctx = await setup(
        {
          host: {
            dependencies: { addon: "1.0.0" },
            files: { "lib/old.js": "old", "lib/both.js": "old", "lib/kind": "old", "node_modules/.cache/old": "old" },
          },
          addon: looksFor(
            {},
            `for (const file of ["../../lib/new.js", "../../lib/both.js", "../../lib/kind/new", "../.cache/new"]) {
              fs.mkdirSync(path.resolve(file, ".."), { recursive: true });
              fs.writeFileSync(file, "new");
            }`,
          ),
        },
        { dependencies: { host: "1.0.0", addon: "file:taken" } },
      );
      await ctx.ok("install");
      const files = ["lib/old.js", "lib/new.js", "lib/both.js", "lib/kind/new"].concat(
        ["old", "new"].map(name => `node_modules/.cache/${name}`),
      );
      expect(files.map(name => readFileSync(ctx.installed("host", name), "utf8")).join()).toBe(
        "old,new,new,new,old,new",
      );
      expect(ctx.layout().filter(path => path.includes(".bun-held"))).toEqual([]);
    });

    test("is whole if a script fails, and a note names what it missed", async () => {
      using ctx = await installed({ ...optionalPeers("peer"), ...looksFor({}, `require("peer");`) });
      const { err, exitCode } = await ctx.bun("install");
      expect(err).toContain(`note: scripts find "peer" only if the package that installs it is in trustedDependencies`);
      expect(ctx.changes()).toEqual([]);
      expect(exitCode).toBe(1);
    });

    test("no note names what a script did not miss", async () => {
      using ctx = await installed({ scripts: { postinstall: "echo include/peer.h: file not found && exit 1" } });
      const { err, exitCode } = await ctx.bun("install");
      expect(err).toContain("include/peer.h: file not found");
      expect(err).not.toContain("note: scripts find");
      expect(exitCode).toBe(1);
    });

    // Windows does not delete the folder that a process runs in.
    test.skipIf(isWindows)("is whole if a script cannot start", async () => {
      using ctx = await installed({ scripts: { preinstall: "rm -rf $PWD", postinstall: "exit 0" } });
      const { err, exitCode } = await ctx.bun("install");
      expect(err).toContain("Failed to run script postinstall");
      expect(ctx.changes()).toEqual([]);
      expect(exitCode).toBe(1);
    });

    // Windows has no signals for this test and the ones with `kill` below.
    test.skipIf(isWindows)("is whole if a signal ends a script", async () => {
      using ctx = await installed({ scripts: { postinstall: "kill -TERM $$" } });
      const { err } = await ctx.bun("install");
      expect(err).toContain("terminated by SIGTERM");
      expect(ctx.changes()).toEqual([]);
    });

    // On Windows `slow` keeps its folder until it has ended.
    test.skipIf(isWindows)("is left to the next install if a script fails while another one runs", async () => {
      using ctx = await setup(
        {
          host: { dependencies: { alias: "npm:addon@1.0.0", peer: "npm:other@1.0.0" } },
          addon: looksFor({}),
          slow: runs(touch("started") + waitFor("go")),
          failing: runs(
            `${waitFor("started")} process.exit(require("fs").existsSync(process.env.INIT_CWD + "/go") ? 0 : 1);`,
          ),
        },
        {
          version: "1.0.0",
          dependencies: { host: "1.0.0", slow: "1.0.0", failing: "1.0.0" },
          trustedDependencies: ["addon", "slow", "failing"],
        },
      );
      await ctx.ok("install", "--ignore-scripts");
      const { err, exitCode } = await ctx.bun("install", "--force", "--concurrent-scripts=3");
      await writeFile(join(ctx.packageDir, "go"), "");
      expect(err).toContain("note: node_modules is incomplete until the next bun install");
      expect(exitCode).toBe(1);
      // The isolated linker runs all three at once.
      if (hoisted) expect(ctx.found()).toEqual([]);

      await ctx.ok("pm", "pack", "--dry-run");
      await ctx.save({ bundledDependencies: ["host"] });
      const pack = await ctx.bun("pm", "pack");
      expect(pack.err).toContain("error: node_modules is incomplete until the next bun install");
      expect(pack.exitCode).toBe(1);

      await ctx.ok("install");
      if (hoisted) expect(ctx.found()).toEqual([{}]);
      expect(ctx.layout().filter(path => path.includes(".bun-held"))).toEqual([]);
    });

    test("is whole if the script of an optional dependency fails", async () => {
      using ctx = await installed({ scripts: { postinstall: "exit 1" } }, "optionalDependencies");
      await ctx.ok("install");
      expect(ctx.changes()).toEqual([]);
    });

    /** In a process group of its own. */
    async function interrupted(
      ctx: { packageDir: string; env: Record<string, string | undefined> },
      ...args: string[]
    ) {
      await using proc = spawn({
        cmd: [bunExe(), ...args],
        cwd: ctx.packageDir,
        env: ctx.env,
        stdio: ["ignore", "ignore", "pipe"],
        detached: true,
      });
      const [err] = await Promise.all([proc.stderr.text(), proc.exited]);
      return { err, signal: proc.signalCode };
    }

    test.skipIf(isWindows)("is whole after a SIGINT for all processes", async () => {
      using ctx = await installed({ scripts: { postinstall: "kill -INT 0; while kill -0 $PPID; do :; done" } });
      const { err, signal } = await interrupted(ctx, "install");
      expect(err).not.toContain("incomplete");
      expect(ctx.changes()).toEqual([]);
      expect(signal).toBe("SIGINT");
    });

    test.skipIf(isWindows).each([
      { args: ["install"], trustedDependencies: ["addon", "addon-2", "addon-3"] },
      { args: ["pm", "trust", "--all"], trustedDependencies: [] },
    ])("is whole after SIGINT for bun $args, once the scripts have ended", async ({ args, trustedDependencies }) => {
      const until = (file: string) => `until test -s ${file} || ! kill -0 $PPID; do :; done`;
      // The first one looks when the second one is reaped, which is after the signal.
      const reaped = "while kill -0 $(cat pid) && kill -0 $PPID; do :; done";
      const peer = hoisted ? "node_modules/peer" : "node_modules/.bun/node_modules/peer";
      const first = `echo > started; ${until("pid")}; ${reaped}; test -e ${peer} || echo > missed; kill -INT $PPID`;
      const second = `${until("started")}; kill -INT $PPID; echo $$ > pid; exit 1`;
      const scripts = {
        install: `cd $INIT_CWD; if mkdir first; then ${first}; elif mkdir second; then ${second}; else echo > late; fi`,
        postinstall: "echo > $INIT_CWD/late",
      };
      using ctx = await installed({ scripts }, "dependencies", { "addon-2": { scripts }, "addon-3": { scripts } });
      await ctx.save({
        dependencies: { host: "1.0.0", addon: "1.0.0", "addon-2": "1.0.0", "addon-3": "1.0.0" },
        trustedDependencies,
      });
      if (args[0] === "pm") await ctx.ok("install");
      const { err, signal } = await interrupted(ctx, ...args, "--concurrent-scripts=2");
      expect(err).not.toContain("error:");
      expect(["missed", "late"].filter(file => existsSync(join(ctx.packageDir, file)))).toEqual(["missed"]);
      expect(ctx.changes()).toEqual([]);
      expect(signal).toBe("SIGINT");
    });

    test.skipIf(isWindows)("is left to the next install if a script does not end after SIGINT", async () => {
      const look = looksFor({ packages: ["peer"] }, touch("looked")).files["look.js"];
      using ctx = await installed({
        // It is not a child of the install, and ends after it.
        scripts: { postinstall: "INSTALL=$PPID bun --no-install look.js; true" },
        files: {
          "look.js": `try { for (let signal = 2; ; signal = 0) process.kill(+process.env.INSTALL, signal); } catch {} ${look}`,
        },
      });
      delete ctx.env.BUN_FEATURE_FLAG_NO_ORPHANS;
      const { err, signal } = await interrupted(ctx, "install");
      expect(err).toContain("note: node_modules is incomplete until the next bun install");
      expect(signal).toBe("SIGINT");
      await ctx.until("looked", 60_000);
      expect(ctx.found()).toEqual([{}]);
      await ctx.ok("install", "--ignore-scripts");
      expect(ctx.changes()).toEqual([]);
    });

    test.skipIf(isWindows || isRoot).each(["000", "300", "444"])(
      "is whole if that of a workspace has the mode %s",
      async mode => {
        using ctx = await installed(looksFor({ packages: ["peer"] }));
        await ctx.save({ dependencies: { host: "1.0.0", addon: "1.0.0" }, workspaces: ["member"] });
        await write(join(ctx.packageDir, "member", "package.json"), `{ "name": "member" }`);
        const closed = join(ctx.packageDir, "member", "node_modules");
        await mkdir(join(closed, "inside"), { recursive: true });
        chmodSync(closed, parseInt(mode, 8));
        const { exitCode } = await ctx.bun("install");
        chmodSync(closed, 0o755);
        expect(ctx.found()).toEqual([{}]);
        expect(ctx.layout().filter(path => path.includes(".bun-held"))).toEqual([]);
        expect(exitCode).toBe(0);
      },
    );

    test.skipIf(isWindows || isRoot)("is left to the next install if it cannot be read", async () => {
      using ctx = await installed({ scripts: { postinstall: "chmod 300 $INIT_CWD/node_modules" } });
      const { err, exitCode } = await ctx.bun("install");
      chmodSync(ctx.installed(), 0o755);
      expect(err).toContain("failed to restore node_modules");
      expect(exitCode).toBe(1);
      await ctx.ok("install", "--ignore-scripts");
      expect(ctx.changes()).toEqual([]);
    });

    test.skipIf(isWindows)("SIGINT in a script of the project restores the terminal", async () => {
      using ctx = await installed(looksFor({}));
      await ctx.save({
        dependencies: { host: "1.0.0", addon: "1.0.0" },
        scripts: { postinstall: "stty -echo; kill -INT $PPID" },
      });
      await using terminal = new Bun.Terminal({ data() {} });
      const ECHO = 0x8;
      await using proc = spawn({ cmd: [bunExe(), "install"], cwd: ctx.packageDir, env: ctx.env, terminal });
      await proc.exited;
      expect(terminal.localFlags & ECHO).toBe(ECHO);
      expect(proc.signalCode).toBe("SIGINT");
    });

    test.skipIf(isWindows)("is whole if SIGINT is ignored", async () => {
      using ctx = await installed({ scripts: { postinstall: "kill -INT $PPID" } });
      await using proc = spawn({
        cmd: ["sh", "-c", `trap "" INT; exec "$0" install`, bunExe()],
        cwd: ctx.packageDir,
        env: ctx.env,
        stdio: ["ignore", "ignore", "ignore"],
      });
      expect(await proc.exited).toBe(0);
      expect(ctx.changes()).toEqual([]);
    });

    const restoring = [
      [["install", "--ignore-scripts"]],
      [["prune"]],
      [["pm", "trust", "host"]],
      [["patch", "--commit", "node_modules/missing"]],
    ];

    test.skipIf(isWindows).each(restoring)("is whole after a kill and bun %j", async args => {
      using ctx = await installed({ scripts: { postinstall: "kill -KILL $PPID" } });
      await ctx.ok("install", "--lockfile-only");
      expect((await ctx.bun("install")).exitCode).toBe(137);
      expect(ctx.changes()).not.toEqual([]);
      await ctx.bun(...args);
      expect(ctx.changes().filter(path => !path.includes("mine"))).toEqual([]);
    });

    test.skipIf(isWindows).each(restoring)("has the first of two commands after a kill and bun %j", async args => {
      using ctx = await setup(
        {
          host: command("both"),
          tool: command("both"),
          addon: { dependencies: { tool: "1.0.0" }, scripts: { postinstall: "kill -KILL $PPID" } },
        },
        { dependencies: { host: "1.0.0", tool: "1.0.0", addon: "1.0.0" } },
      );
      await ctx.ok("install", "--ignore-scripts");
      expect(readlinkSync(ctx.installed(".bin", "both"))).toBe("../host/cli.js");
      expect((await ctx.bun("install", "--force")).exitCode).toBe(137);
      expect(readlinkSync(ctx.installed(".bin", "both"))).toBe("../tool/cli.js");
      await ctx.bun(...args);
      expect(readlinkSync(ctx.installed(".bin", "both"))).toBe("../host/cli.js");
    });

    test.skipIf(isWindows).each([
      { link: ".bin/of-host", older: "../host/older.js", newer: "../host/cli.js" },
      { link: "@scope/link", older: "../addon", newer: "../host" },
    ])("has the newer of two links at $link", async ({ link, older, newer }) => {
      using ctx = await installed({});
      await ctx.ok("install");
      await write(ctx.installed(".bun-held.lock"), "");
      for (const [path, target] of [
        [ctx.installed(link), newer],
        [ctx.installed(".bun-held", link), older],
      ]) {
        await rm(path, { force: true });
        await mkdir(join(path, ".."), { recursive: true });
        await symlink(target, path);
      }
      await ctx.bun("patch", "--commit", "node_modules/missing");
      expect(readlinkSync(ctx.installed(link))).toBe(newer);
      expect(ctx.layout().filter(path => path.includes(".bun-held"))).toEqual([]);
    });

    const refused = "error: the script of a dependency cannot change the node_modules of the project that installs it";

    test.each(restoring)("stays as it is for a script that runs bun %j", async args => {
      using ctx = await installed({
        ...looksFor({ packages: ["peer"], commands: ["of-host"] }),
        scripts: {
          install: `cd $INIT_CWD && $npm_execpath ${args.join(" ")} 2> nested.txt || exit 0`,
          postinstall: "bun --no-install look.js",
        },
      });
      await ctx.ok("install", "--lockfile-only");
      await ctx.ok("install");
      expect(readFileSync(join(ctx.packageDir, "nested.txt"), "utf8")).toContain(refused);
      expect(ctx.found()).toEqual([{}]);
      expect(ctx.changes()).toEqual([]);
    });

    test.skipIf(isWindows)("stays as it is for a script that runs bun install after a kill", async () => {
      const look = looksFor({ packages: ["peer"] }, touch("looked")).files["look.js"];
      using ctx = await installed({
        scripts: { postinstall: "INSTALL=$PPID bun --no-install look.js; true" },
        files: {
          "look.js": `try { for (;;) process.kill(+process.env.INSTALL, "SIGKILL"); } catch {}
            const { INIT_CWD: cwd, npm_execpath } = process.env;
            Bun.spawnSync({ cmd: [npm_execpath, "install"], cwd, stderr: Bun.file(cwd + "/nested.txt") });
            ${look}`,
        },
      });
      delete ctx.env.BUN_FEATURE_FLAG_NO_ORPHANS;
      expect((await ctx.bun("install")).exitCode).toBe(137);
      await ctx.until("looked", 60_000);
      expect(readFileSync(join(ctx.packageDir, "nested.txt"), "utf8")).toContain(refused);
      expect(ctx.found()).toEqual([{}]);
      await ctx.ok("install", "--ignore-scripts");
      expect(ctx.changes()).toEqual([]);
    });

    test("a script cannot run bun install if nothing is moved", async () => {
      using ctx = await setup(
        { addon: { scripts: { postinstall: "cd $INIT_CWD && $npm_execpath install --ignore-scripts" } } },
        { dependencies: { addon: "1.0.0" } },
      );
      const { err, exitCode } = await ctx.bun("install");
      expect(err).toContain(refused);
      expect(exitCode).toBe(1);
    });

    test("a script runs bun install in another project, where an install was killed", async () => {
      using ctx = await installed({ scripts: { postinstall: "cd $INIT_CWD/taken && $npm_execpath install" } });
      await write(join(ctx.packageDir, "taken", "package.json"), `{ "dependencies": { "one": "file:../taken" } }`);
      await write(join(ctx.packageDir, "taken", "node_modules", ".bun-held.lock"), "");
      await write(join(ctx.packageDir, "taken", "node_modules", ".bun-held", "back", "index.js"), "");
      await ctx.ok("install");
      expect(existsSync(join(ctx.packageDir, "taken", "node_modules", "back", "index.js"))).toBeTrue();
      expect(ctx.changes()).toEqual([]);
    });

    test("a script in another project cannot run bun install in the first one", async () => {
      using ctx = await installed({
        scripts: { postinstall: "cd $INIT_CWD/taken && $npm_execpath install" },
      });
      // $INIT_CWD is inherited.
      const inner = { scripts: { postinstall: "cd $INIT_CWD && $npm_execpath install --ignore-scripts" } };
      await write(join(ctx.packageDir, "inner", "package.json"), JSON.stringify({ name: "inner", ...inner }));
      await write(
        join(ctx.packageDir, "taken", "package.json"),
        JSON.stringify({ dependencies: { inner: "file:../inner" }, trustedDependencies: ["inner"] }),
      );
      const { err, exitCode } = await ctx.bun("install");
      expect(err).toContain(refused);
      expect(exitCode).toBe(1);
    });

    test("is whole for another install, which waits", async () => {
      const { scripts, files } = looksFor({ packages: ["peer"] });
      const look = touch("started") + waitFor("go") + files["look.js"];
      using ctx = await installed({ scripts, files: { "look.js": look } });
      const first = ctx.ok("install");
      await Promise.race([first, ctx.until("started", 60_000)]);
      await using second = spawn({
        cmd: [bunExe(), "install", "--ignore-scripts"],
        cwd: ctx.packageDir,
        env: ctx.env,
        stdio: ["ignore", "ignore", "pipe"],
      });
      let err = "";
      for await (const chunk of second.stderr) {
        err += Buffer.from(chunk);
        if (err.includes("note: waiting")) break;
      }
      await writeFile(join(ctx.packageDir, "go"), "");
      await first;
      expect(err).toContain("note: waiting for the scripts of another install in this project");
      expect(ctx.found()).toEqual([{}]);
      expect(await second.exited).toBe(0);
      expect(ctx.changes()).toEqual([]);
    });

    test.skipIf(!hoisted || isWindows).each([
      { args: ["install"], trustedDependencies: ["addon", "first"] },
      { args: ["pm", "trust", "--all"], trustedDependencies: [] },
    ])("has one lock for scripts that bun $args runs in turn", async ({ args, trustedDependencies }) => {
      const lock = "node_modules/.bun-held.lock";
      const scripts = { postinstall: `cd $INIT_CWD; ln ${lock} same || (test ${lock} -ef same && echo > kept)` };
      using ctx = await setup(
        { host: { dependencies: { addon: "1.0.0", peer: "npm:other@1.0.0" } }, addon: { scripts }, first: { scripts } },
        { dependencies: { host: "1.0.0", addon: "file:taken", first: "1.0.0" }, trustedDependencies },
      );
      if (args[0] === "pm") await ctx.ok("install");
      await ctx.ok(...args);
      expect(existsSync(join(ctx.packageDir, "kept"))).toBeTrue();
      expect(ctx.layout().filter(path => path.includes(".bun-held"))).toEqual([]);
    });

    test("gets what is in .bun-held, and nothing else does", async () => {
      using ctx = await installed({});
      using outside = tempDir("lifecycle-outside", { "kept.txt": "kept", "folder/kept.txt": "kept" });
      await write(ctx.installed(".bun-held.lock"), "");
      await write(ctx.installed(".bun-held", "back", "index.js"), "");
      await write(ctx.installed(".bun-held", "to", "new.txt"), "");
      await write(ctx.installed(".bun-held", "to", "kept.txt"), "");
      await write(ctx.installed(".bun-held", "@scope", "to", "new.txt"), "");
      await mkdir(ctx.installed("@scope"));
      await mkdir(ctx.installed("from"));
      for (const link of ["to", "@scope/to", ".bun-held/from"]) {
        await symlink(String(outside), ctx.installed(link), "junction");
      }
      await ctx.ok("install", "--ignore-scripts");
      expect(await readdirSorted(ctx.installed("back"))).toEqual(["index.js"]);
      expect(await readdirSorted(ctx.installed("from"))).toEqual([]);
      expect(await readdirSorted(String(outside))).toEqual(["folder", "kept.txt"]);
      expect(readFileSync(join(String(outside), "kept.txt"), "utf8")).toBe("kept");
      expect(ctx.layout().filter(path => path.includes(".bun-held"))).toEqual([]);
    });

    test("keeps its files if .bun-held has older ones", async () => {
      using ctx = await installed(looksFor({}));
      await write(ctx.installed(".bun-held", ".bin", isWindows ? "of-host.exe" : "of-host"), "older");
      await ctx.ok("install");
      expect(ctx.changes()).toEqual([]);
      expect(readFileSync(ctx.installed(".bin", isWindows ? "of-host.exe" : "of-host"), "latin1")).not.toBe("older");
    });

    test("gets nothing from behind a link at .bun-held", async () => {
      using ctx = await installed(looksFor({ packages: ["peer"] }));
      using outside = tempDir("lifecycle-outside", { "kept.txt": "kept" });
      await symlink(String(outside), ctx.installed(".bun-held.lock"), "junction");
      await symlink(String(outside), ctx.installed(".bun-held"), "junction");
      await ctx.ok("install");
      expect(ctx.found()).toEqual([{}]);
      expect(ctx.changes()).toEqual([]);
      expect(await readdirSorted(String(outside))).toEqual(["kept.txt"]);
    });

    test.skipIf(isWindows || isRoot)("is not written to if there is nothing to move", async () => {
      using ctx = await setup({ host: {}, addon: looksFor({}) }, { dependencies: { addon: "1.0.0" } });
      await ctx.save({ trustedDependencies: [] });
      await ctx.ok("install");
      await chmod(ctx.installed(), 0o555);
      const { exitCode } = await ctx.bun("pm", "trust", "addon");
      await chmod(ctx.installed(), 0o755);
      expect(ctx.found()).toEqual([{}]);
      expect(exitCode).toBe(0);
    });

    test.skipIf(isWindows || isRoot).each([[["install", "--force"]], [["pm", "trust", "addon"]]])(
      "fails bun %j if it cannot be restored",
      async args => {
        const folder = hoisted ? ".bin" : ".bun/node_modules";
        using ctx = await installed({ scripts: { postinstall: `chmod a-w $INIT_CWD/node_modules/${folder}` } });
        const dependencies = { host: "1.0.0", addon: "1.0.0" };
        await ctx.save({ dependencies, trustedDependencies: [] });
        await ctx.ok("install");
        if (args[0] === "install") await ctx.save({ dependencies });
        const { err, exitCode } = await ctx.bun(...args);
        await chmod(ctx.installed(folder), 0o755);
        expect(err).toContain("failed to restore node_modules");
        expect(exitCode).toBe(1);

        await ctx.ok("install", "--ignore-scripts");
        expect(ctx.changes()).toEqual([]);
      },
    );

    test.skipIf(isWindows || isRoot)("counts a package that cannot be linked once", async () => {
      using ctx = await setup({ host, addon: looksFor({}), "@scope/x": {} });
      await ctx.ok("install");
      await mkdir(ctx.installed("@scope"), { mode: 0o555 });
      await ctx.save({ dependencies: { host: "1.0.0", addon: "1.0.0", "@scope/x": "1.0.0" } });
      const { out, err, exitCode } = await ctx.bun("install");
      await chmod(ctx.installed("@scope"), 0o755);
      expect(out + err).toContain("Failed to install 1 package");
      expect(exitCode).toBe(1);
    });

    test.skipIf(!hoisted)("a link over a package is left alone", async () => {
      using ctx = await setup(
        { host: { dependencies: { addon: "1.0.0" } }, addon: looksFor({ files: ["mine.txt"] }) },
        { dependencies: { host: "1.0.0", addon: "file:taken" }, trustedDependencies: [] },
      );
      await ctx.ok("install");
      using checkout = tempDir("lifecycle-checkout", { "mine.txt": "" });
      cpSync(ctx.installed("host"), String(checkout), { recursive: true });
      await rm(ctx.installed("host"), { recursive: true });
      await symlink(String(checkout), ctx.installed("host"), "junction");
      await write(
        join(String(checkout), "node_modules", "addon", "look.js"),
        `const fs = require("fs"); fs.writeFileSync(process.env.FOUND, JSON.stringify(fs.readdirSync("../..").sort()));`,
      );
      await ctx.ok("pm", "trust", "addon");
      expect(ctx.found()).toEqual([["mine.txt", "node_modules", "package.json"]]);
    });

    test.skipIf(isWindows || isRoot).each(["dependencies", "optionalDependencies"])(
      "has no package whose scripts could not start (%s)",
      async group => {
        using ctx = await installed(looksFor({}), group);
        await chmod(ctx.installed(".bin"), 0o555);
        const { err, exitCode } = await ctx.bun("install");
        await chmod(ctx.installed(".bin"), 0o755);
        expect(err).toContain("failed to prepare node_modules for scripts");
        expect(ctx.found()).toEqual([]);
        expect(ctx.changes()).toEqual([]);
        expect(exitCode).toBe(1);

        await ctx.ok("install");
        expect(ctx.found()).toEqual([{}]);
      },
    );
  });
});

// Bun skips the install scripts of sharp from 0.33.0 on, which gets its binary from `@img/sharp-*` packages.
describe.concurrent.each(["hoisted", "isolated"] as const)("scripts that bun skips by itself (%s)", linker => {
  const sharp = { scripts: { install: "echo ran > ran.txt" } };

  test.each([
    { from: "the registry", spec: () => "1.0.0", ran: false },
    { from: "a tarball", spec: (registry: string) => `${registry}sharp-1.0.0.tgz`, ran: true },
    { from: "a folder", spec: () => "file:./fork", ran: true },
    { from: "a workspace", spec: () => "workspace:*", ran: true },
  ])("sharp from $from (runs: $ran)", async ({ from, spec, ran }) => {
    using ctx = await setupScriptPackages(linker, { sharp });
    await write(
      join(ctx.packageDir, "fork", "package.json"),
      JSON.stringify({ name: "sharp", version: "1.0.0", ...sharp }),
    );
    await writeFile(
      ctx.packageJson,
      JSON.stringify({
        name: "foo",
        workspaces: from === "a workspace" ? ["fork"] : undefined,
        dependencies: { sharp: spec(ctx.registry) },
        trustedDependencies: ["sharp"],
      }),
    );

    const { err, exitCode } = await ctx.bun("install");
    expect(err).not.toContain("error:");
    expect(existsSync(ctx.installed("sharp", "ran.txt"))).toBe(ran);
    expect(exitCode).toBe(0);
  });

  test.each([
    { list: "no list", ignoreScripts: undefined, ran: ["plain"] },
    { list: "an empty list", ignoreScripts: [], ran: ["plain", "sharp"] },
    { list: "another name", ignoreScripts: ["other"], ran: ["plain", "sharp"] },
    { list: "a dependency", ignoreScripts: ["plain"], ran: ["sharp"] },
  ])("an ignoreScripts list in package.json replaces them: $list", async ({ ignoreScripts, ran }) => {
    using ctx = await setupScriptPackages(linker, { sharp, plain: sharp });
    await writeFile(
      ctx.packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: { sharp: "1.0.0", plain: "1.0.0" },
        trustedDependencies: ["sharp", "plain"],
        ignoreScripts,
      }),
    );

    const { err, exitCode } = await ctx.bun("install");
    expect(err).not.toContain("error:");
    expect(["plain", "sharp"].filter(name => existsSync(ctx.installed(name, "ran.txt")))).toEqual(ran);
    expect(exitCode).toBe(0);
  });
});

// A package with a binding.gyp and neither an `install` nor a `preinstall` script gets
// `node-gyp rebuild` as its install script, unless its package.json says `"gypfile": false`.
describe.concurrent.each(["hoisted", "isolated"] as const)("default node-gyp script (%s)", linker => {
  // The scripts of a registry package are read once it is linked, the others' when they are resolved.
  const sources = ["registry", "tarball", "folder"] as const;
  const rows = sources.flatMap(source =>
    [undefined, false].flatMap(gypfile =>
      [undefined, { postinstall: "echo ran > ran.txt" }].map(scripts => ({
        source,
        gypfile,
        scripts,
        title: `${source}, gypfile: ${gypfile}, ${scripts ? "a postinstall" : "no scripts"}`,
        total: Number(gypfile !== false) + Number(scripts !== undefined),
      })),
    ),
  );

  async function setup({ source, gypfile, scripts }: (typeof rows)[number], trustedDependencies: string[]) {
    const native = { gypfile, scripts, hasInstallScript: true, dependencies: { "node-gyp": "1.0.0" } };
    const ctx = await setupScriptPackages(linker, {
      "node-gyp": fakeNodeGyp,
      native: { ...native, files: { "binding.gyp": "" } },
    });
    if (source === "folder") {
      await mkdir(join(ctx.packageDir, "native"));
      await Promise.all([
        writeFile(join(ctx.packageDir, "native", "package.json"), JSON.stringify({ name: "native", ...native })),
        writeFile(join(ctx.packageDir, "native", "binding.gyp"), ""),
      ]);
    }
    const spec = { registry: "1.0.0", tarball: `${ctx.registry}native-1.0.0.tgz`, folder: "file:./native" }[source];
    await writeFile(
      ctx.packageJson,
      JSON.stringify({ name: "foo", dependencies: { native: spec }, trustedDependencies }),
    );
    return ctx;
  }

  test.each(rows)("trusted: $title", async row => {
    using ctx = await setup(row, ["native"]);
    const { out, err, exitCode } = await ctx.bun("install");
    expect(err).not.toContain("error:");
    expect(out).not.toContain("Blocked");
    expect({
      nodeGyp: existsSync(ctx.installed("native", "build.node")),
      postinstall: existsSync(ctx.installed("native", "ran.txt")),
    }).toEqual({ nodeGyp: row.gypfile !== false, postinstall: row.scripts !== undefined });
    expect(exitCode).toBe(0);
  });

  test.each(rows)("blocked: $title", async row => {
    using ctx = await setup(row, []);
    const { out, err, exitCode } = await ctx.bun("install");
    expect(err).not.toContain("error:");
    expect(out.match(/Blocked \d+ postinstalls?/)?.[0]).toBe(
      [undefined, "Blocked 1 postinstall", "Blocked 2 postinstalls"][row.total],
    );
    expect(exitCode).toBe(0);

    if (row.gypfile === false) {
      const untrusted = await ctx.bun("pm", "untrusted");
      expect(untrusted.out).not.toContain("node-gyp rebuild");
      expect(untrusted.exitCode).toBe(0);
    }
  });

  test.each(rows.filter(({ source }) => source === "folder"))("the project itself: $title", async row => {
    using ctx = await setupScriptPackages(linker, { "node-gyp": fakeNodeGyp });
    await Promise.all([
      writeFile(join(ctx.packageDir, "binding.gyp"), ""),
      writeFile(
        ctx.packageJson,
        JSON.stringify({
          name: "foo",
          gypfile: row.gypfile,
          scripts: row.scripts,
          dependencies: { "node-gyp": "1.0.0" },
        }),
      ),
    ]);
    const { err, exitCode } = await ctx.bun("install");
    expect(err).not.toContain("error:");
    expect({
      nodeGyp: existsSync(join(ctx.packageDir, "build.node")),
      postinstall: existsSync(join(ctx.packageDir, "ran.txt")),
    }).toEqual({ nodeGyp: row.gypfile !== false, postinstall: row.scripts !== undefined });
    expect(exitCode).toBe(0);
  });
});

// Each script reports that it's running and then stays alive until the test writes a line into its pipe. So the number
// of scripts that run at once is counted, not timed.
describe.concurrent.each(["hoisted", "isolated"] as const)("scripts that run at the same time (%s)", linker => {
  const names = ["a", "b", "c", "d"];

  test.skipIf(isWindows).each([
    { title: "--concurrent-scripts=1", bunfig: "", args: ["--concurrent-scripts=1"], limit: 1 },
    { title: "--concurrent-scripts=2", bunfig: "", args: ["--concurrent-scripts=2"], limit: 2 },
    { title: "concurrentScripts = 1", bunfig: "concurrentScripts = 1\n", args: [], limit: 1 },
    {
      title: "--concurrent-scripts=3 over concurrentScripts = 1",
      bunfig: "concurrentScripts = 1\n",
      args: ["--concurrent-scripts=3"],
      limit: 3,
    },
    // The default is twice the number of threads, which is at least 2.
    { title: "--concurrent-scripts=0 is the default", bunfig: "", args: ["--concurrent-scripts=0"], limit: 4 },
    {
      title: "--concurrent-scripts=0 leaves concurrentScripts = 1",
      bunfig: "concurrentScripts = 1\n",
      args: ["--concurrent-scripts=0"],
      limit: 1,
    },
  ])(
    "$title",
    async ({ bunfig, args, limit }) => {
      const late = Promise.withResolvers<void>();
      // The hoisted linker starts no script before every package of the project is in place.
      if (linker === "hoisted") late.resolve();
      using ctx = await setupScriptPackages(linker, {
        ...Object.fromEntries(
          names.map(name => [
            name,
            { scripts: { postinstall: `echo ${name} >> "$STARTED" && read line < "$GATES/${name}"` } },
          ]),
        ),
        late: { hold: late.promise },
      });
      await appendFile(join(ctx.packageDir, "bunfig.toml"), bunfig);
      await writeFile(
        ctx.packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: Object.fromEntries([...names, "late"].map(name => [name, "1.0.0"])),
          trustedDependencies: names,
        }),
      );
      // With a lockfile, the linker downloads what it links. Without one, everything is downloaded before it starts.
      expect((await ctx.bun("install", "--lockfile-only")).exitCode).toBe(0);

      const gates = join(ctx.packageDir, "gates");
      await mkdir(gates);
      expect(Bun.spawnSync({ cmd: ["mkfifo", ...names.map(name => join(gates, name))] }).exitCode).toBe(0);
      // Also opened for reading, so that a line written before the script opens its end stays in the pipe.
      const pipes = new Map(
        names.map(name => [name, openSync(join(gates, name), fsConstants.O_RDWR | fsConstants.O_NONBLOCK)]),
      );
      const log = join(ctx.packageDir, "started.txt");
      const started = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);

      await using proc = spawn({
        cmd: [bunExe(), "install", ...args],
        cwd: ctx.packageDir,
        env: { ...ctx.env, STARTED: log, GATES: gates },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const until = async (condition: () => boolean) => {
        while (!condition()) {
          if (proc.exitCode !== null) throw new Error(`bun install exited with ${proc.exitCode}`);
          await Bun.sleep(1);
        }
      };
      try {
        for (let done = 0; done < names.length; done += limit) {
          const expected = Math.min(names.length, done + limit);
          await until(() => started().length >= expected);
          // Downloading, extracting and linking one more package gives a linker without a limit
          // all the time it needs to start the other scripts.
          late.resolve();
          await until(() => existsSync(ctx.installed("late", "package.json")));
          expect(started()).toHaveLength(expected);
          for (const name of started().slice(done)) writeSync(pipes.get(name)!, "\n");
        }
        const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        expect(err).not.toContain("error:");
        expect(started().sort()).toEqual(names);
        expect(exitCode).toBe(0);
      } finally {
        // A script that is still there ends: it finds no pipe to open, or a line in the one it has open.
        rmSync(gates, { recursive: true, force: true });
        for (const pipe of pipes.values()) {
          writeSync(pipe, "\n");
          closeSync(pipe);
        }
      }
    },
    30_000,
  );

  test.skipIf(isWindows)(
    "a script that ends makes room for the next one while another keeps running",
    async () => {
      using ctx = await setupScriptPackages(
        linker,
        Object.fromEntries(
          names.map(name => [
            name,
            { scripts: { postinstall: `echo ${name} >> "$STARTED" && read line < "$GATES/${name}"` } },
          ]),
        ),
      );
      await writeFile(
        ctx.packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: Object.fromEntries(names.map(name => [name, "1.0.0"])),
          trustedDependencies: names,
        }),
      );
      expect((await ctx.bun("install", "--lockfile-only")).exitCode).toBe(0);

      const gates = join(ctx.packageDir, "gates");
      await mkdir(gates);
      expect(Bun.spawnSync({ cmd: ["mkfifo", ...names.map(name => join(gates, name))] }).exitCode).toBe(0);
      const pipes = new Map(
        names.map(name => [name, openSync(join(gates, name), fsConstants.O_RDWR | fsConstants.O_NONBLOCK)]),
      );
      const log = join(ctx.packageDir, "started.txt");
      const started = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);

      await using proc = spawn({
        cmd: [bunExe(), "install", "--concurrent-scripts=2"],
        cwd: ctx.packageDir,
        env: { ...ctx.env, STARTED: log, GATES: gates },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      try {
        // The first one keeps running to the end, so each of the others has to start while it runs.
        for (let count = 2; count <= names.length; count++) {
          while (started().length < count) {
            if (proc.exitCode !== null) throw new Error(`bun install exited with ${proc.exitCode}`);
            await Bun.sleep(1);
          }
          expect(started()).toHaveLength(count);
          writeSync(pipes.get(started()[count - 1])!, "\n");
        }
        writeSync(pipes.get(started()[0])!, "\n");
        const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        expect(err).not.toContain("error:");
        expect(exitCode).toBe(0);
      } finally {
        rmSync(gates, { recursive: true, force: true });
        for (const pipe of pipes.values()) {
          writeSync(pipe, "\n");
          closeSync(pipe);
        }
      }
    },
    10_000,
  );

  test("packages that a later install trusts, one script at a time", async () => {
    using ctx = await setupScriptPackages(
      linker,
      Object.fromEntries(
        names.map(name => [
          name,
          { scripts: { preinstall: "echo pre > pre.txt", postinstall: "echo post > post.txt" } },
        ]),
      ),
    );
    const manifest = { name: "foo", dependencies: Object.fromEntries(names.map(name => [name, "1.0.0"])) };
    await writeFile(ctx.packageJson, JSON.stringify(manifest));
    const blocked = await ctx.bun("install");
    expect(blocked.out).toContain("Blocked 8 postinstalls");
    expect(blocked.exitCode).toBe(0);

    await writeFile(ctx.packageJson, JSON.stringify({ ...manifest, trustedDependencies: names }));
    const { err, exitCode } = await ctx.bun("install", "--concurrent-scripts=1");
    expect(err).not.toContain("error:");
    expect(
      names.filter(name => existsSync(ctx.installed(name, "pre.txt")) && existsSync(ctx.installed(name, "post.txt"))),
    ).toEqual(names);
    expect(exitCode).toBe(0);
  });
});

// A failed script ends the install. The next install runs it again, and with it every script that
// the failure kept from running or from finishing.
describe.concurrent.each(["hoisted", "isolated"] as const)("the install after a failed script (%s)", linker => {
  const names = ["a", "b", "c", "needs-a"];
  // Appends its name to $RUNS, then fails once $RUNS has $FAIL_AT lines.
  const counted = (name: string) => `echo ${name} >> "$RUNS" && test $(wc -l < "$RUNS") -lt $FAIL_AT`;

  async function setup(script: "preinstall" | "install" | "postinstall") {
    const ctx = await setupScriptPackages(
      linker,
      Object.fromEntries(
        names.map(name => [
          name,
          { scripts: { [script]: counted(name) }, dependencies: name === "needs-a" ? { a: "1.0.0" } : undefined },
        ]),
      ),
    );
    await writeFile(
      ctx.packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: Object.fromEntries(names.map(name => [name, "1.0.0"])),
        trustedDependencies: names,
      }),
    );
    return {
      ctx,
      async install(run: string, failAt: number, ...args: string[]) {
        const runs = join(ctx.packageDir, run);
        ctx.env.RUNS = runs;
        ctx.env.FAIL_AT = String(failAt);
        const { err, exitCode } = await ctx.bun("install", ...args);
        return {
          errors: splitErrLines(err).filter(line => line.startsWith("error:")),
          ran: existsSync(runs) ? readFileSync(runs, "utf8").split("\n").filter(Boolean) : [],
          exitCode,
        };
      },
    };
  }

  // One at a time, so that the third script to start is the one that fails. Two have finished and aren't run again, and
  // one hasn't started.
  test.skipIf(isWindows).each([
    { title: "preinstall", script: "preinstall", args: [] },
    { title: "install", script: "install", args: [] },
    { title: "postinstall", script: "postinstall", args: [] },
    { title: "postinstall, --frozen-lockfile", script: "postinstall", args: ["--frozen-lockfile"] },
  ] as const)("$title: runs what did not finish, and only that", async ({ script, args }) => {
    const { ctx, install } = await setup(script);
    using _ = ctx;
    if (args.length > 0) expect((await ctx.bun("install", "--lockfile-only")).exitCode).toBe(0);

    const first = await install("first.txt", 3, "--concurrent-scripts=1", ...args);
    expect(first).toEqual({
      errors: [`error: ${script} script from "${first.ran[2]}" exited with 1`],
      ran: [expect.any(String), expect.any(String), expect.any(String)],
      exitCode: 1,
    });

    const unfinished = names.filter(name => !first.ran.slice(0, 2).includes(name));
    const second = await install("second.txt", 100, ...args);
    expect({ ...second, ran: second.ran.sort() }).toEqual({
      errors: [],
      // After a preinstall the isolated linker still links the package's bins, on another thread:
      // the package may be finished by the time of the failure or not.
      ran: linker === "isolated" && script === "preinstall" ? expect.arrayContaining(unfinished) : unfinished,
      exitCode: 0,
    });

    expect(await install("third.txt", 100, ...args)).toEqual({ errors: [], ran: [], exitCode: 0 });
  });

  test.skipIf(isWindows)("all at the same time: every script runs in the end", async () => {
    const { ctx, install } = await setup("postinstall");
    using _ = ctx;

    const first = await install("first.txt", 1);
    expect(first.exitCode).toBe(1);

    const second = await install("second.txt", 100);
    expect({ ...second, ran: second.ran.sort() }).toEqual({ errors: [], ran: names, exitCode: 0 });
  });

  // bun looks for the shell once. The first script removes it, whichever script that is and
  // however far the other packages are, so the second one has nothing to start with.
  test.skipIf(isWindows)("a script that cannot be started", async () => {
    const waiting = ["v", "w", "x", "y", "z"];
    using ctx = await setupScriptPackages(
      linker,
      Object.fromEntries(
        waiting.map(name => [
          name,
          { scripts: { postinstall: `echo ${name} >> "$RUNS" && { test -z "$SABOTAGE" || rm "$SABOTAGE"; }` } },
        ]),
      ),
    );
    await writeFile(
      ctx.packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: Object.fromEntries(waiting.map(name => [name, "1.0.0"])),
        trustedDependencies: waiting,
      }),
    );
    const ran = (run: string) => readFileSync(join(ctx.packageDir, run), "utf8").split("\n").filter(Boolean);
    // A link to the shell that bun would find, under its own name, in front of it in $PATH.
    const shell = ["bash", "sh", "zsh"].find(name => Bun.which(name, { PATH: ctx.env.PATH }))!;
    const link = join(ctx.packageDir, "shell", shell);
    await mkdir(join(ctx.packageDir, "shell"));
    await symlink(Bun.which(shell, { PATH: ctx.env.PATH })!, link);
    Object.assign(ctx.env, {
      PATH: `${join(ctx.packageDir, "shell")}:${ctx.env.PATH}`,
      RUNS: join(ctx.packageDir, "first.txt"),
      SABOTAGE: link,
    });

    const first = await ctx.bun("install", "--concurrent-scripts=1");
    expect(splitErrLines(first.err).filter(line => line.startsWith("error:"))).toEqual([
      "error: Failed to run script postinstall due to error ENOENT",
    ]);
    expect(ran("first.txt")).toHaveLength(1);
    expect(first.exitCode).toBe(1);
    // Packages whose scripts didn't run aren't installed either.
    const inPlace = waiting.filter(name => existsSync(ctx.installed(name, "package.json")));
    expect(inPlace.filter(name => !ran("first.txt").includes(name))).toEqual([]);

    Object.assign(ctx.env, { RUNS: join(ctx.packageDir, "second.txt"), SABOTAGE: "" });
    const second = await ctx.bun("install");
    expect(second.err).not.toContain("error:");
    expect(ran("second.txt").sort()).toEqual(waiting.filter(name => !inPlace.includes(name)));
    expect(second.exitCode).toBe(0);
  });

  // The root's `dep` is a different package. With the hoisted linker, each parent has its own copy, and the first one
  // fails before the walk reaches the last.
  test.skipIf(isWindows)("copies that the failed install hadn't reached", async () => {
    const parents = Array.from({ length: 40 }, (_, i) => `parent-${i}`);
    using ctx = await setupScriptPackages(linker, {
      scripted: { scripts: { postinstall: `echo ran >> "$RUNS" && test -z "$FAIL"` } },
      other: {},
      ...Object.fromEntries(parents.map(name => [name, { dependencies: { dep: "npm:scripted@1.0.0" } }])),
    });
    await writeFile(
      ctx.packageJson,
      JSON.stringify({
        name: "foo",
        dependencies: { dep: "npm:other@1.0.0", ...Object.fromEntries(parents.map(name => [name, "1.0.0"])) },
        trustedDependencies: ["scripted"],
      }),
    );
    // With everything in the cache an install only links.
    expect((await ctx.bun("install", "--ignore-scripts")).exitCode).toBe(0);
    await rm(join(ctx.packageDir, "node_modules"), { recursive: true });

    Object.assign(ctx.env, { RUNS: join(ctx.packageDir, "first.txt"), FAIL: "1" });
    const first = await ctx.bun("install");
    expect(splitErrLines(first.err).filter(line => line.startsWith("error:"))).toEqual([
      'error: postinstall script from "dep" exited with 1',
    ]);
    expect(first.exitCode).toBe(1);

    Object.assign(ctx.env, { RUNS: join(ctx.packageDir, "second.txt"), FAIL: "" });
    const second = await ctx.bun("install");
    expect(second.err).not.toContain("error:");
    expect(readFileSync(ctx.env.RUNS, "utf8").split("\n").filter(Boolean)).toHaveLength(
      linker === "hoisted" ? parents.length : 1,
    );
    expect(second.exitCode).toBe(0);
  });

  // The scripts of a registry package are read from the package.json that was linked.
  test("a package whose scripts cannot be read fails every install", async () => {
    using ctx = await setupScriptPackages(linker, {
      unreadable: { hasInstallScript: true, files: { "package.json": "{ not json" } },
    });
    await writeFile(
      ctx.packageJson,
      JSON.stringify({ name: "foo", dependencies: { unreadable: "1.0.0" }, trustedDependencies: ["unreadable"] }),
    );
    // The first install fails on the tarball; the later ones find it in the cache and link it.
    for (let install = 0; install < 3; install++) {
      const { err, exitCode } = await ctx.bun("install");
      expect(err).toContain("ParserError");
      expect(exitCode).toBe(1);
    }
  });
});

test.concurrent("prints a failed script's output without changing non-UTF-8 bytes", async () => {
  using dir = tempDir("lifecycle-output-bytes", {
    "package.json": JSON.stringify({
      name: "app",
      dependencies: { dep: "file:./dep" },
      trustedDependencies: ["dep"],
    }),
    "dep/package.json": JSON.stringify({
      name: "dep",
      version: "1.0.0",
      scripts: { postinstall: `${bunExe()} fail.js` },
    }),
    // "café" in Latin-1, followed by two bytes that are never valid in UTF-8.
    "dep/fail.js": `process.stdout.write(Buffer.from([0x63, 0x61, 0x66, 0xe9]));
      process.stderr.write(Buffer.from([0xfe, 0xff]));
      process.exitCode = 1;`,
  });
  await using proc = spawn({
    cmd: [bunExe(), "install"],
    cwd: String(dir),
    env: baseEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.bytes(), proc.exited]);
  const hex = Buffer.from(err).toString("hex");
  expect(hex).toContain("636166e90a");
  expect(hex).toContain("feff0a");
  expect(exitCode).toBe(1);
});

// `bun x node-gyp` avoids running Bun's own node-gyp shim again by removing the PATH entry that equals
// BUN_WHICH_IGNORE_CWD.
test.concurrent.skipIf(!isLinux)(
  "BUN_WHICH_IGNORE_CWD matches a PATH entry when TMPDIR isn't valid UTF-8",
  async () => {
    using dir = tempDir("lifecycle-tmpdir-bytes", {
      "package.json": JSON.stringify({
        name: "app",
        dependencies: { dep: "file:./dep" },
        trustedDependencies: ["dep"],
      }),
      "dep/package.json": JSON.stringify({
        name: "dep",
        version: "1.0.0",
        scripts: { postinstall: `${bunExe()} check.js` },
      }),
      // Read as latin1 to keep every byte. `process.env` and a shell `case` on musl both mangle invalid UTF-8.
      "dep/check.js": `const fs = require("fs");
      const env = fs.readFileSync("/proc/self/environ", "latin1").split("\\0");
      const get = name => env.find(entry => entry.startsWith(name + "=")).slice(name.length + 1);
      fs.writeFileSync(process.env.RESULT, get("PATH").split(":").includes(get("BUN_WHICH_IGNORE_CWD")) ? "found" : "missing");`,
    });
    // A JavaScript string can't hold a lone 0xE9 byte, so TMPDIR is set by a shell script written as raw bytes.
    await writeFile(
      join(dir, "install.sh"),
      Buffer.concat([
        Buffer.from(`TMPDIR='${dir}/caf`),
        Buffer.from([0xe9]),
        Buffer.from(`'; export TMPDIR; mkdir -p "$TMPDIR"; exec '${bunExe()}' install\n`),
      ]),
    );
    await using proc = spawn({
      cmd: ["sh", "./install.sh"],
      cwd: String(dir),
      // Bun only uses TMPDIR if it's on the same filesystem as the cache.
      env: {
        ...baseEnv,
        BUN_TMPDIR: undefined,
        BUN_INSTALL_CACHE_DIR: join(dir, "cache"),
        RESULT: join(dir, "result"),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(readFileSync(join(dir, "result"), "utf8")).toBe("found");
    expect(exitCode).toBe(0);
  },
);

// PR_SET_PDEATHSIG. The script holds the write end of `alive`, which ends when the script does, and
// waits for a line in `gate`, which the test writes once bun is gone.
test.concurrent.skipIf(!isLinux).each(["hoisted", "isolated"] as const)(
  "a script does not outlive a bun install that is killed (%s)",
  async linker => {
    using ctx = await setupScriptPackages(linker, {
      held: {
        scripts: { postinstall: 'exec 3> "$ALIVE" && echo started >&3 && read line < "$GATE" && echo survived >&3' },
      },
    });
    await writeFile(
      ctx.packageJson,
      JSON.stringify({ name: "foo", dependencies: { held: "1.0.0" }, trustedDependencies: ["held"] }),
    );
    const [ALIVE, GATE] = [join(ctx.packageDir, "alive"), join(ctx.packageDir, "gate")];
    expect(Bun.spawnSync({ cmd: ["mkfifo", ALIVE, GATE] }).exitCode).toBe(0);
    const gate = openSync(GATE, fsConstants.O_RDWR | fsConstants.O_NONBLOCK);

    await using proc = spawn({
      cmd: [bunExe(), "install"],
      cwd: ctx.packageDir,
      env: { ...ctx.env, ALIVE, GATE },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      const alive = createReadStream(ALIVE, "utf8")[Symbol.asyncIterator]();
      const first = await Promise.race([alive.next(), proc.exited]);
      expect(first).toEqual({ done: false, value: "started\n" });

      proc.kill("SIGKILL");
      await proc.exited;
      writeSync(gate, "\n");
      expect(await alive.next()).toEqual({ done: true, value: undefined });
    } finally {
      // Ends a reader that still waits for a script to open the other end.
      closeSync(openSync(ALIVE, fsConstants.O_RDWR | fsConstants.O_NONBLOCK));
      closeSync(gate);
    }
  },
);

// To run a package's scripts, bun reads its package.json and puts its `node_modules/.bin` in $PATH,
// both by their absolute paths. PATH_MAX is 4096 on Linux.
test.concurrent.skipIf(!isLinux).each([
  ["hoisted", "node_modules/scripted/package.json"],
  ["hoisted", "node_modules/scripted/node_modules/.bin"],
  ["isolated", "node_modules/.bun/scripted@1.0.0/node_modules/scripted/package.json"],
  ["isolated", "node_modules/.bun/scripted@1.0.0/node_modules/scripted/node_modules/.bin"],
] as const)("%s: a project so deep that %s exceeds PATH_MAX fails with ENAMETOOLONG", async (linker, subpath) => {
  using ctx = await setupScriptPackages(linker, { scripted: { scripts: { postinstall: "echo ran > ran.txt" } } });
  const projectBytes = 4096 + 1 - `/${subpath}`.length;
  let project = ctx.packageDir;
  // The last name has to stay under NAME_MAX (255).
  while (projectBytes - project.length > 256) project = join(project, Buffer.alloc(200, "d").toString());
  project = join(project, Buffer.alloc(projectBytes - project.length - 1, "d").toString());
  await mkdir(project, { recursive: true });
  await writeFile(
    join(project, "package.json"),
    JSON.stringify({ name: "foo", dependencies: { scripted: "1.0.0" }, trustedDependencies: ["scripted"] }),
  );

  await using proc = spawn({
    cmd: [bunExe(), "install", `--linker=${linker}`],
    cwd: project,
    env: { ...ctx.env, BUN_CONFIG_REGISTRY: ctx.registry },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  });
  const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(err).toContain("ENAMETOOLONG");
  expect(exitCode).toBe(1);
});

// `baz` is an optional dependency of the project, and its postinstall fails. Whether the install continues without it
// depends on who else needs it, not on the dependency that the linker placed it for.
describe.concurrent.each(["hoisted", "isolated"] as const)("failed script of an optional dependency (%s)", linker => {
  const packages: Record<string, ScriptPackage> = {
    baz: { scripts: { postinstall: "exit 1" } },
    "needs-baz": { dependencies: { baz: "1.0.0" } },
    "may-use-baz": { optionalDependencies: { baz: "1.0.0" } },
    "may-share-baz": { peerDependencies: { baz: "1.0.0" }, peerDependenciesMeta: { baz: { optional: true } } },
    "shares-baz": { peerDependencies: { baz: "1.0.0" } },
  };
  const optional = { optionalDependencies: { baz: "1.0.0" }, trustedDependencies: ["baz"] };
  const shapes = [
    { title: "nothing else needs it", manifest: optional, args: [], required: false },
    {
      title: "another optional dependency",
      manifest: { ...optional, dependencies: { "may-use-baz": "1.0.0" } },
      args: [],
      required: false,
    },
    {
      title: "an optional peer dependency",
      manifest: { ...optional, dependencies: { "may-share-baz": "1.0.0" } },
      args: [],
      required: false,
    },
    {
      title: "a devDependency that --production leaves out",
      manifest: { ...optional, devDependencies: { "needs-baz": "1.0.0" } },
      args: ["--production"],
      required: false,
    },
    {
      title: "a dependency needs it",
      manifest: { ...optional, dependencies: { "needs-baz": "1.0.0" } },
      args: [],
      required: true,
    },
    {
      title: "a dependency needs it, one script at a time",
      manifest: { ...optional, dependencies: { "needs-baz": "1.0.0" } },
      args: ["--concurrent-scripts=1"],
      required: true,
    },
    {
      title: "a peer dependency needs it",
      manifest: { ...optional, dependencies: { "shares-baz": "1.0.0" } },
      args: [],
      required: true,
    },
    {
      title: "an optional dependency needs it",
      manifest: { ...optional, optionalDependencies: { baz: "1.0.0", "needs-baz": "1.0.0" } },
      args: [],
      required: true,
    },
  ];

  async function expectOutcome(
    ctx: Awaited<ReturnType<typeof setupScriptPackages>>,
    args: string[],
    required: boolean,
  ) {
    const { err, exitCode } = await ctx.bun("install", ...args);
    expect({
      errors: splitErrLines(err).filter(line => line.startsWith("error:")),
      exitCode,
    }).toEqual(
      required
        ? { errors: ['error: postinstall script from "baz" exited with 1'], exitCode: 1 }
        : { errors: [], exitCode: 0 },
    );
    if (!required) expect(existsSync(ctx.installed("baz"))).toBeFalse();
  }

  test.each(shapes)("$title", async ({ manifest, args, required }) => {
    using ctx = await setupScriptPackages(linker, packages);
    await writeFile(ctx.packageJson, JSON.stringify({ name: "foo", ...manifest }));
    await expectOutcome(ctx, args, required);
  });

  test.each(shapes)("$title (--frozen-lockfile)", async ({ manifest, args, required }) => {
    using ctx = await setupScriptPackages(linker, packages);
    await writeFile(ctx.packageJson, JSON.stringify({ name: "foo", ...manifest }));
    expect((await ctx.bun("install", "--lockfile-only")).exitCode).toBe(0);
    await expectOutcome(ctx, [...args, "--frozen-lockfile"], required);
  });

  // The package is installed and blocked. The second install trusts it and runs its script. `--production` is excluded,
  // because it's a frozen install, which doesn't look for newly trusted names.
  const unfrozen = shapes.filter(({ args }) => !args.includes("--production"));
  test.each(unfrozen)("$title (trusted by a later install)", async ({ manifest, args, required }) => {
    using ctx = await setupScriptPackages(linker, packages);
    await writeFile(ctx.packageJson, JSON.stringify({ name: "foo", ...manifest, trustedDependencies: [] }));
    const blocked = await ctx.bun("install", ...args);
    expect(blocked.out).toContain("Blocked 1 postinstall");
    expect(blocked.exitCode).toBe(0);

    await writeFile(ctx.packageJson, JSON.stringify({ name: "foo", ...manifest }));
    await expectOutcome(ctx, args, required);
  });

  // `--filter` chooses what this install links, not who needs a package. The copy that would be removed may be the one
  // that an earlier install linked for the other workspace.
  test.each([
    { title: "needs it", other: { dependencies: { baz: "1.0.0" } }, required: true },
    { title: "may use it", other: { optionalDependencies: { baz: "1.0.0" } }, required: false },
  ])("a workspace that --filter leaves out $title", async ({ other, required }) => {
    using ctx = await setupScriptPackages(linker, packages);
    await Promise.all([
      writeFile(
        ctx.packageJson,
        JSON.stringify({ name: "foo", workspaces: ["packages/*"], trustedDependencies: ["baz"] }),
      ),
      write(
        join(ctx.packageDir, "packages", "selected", "package.json"),
        JSON.stringify({ name: "selected", optionalDependencies: { baz: "1.0.0" } }),
      ),
      write(join(ctx.packageDir, "packages", "other", "package.json"), JSON.stringify({ name: "other", ...other })),
    ]);
    const { err, exitCode } = await ctx.bun("install", "--filter", "selected");
    expect({
      errors: splitErrLines(err).filter(line => line.startsWith("error:")),
      exitCode,
    }).toEqual(
      required
        ? { errors: ['error: postinstall script from "baz" exited with 1'], exitCode: 1 }
        : { errors: [], exitCode: 0 },
    );
  });
});

// waiter thread is only a thing on Linux.
for (const forceWaiterThread of isLinux ? [false, true] : [false]) {
  describe.concurrent("lifecycle scripts" + (forceWaiterThread ? " (waiter thread)" : ""), async () => {
    test("root package with all lifecycle scripts", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      const scriptNames = ["preinstall", "install", "postinstall", "preprepare", "prepare", "postprepare"];
      // Every root script appends its own name to `<name>.txt`, so that file holds one line per run.
      const scripts = Object.fromEntries(scriptNames.map(name => [name, `echo ${name} >> ${name}.txt`]));
      const rootScriptFiles = (runs: number) =>
        Object.fromEntries(scriptNames.map(name => [name, `${name}\n`.repeat(runs)]));
      // Each script of `all-lifecycle-scripts` writes `<name>!` to `<name>.txt`, or `<name> exists!`
      // when the file is already there. `prepare.txt` ships in the tarball: dependencies only run
      // preinstall, install and postinstall.
      const depDir = join(packageDir, "node_modules", "all-lifecycle-scripts");
      const depScriptFiles = {
        preinstall: "preinstall!",
        install: "install!",
        postinstall: "postinstall!",
        preprepare: null,
        prepare: "prepare!",
        postprepare: null,
      };

      async function scriptFiles(dir: string): Promise<Record<string, string | null>> {
        return Object.fromEntries(
          await Promise.all(
            scriptNames.map(async name => {
              const path = join(dir, `${name}.txt`);
              return [name, (await exists(path)) ? await file(path).text() : null];
            }),
          ),
        );
      }

      async function install() {
        await using proc = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "ignore",
          stderr: "pipe",
          env: testEnv,
        });
        const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        // Root scripts run in the foreground, and bun prints each command before it runs it.
        expect(splitErrLines(err).filter(line => line.startsWith("$ "))).toEqual(
          scriptNames.map(name => `$ ${scripts[name]}`),
        );
        expect(exitCode).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
        return { out, err };
      }

      await writeFile(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", scripts }));

      let { out, err } = await install();
      expect(err).toContain("No packages! Deleted empty lockfile");
      expect(normalizeBunSnapshot(out)).toMatchInlineSnapshot(`
        "bun install <version> (<revision>)
         done"
      `);
      expect(await scriptFiles(packageDir)).toEqual(rootScriptFiles(1));

      // add a dependency with all lifecycle scripts
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          scripts,
          dependencies: {
            "all-lifecycle-scripts": "1.0.0",
          },
          trustedDependencies: ["all-lifecycle-scripts"],
        }),
      );

      ({ out, err } = await install());
      expect(err).toContain("Saved lockfile");
      expect(normalizeBunSnapshot(out)).toMatchInlineSnapshot(`
        "bun install <version> (<revision>)

        + all-lifecycle-scripts@1.0.0

        1 package installed"
      `);
      expect(await scriptFiles(packageDir)).toEqual(rootScriptFiles(2));
      expect(await scriptFiles(depDir)).toEqual(depScriptFiles);

      // all at once
      await Promise.all([
        ...scriptNames.map(name => rm(join(packageDir, `${name}.txt`))),
        rm(join(packageDir, "node_modules"), { recursive: true, force: true }),
        rm(join(packageDir, "bun.lock")),
      ]);

      ({ out, err } = await install());
      expect(err).toContain("Saved lockfile");
      expect(normalizeBunSnapshot(out)).toMatchInlineSnapshot(`
        "bun install <version> (<revision>)

        + all-lifecycle-scripts@1.0.0

        1 package installed"
      `);
      expect(await scriptFiles(packageDir)).toEqual(rootScriptFiles(1));
      expect(await scriptFiles(depDir)).toEqual(depScriptFiles);
    });

    test("workspace lifecycle scripts", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          workspaces: ["packages/*"],
          scripts: {
            preinstall: `touch preinstall.txt`,
            install: `touch install.txt`,
            postinstall: `touch postinstall.txt`,
            preprepare: `touch preprepare.txt`,
            prepare: `touch prepare.txt`,
            postprepare: `touch postprepare.txt`,
          },
        }),
      );

      await mkdir(join(packageDir, "packages", "pkg1"), { recursive: true });
      await writeFile(
        join(packageDir, "packages", "pkg1", "package.json"),
        JSON.stringify({
          name: "pkg1",
          version: "1.0.0",
          scripts: {
            preinstall: `touch preinstall.txt`,
            install: `touch install.txt`,
            postinstall: `touch postinstall.txt`,
            preprepare: `touch preprepare.txt`,
            prepare: `touch prepare.txt`,
            postprepare: `touch postprepare.txt`,
          },
        }),
      );

      await mkdir(join(packageDir, "packages", "pkg2"), { recursive: true });
      await writeFile(
        join(packageDir, "packages", "pkg2", "package.json"),
        JSON.stringify({
          name: "pkg2",
          version: "1.0.0",
          scripts: {
            preinstall: `touch preinstall.txt`,
            install: `touch install.txt`,
            postinstall: `touch postinstall.txt`,
            preprepare: `touch preprepare.txt`,
            prepare: `touch prepare.txt`,
            postprepare: `touch postprepare.txt`,
          },
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      var err = await stderr.text();
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(err).toContain("Saved lockfile");
      var out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "2 packages installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "preinstall.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "install.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "postinstall.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "preprepare.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "prepare.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "postprepare.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "packages", "pkg1", "preinstall.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "packages", "pkg1", "install.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "packages", "pkg1", "postinstall.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "packages", "pkg1", "preprepare.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "packages", "pkg1", "prepare.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "packages", "pkg1", "postprepare.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "packages", "pkg2", "preinstall.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "packages", "pkg2", "install.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "packages", "pkg2", "postinstall.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "packages", "pkg2", "preprepare.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "packages", "pkg2", "prepare.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "packages", "pkg2", "postprepare.txt"))).toBeFalse();
    });

    test("dependency lifecycle scripts run before root lifecycle scripts", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      const script = '[[ -f "./node_modules/uses-what-bin-slow/what-bin.txt" ]]';
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "uses-what-bin-slow": "1.0.0",
          },
          trustedDependencies: ["uses-what-bin-slow"],
          scripts: {
            install: script,
            postinstall: script,
            preinstall: script,
            prepare: script,
            postprepare: script,
            preprepare: script,
          },
        }),
      );

      // uses-what-bin-slow will wait one second then write a file to disk. The root package should wait for
      // for this to happen before running its lifecycle scripts.

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      var err = await stderr.text();
      var out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
    });

    test("install a dependency with lifecycle scripts, then add to trusted dependencies and install again", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "all-lifecycle-scripts": "1.0.0",
          },
          trustedDependencies: [],
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      var err = await stderr.text();
      var out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ all-lifecycle-scripts@1.0.0",
        "",
        "1 package installed",
        "",
        "Blocked 3 postinstalls. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      const depDir = join(packageDir, "node_modules", "all-lifecycle-scripts");
      expect(await exists(join(depDir, "preinstall.txt"))).toBeFalse();
      expect(await exists(join(depDir, "install.txt"))).toBeFalse();
      expect(await exists(join(depDir, "postinstall.txt"))).toBeFalse();
      expect(await exists(join(depDir, "preprepare.txt"))).toBeFalse();
      expect(await exists(join(depDir, "prepare.txt"))).toBeTrue();
      expect(await exists(join(depDir, "postprepare.txt"))).toBeFalse();
      expect(await file(join(depDir, "prepare.txt")).text()).toBe("prepare!");

      // add to trusted dependencies
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "all-lifecycle-scripts": "1.0.0",
          },
          trustedDependencies: ["all-lifecycle-scripts"],
        }),
      );

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        expect.stringContaining("Checked 1 install across 2 packages (no changes)"),
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await file(join(depDir, "preinstall.txt")).text()).toBe("preinstall!");
      expect(await file(join(depDir, "install.txt")).text()).toBe("install!");
      expect(await file(join(depDir, "postinstall.txt")).text()).toBe("postinstall!");
      expect(await file(join(depDir, "prepare.txt")).text()).toBe("prepare!");
      expect(await exists(join(depDir, "preprepare.txt"))).toBeFalse();
      expect(await exists(join(depDir, "postprepare.txt"))).toBeFalse();
    });

    test("adding a package without scripts to trustedDependencies", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "what-bin": "1.0.0",
          },
          trustedDependencies: ["what-bin"],
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      var err = await stderr.text();
      var out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        expect.stringContaining("+ what-bin@1.0.0"),
        "",
        "1 package installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([".bin", "what-bin"]);
      const what_bin_bins = !isWindows ? ["what-bin"] : ["what-bin.bunx", "what-bin.exe"];
      // prettier-ignore
      expect(await readdirSorted(join(packageDir, "node_modules", ".bin"))).toEqual(what_bin_bins);

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      out = await stdout.text();
      expect(err).not.toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "Checked 1 install across 2 packages (no changes)",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await rm(join(packageDir, "bun.lock"));

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: { "what-bin": "1.0.0" },
        }),
      );

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        expect.stringContaining("+ what-bin@1.0.0"),
        "",
        "1 package installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([".bin", "what-bin"]);
      expect(await readdirSorted(join(packageDir, "node_modules", ".bin"))).toEqual(what_bin_bins);

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      out = await stdout.text();
      expect(err).not.toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "Checked 1 install across 2 packages (no changes)",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([".bin", "what-bin"]);
      expect(await readdirSorted(join(packageDir, "node_modules", ".bin"))).toEqual(what_bin_bins);

      // add it to trusted dependencies
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "what-bin": "1.0.0",
          },
          trustedDependencies: ["what-bin"],
        }),
      );

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "Checked 1 install across 2 packages (no changes)",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([".bin", "what-bin"]);
      expect(await readdirSorted(join(packageDir, "node_modules", ".bin"))).toEqual(what_bin_bins);
    });

    test("lifecycle scripts run if node_modules is deleted", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "lifecycle-postinstall": "1.0.0",
          },
          trustedDependencies: ["lifecycle-postinstall"],
        }),
      );
      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });
      var err = await stderr.text();
      var out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ lifecycle-postinstall@1.0.0",
        "",
        // @ts-ignore
        "1 package installed",
      ]);
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(await exists(join(packageDir, "node_modules", "lifecycle-postinstall", "postinstall.txt"))).toBeTrue();
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      await rm(join(packageDir, "node_modules"), { force: true, recursive: true });
      await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });
      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));
      err = await stderr.text();
      out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ lifecycle-postinstall@1.0.0",
        "",
        "1 package installed",
      ]);
      expect(err).not.toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(await exists(join(packageDir, "node_modules", "lifecycle-postinstall", "postinstall.txt"))).toBeTrue();
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
    });

    // https://github.com/oven-sh/bun/issues/12752
    test.each(["hoisted", "isolated"])(
      "npm_config_local_prefix and npm_package_* are set for root and dependency scripts (%s)",
      async linker => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        // Each script dumps the variables under test into env.json in its own cwd.
        const captureEnv = `
      require("fs").writeFileSync(
        "env.json",
        JSON.stringify({
          localPrefix: process.env.npm_config_local_prefix,
          package: Object.fromEntries(
            Object.entries(process.env).filter(([name]) => name.startsWith("npm_package_")),
          ),
        }),
      );
      `;

        await mkdir(join(packageDir, "dep"));
        await Promise.all([
          writeFile(
            packageJson,
            JSON.stringify({
              name: "root-project",
              version: "1.0.0",
              config: {
                port: "8080",
                shared: "from-root",
                // Like `bun run`, only non-empty top-level string values are exported.
                retries: 3,
                nested: { key: "value" },
                blank: "",
              },
              scripts: { postinstall: `${bunExe()} capture-env.js` },
              dependencies: { "my-dep": "file:./dep" },
              trustedDependencies: ["my-dep"],
            }),
          ),
          writeFile(join(packageDir, "capture-env.js"), captureEnv),
          writeFile(
            join(packageDir, "dep", "package.json"),
            JSON.stringify({
              name: "my-dep",
              version: "2.0.0",
              config: { depkey: "dep-value", shared: "from-dep" },
              scripts: { postinstall: `${bunExe()} capture-env.js` },
            }),
          ),
          writeFile(join(packageDir, "dep", "capture-env.js"), captureEnv),
        ]);

        // `bun run`/`npm run` leave their own values in the environment of the commands they
        // run (including this test under `bun run`); the install must replace them with its own.
        const installEnv: Record<string, string> = {
          ...testEnv,
          npm_config_local_prefix: "/some/other/project",
          npm_package_json: "/some/other/project/package.json",
          npm_package_name: "other-project",
          npm_package_version: "9.9.9",
          npm_package_config_other: "from-other-project",
          npm_package_config_shared: "from-other-project",
        };

        const { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "install", `--linker=${linker}`],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "ignore",
          stderr: "pipe",
          env: installEnv,
        });

        const [out, err, exitCode] = await Promise.all([stdout.text(), stderr.text(), exited]);
        expect(err).not.toContain("error:");
        expect(out).toContain("+ my-dep@dep");
        expect(exitCode).toBe(0);

        expect(await file(join(packageDir, "env.json")).json()).toEqual({
          localPrefix: packageDir,
          package: {
            npm_package_json: join(packageDir, "package.json"),
            npm_package_name: "root-project",
            npm_package_version: "1.0.0",
            npm_package_config_port: "8080",
            npm_package_config_shared: "from-root",
          },
        });

        // A dependency sees its own package.json, not the root's.
        const dep = realpathSync(join(packageDir, "node_modules", "my-dep"));
        expect(await file(join(dep, "env.json")).json()).toEqual({
          localPrefix: packageDir,
          package: {
            npm_package_json: join(dep, "package.json"),
            npm_package_name: "my-dep",
            npm_package_version: "2.0.0",
            npm_package_config_depkey: "dep-value",
            npm_package_config_shared: "from-dep",
          },
        });
      },
    );

    test.each(["hoisted", "isolated"])(
      "npm_lifecycle_event and npm_lifecycle_script name the script that runs (%s)",
      async linker => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        // Appends one line per script to events.txt in its cwd.
        const capture = `require("fs").appendFileSync("events.txt", process.env.npm_lifecycle_event + ": " + process.env.npm_lifecycle_script + "\\n");`;
        const script = (name: string) => `${bunExe()} capture.js ${name}`;
        const scripts = (...names: string[]) => Object.fromEntries(names.map(name => [name, script(name)]));
        const events = (...names: string[]) => names.map(name => `${name}: ${script(name)}\n`).join("");

        await mkdir(join(packageDir, "dep"));
        await Promise.all([
          writeFile(
            packageJson,
            JSON.stringify({
              name: "root-project",
              version: "1.0.0",
              scripts: scripts("preinstall", "postinstall", "prepare"),
              dependencies: { "my-dep": "file:./dep" },
              trustedDependencies: ["my-dep"],
            }),
          ),
          writeFile(join(packageDir, "capture.js"), capture),
          writeFile(
            join(packageDir, "dep", "package.json"),
            JSON.stringify({
              name: "my-dep",
              version: "2.0.0",
              scripts: scripts("preinstall", "install", "postinstall"),
            }),
          ),
          writeFile(join(packageDir, "dep", "capture.js"), capture),
        ]);

        const { stderr, exited } = spawn({
          cmd: [bunExe(), "install", `--linker=${linker}`],
          cwd: packageDir,
          stdout: "ignore",
          stdin: "ignore",
          stderr: "pipe",
          // These are left behind by the `bun run setup` that started this install.
          env: { ...testEnv, npm_lifecycle_event: "setup", npm_lifecycle_script: "bun install" },
        });
        const [err, exitCode] = await Promise.all([stderr.text(), exited]);
        expect(err).not.toContain("error:");

        expect(await file(join(packageDir, "events.txt")).text()).toBe(events("preinstall", "postinstall", "prepare"));
        expect(await file(join(packageDir, "node_modules", "my-dep", "events.txt")).text()).toBe(
          events("preinstall", "install", "postinstall"),
        );
        expect(exitCode).toBe(0);
      },
    );

    test("INIT_CWD is set to the correct directory", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          scripts: {
            install: "bun install.js",
          },
          dependencies: {
            "lifecycle-init-cwd": "1.0.0",
            "another-init-cwd": "npm:lifecycle-init-cwd@1.0.0",
          },
          trustedDependencies: ["lifecycle-init-cwd", "another-init-cwd"],
        }),
      );

      await writeFile(
        join(packageDir, "install.js"),
        `
      const fs = require("fs");
      const path = require("path");

      fs.writeFileSync(
      path.join(__dirname, "test.txt"),
      process.env.INIT_CWD || "does not exist"
      );
      `,
      );

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      const out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ another-init-cwd@1.0.0",
        "+ lifecycle-init-cwd@1.0.0",
        "",
        "1 package installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await file(join(packageDir, "test.txt")).text()).toBe(packageDir);
      expect(await file(join(packageDir, "node_modules/lifecycle-init-cwd/test.txt")).text()).toBe(packageDir);
      expect(await file(join(packageDir, "node_modules/another-init-cwd/test.txt")).text()).toBe(packageDir);
    });

    test("failing lifecycle script should print output", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "lifecycle-failing-postinstall": "1.0.0",
          },
          trustedDependencies: ["lifecycle-failing-postinstall"],
        }),
      );

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      expect(err).toContain("hello");
      expect(await exited).toBe(1);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      const out = await stdout.text();
      expect(out).toEqual(expect.stringContaining("bun install v1."));
    });

    test("failing root lifecycle script should print output correctly", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "fooooooooo",
          version: "1.0.0",
          scripts: {
            preinstall: `${bunExe()} -e "throw new Error('Oops!')"`,
          },
        }),
      );

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env: testEnv,
      });

      expect(await exited).toBe(1);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await stdout.text()).toEqual(expect.stringContaining("bun install v1."));
      const err = await stderr.text();
      expect(err).toContain("error: Oops!");
      expect(err).toContain('error: preinstall script from "fooooooooo" exited with 1');
    });

    test("exit 0 in lifecycle scripts works", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          scripts: {
            postinstall: "exit 0",
            prepare: "exit 0",
            postprepare: "exit 0",
          },
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      expect(err).toContain("No packages! Deleted empty lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      const out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        expect.stringContaining("done"),
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
    });

    test("--ignore-scripts should skip lifecycle scripts", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "lifecycle-failing-postinstall": "1.0.0",
          },
          trustedDependencies: ["lifecycle-failing-postinstall"],
        }),
      );

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install", "--ignore-scripts"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        stdin: "ignore",
        env: testEnv,
      });

      const err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("error:");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("hello");
      const out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ lifecycle-failing-postinstall@1.0.0",
        "",
        "1 package installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
    });

    test("it should add `node-gyp rebuild` as the `install` script when `install` and `postinstall` don't exist and `binding.gyp` exists in the root of the package", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "binding-gyp-scripts": "1.5.0",
          },
          trustedDependencies: ["binding-gyp-scripts"],
        }),
      );

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      const out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ binding-gyp-scripts@1.5.0",
        "",
        "2 packages installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules/binding-gyp-scripts/build.node"))).toBeTrue();
    });

    test("automatic node-gyp scripts should not run for untrusted dependencies, and should run after adding to `trustedDependencies`", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      const packageJSON: any = {
        name: "foo",
        version: "1.0.0",
        dependencies: {
          "binding-gyp-scripts": "1.5.0",
        },
      };
      await writeFile(packageJson, JSON.stringify(packageJSON));

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      let err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      const out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ binding-gyp-scripts@1.5.0",
        "",
        "2 packages installed",
        "",
        "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules", "binding-gyp-scripts", "build.node"))).toBeFalse();

      packageJSON.trustedDependencies = ["binding-gyp-scripts"];
      await writeFile(packageJson, JSON.stringify(packageJSON));

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(err).not.toContain("warn:");

      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules", "binding-gyp-scripts", "build.node"))).toBeTrue();
    });

    test("automatic node-gyp scripts work in package root", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "node-gyp": "1.5.0",
          },
        }),
      );

      await writeFile(join(packageDir, "binding.gyp"), "");

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      let err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(splitErrLines(err).filter(line => line.startsWith("$ "))).toEqual(["$ node-gyp rebuild"]);
      let out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ node-gyp@1.5.0",
        "",
        "1 package installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "build.node"))).toBeTrue();

      await rm(join(packageDir, "build.node"));

      // The script is added again on every install, not only when the lockfile changes.
      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      expect(err).not.toContain("Saved lockfile");
      expect(err).not.toContain("error:");
      expect(splitErrLines(err).filter(line => line.startsWith("$ "))).toEqual(["$ node-gyp rebuild"]);
      out = await stdout.text();
      expect(normalizeBunSnapshot(out)).toMatchInlineSnapshot(`
        "bun install <version> (<revision>)

        Checked 1 install across 2 packages (no changes)"
      `);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "build.node"))).toBeTrue();
    });

    test("auto node-gyp scripts work when scripts exists other than `install` and `preinstall`", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "node-gyp": "1.5.0",
          },
          scripts: {
            postinstall: "exit 0",
            prepare: "exit 0",
            postprepare: "exit 0",
          },
        }),
      );

      await writeFile(join(packageDir, "binding.gyp"), "");

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      const out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ node-gyp@1.5.0",
        "",
        "1 package installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "build.node"))).toBeTrue();
    });

    test("auto node-gyp script does not drop the package's own postinstall", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      // Local mock node-gyp so the injected `node-gyp rebuild` succeeds without
      // touching the registry.
      await mkdir(join(packageDir, "node-gyp-pkg"), { recursive: true });
      await writeFile(
        join(packageDir, "node-gyp-pkg", "package.json"),
        JSON.stringify({
          name: "node-gyp",
          version: "1.0.0",
          bin: { "node-gyp": "./node-gyp.js" },
        }),
      );
      await writeFile(
        join(packageDir, "node-gyp-pkg", "node-gyp.js"),
        `#!/usr/bin/env node\nrequire("fs").writeFileSync("build.node", "built");\n`,
      );

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "node-gyp": "file:./node-gyp-pkg",
          },
          scripts: {
            postinstall: `${bunExe()} -e "require('fs').writeFileSync('postinstall.txt', 'ran')"`,
            prepare: `${bunExe()} -e "require('fs').writeFileSync('prepare.txt', 'ran')"`,
            postprepare: `${bunExe()} -e "require('fs').writeFileSync('postprepare.txt', 'ran')"`,
          },
        }),
      );
      await writeFile(join(packageDir, "binding.gyp"), "");

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      const out = await stdout.text();
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out).toContain("1 package installed");
      expect({
        // injected `node-gyp rebuild`
        "build.node": await exists(join(packageDir, "build.node")),
        // the package's own hooks must still run
        "postinstall": await exists(join(packageDir, "postinstall.txt")),
        "prepare": await exists(join(packageDir, "prepare.txt")),
        "postprepare": await exists(join(packageDir, "postprepare.txt")),
      }).toEqual({
        "build.node": true,
        "postinstall": true,
        "prepare": true,
        "postprepare": true,
      });
      expect(await exited).toBe(0);
    });

    for (const script of ["install", "preinstall"]) {
      test(`does not add auto node-gyp script when ${script} script exists`, async () => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        const packageJSON: any = {
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "node-gyp": "1.5.0",
          },
          scripts: {
            [script]: "exit 0",
          },
        };
        await writeFile(packageJson, JSON.stringify(packageJSON));
        await writeFile(join(packageDir, "binding.gyp"), "");

        const { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "ignore",
          stderr: "pipe",
          env: testEnv,
        });

        const err = await stderr.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        const out = await stdout.text();
        expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
          expect.stringContaining("bun install v1."),
          "",
          "+ node-gyp@1.5.0",
          "",
          "1 package installed",
        ]);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

        expect(await exists(join(packageDir, "build.node"))).toBeFalse();
      });
    }

    test("git dependencies also run `preprepare`, `prepare`, and `postprepare` scripts", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = {
        ...env,
        GITHUB_API_URL: github.url.origin,
        ...(forceWaiterThread ? { BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : {}),
      };

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "lifecycle-install-test": githubDependency,
          },
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      let err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      const out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        `+ lifecycle-install-test@github:${githubOwner}/${githubRepo}#${githubCommit.slice(0, 7)}`,
        "",
        "1 package installed",
        "",
        "Blocked 6 postinstalls. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "preprepare.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "prepare.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "postprepare.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "preinstall.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "install.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "postinstall.txt"))).toBeFalse();

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "lifecycle-install-test": githubDependency,
          },
          trustedDependencies: ["lifecycle-install-test"],
        }),
      );

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(err).not.toContain("warn:");

      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "preprepare.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "prepare.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "postprepare.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "preinstall.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "install.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "node_modules", "lifecycle-install-test", "postinstall.txt"))).toBeTrue();
    });

    test("root lifecycle scripts should wait for dependency lifecycle scripts", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "uses-what-bin-slow": "1.0.0",
          },
          trustedDependencies: ["uses-what-bin-slow"],
          scripts: {
            install: '[[ -f "./node_modules/uses-what-bin-slow/what-bin.txt" ]]',
          },
        }),
      );

      // Package `uses-what-bin-slow` has an install script that will sleep for 1 second
      // before writing `what-bin.txt` to disk. The root package has an install script that
      // checks if this file exists. If the root package install script does not wait for
      // the other to finish, it will fail.

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      const out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ uses-what-bin-slow@1.0.0",
        "",
        "2 packages installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
    });

    // Lifecycle scripts run inside the installed package, so a script that writes `fileName`
    // leaves it in `node_modules/<package>/`. Packages whose script did not write it map to null.
    async function scriptOutputs(
      packageDir: string,
      packages: string[],
      fileName: string,
    ): Promise<Record<string, string | null>> {
      return Object.fromEntries(
        await Promise.all(
          packages.map(async pkg => {
            const path = join(packageDir, "node_modules", pkg, fileName);
            return [pkg, (await exists(path)) ? await file(path).text() : null];
          }),
        ),
      );
    }

    async function createPackagesWithScripts(
      packageDir: string,
      packageJson: string,
      packagesCount: number,
      scripts: Record<string, string>,
    ): Promise<string[]> {
      const dependencies: Record<string, string> = {};
      const dependenciesList: string[] = [];

      async function iterate(i) {
        const packageName: string = "stress-test-package-" + i;
        const packageVersion = "1.0." + i;

        dependencies[packageName] = "file:./" + packageName;
        dependenciesList[i] = packageName;

        const packagePath = join(packageDir, packageName);

        await Bun.write(
          join(packagePath, "package.json"),
          JSON.stringify({
            name: packageName,
            version: packageVersion,
            scripts,
          }),
        );
      }

      await Promise.all(Array.from({ length: packagesCount }, (_, i) => iterate(i)));

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "stress-test",
          version: "1.0.0",
          dependencies,
          trustedDependencies: dependenciesList,
        }),
      );

      return dependenciesList;
    }

    test("reach max concurrent scripts", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      // Each script runs in its own package directory under node_modules. It keeps a marker file in
      // node_modules while it runs, and halfway through it records how many other scripts have a
      // marker there. Scripts that start together have all written their markers by then, so a
      // script that runs alongside more than one other script records it.
      const preinstall = [
        "const marker = '../running-' + process.pid",
        "await Bun.write(marker, '')",
        "Bun.sleepSync(250)",
        "const others = [...new Bun.Glob('running-*').scanSync('..')].length - 1",
        "Bun.sleepSync(250)",
        "await Bun.file(marker).delete()",
        "await Bun.write('preinstall.txt', String(others))",
      ].join("; ");
      const dependenciesList = await createPackagesWithScripts(packageDir, packageJson, 4, {
        preinstall: `${bunExe()} -e "${preinstall}"`,
      });

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install", "--concurrent-scripts=2"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);

      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out).not.toContain("Blocked");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        ...dependenciesList.map(dep => `+ ${dep}@${dep}`),
        "",
        "4 packages installed",
      ]);
      expect(exitCode).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      // Every script ran, and none of them ran alongside more than one other script.
      expect(await scriptOutputs(packageDir, dependenciesList, "preinstall.txt")).toEqual(
        Object.fromEntries(dependenciesList.map(dep => [dep, expect.stringMatching(/^[01]$/)])),
      );
    });

    test("stress test", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      // The script is quick: `echo` is a shell builtin, so none of the 500 scripts starts a process
      // of its own (500 `bun` processes made this the slowest test in the file under ASAN). Default
      // number for max concurrent scripts.
      const dependenciesList = await createPackagesWithScripts(packageDir, packageJson, 500, {
        "postinstall": "echo postinstall > postinstall.txt",
      });

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);

      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out).not.toContain("Blocked");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        ...dependenciesList.map(dep => `+ ${dep}@${dep}`).sort((a, b) => a.localeCompare(b)),
        "",
        "500 packages installed",
      ]);

      expect(exitCode).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await scriptOutputs(packageDir, dependenciesList, "postinstall.txt")).toEqual(
        Object.fromEntries(dependenciesList.map(dep => [dep, "postinstall\n"])),
      );
    });

    test("it should install and use correct binary version", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      // this should install `what-bin` in two places:
      //
      // - node_modules/.bin/what-bin@1.5.0
      // - node_modules/uses-what-bin/node_modules/.bin/what-bin@1.0.0

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "uses-what-bin": "1.0.0",
            "what-bin": "1.5.0",
          },
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      var err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      var out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        expect.stringContaining("+ uses-what-bin@1.0.0"),
        "+ what-bin@1.5.0",
        "",
        "3 packages installed",
        "",
        "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await file(join(packageDir, "node_modules", "what-bin", "what-bin.js")).text()).toContain(
        "what-bin@1.5.0",
      );
      expect(
        await file(join(packageDir, "node_modules", "uses-what-bin", "node_modules", "what-bin", "what-bin.js")).text(),
      ).toContain("what-bin@1.0.0");

      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await rm(join(packageDir, "bun.lock"));

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            "uses-what-bin": "1.5.0",
            "what-bin": "1.0.0",
          },
          scripts: {
            install: "what-bin",
          },
          trustedDependencies: ["uses-what-bin"],
        }),
      );

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(err).not.toContain("warn:");

      expect(await exited).toBe(0);
      const firstLockfile = await (
        await file(join(packageDir, "bun.lock")).text()
      ).replaceAll(/localhost:\d+/g, "localhost:1234");
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await file(join(packageDir, "node_modules", "what-bin", "what-bin.js")).text()).toContain(
        "what-bin@1.0.0",
      );
      expect(
        await file(join(packageDir, "node_modules", "uses-what-bin", "node_modules", "what-bin", "what-bin.js")).text(),
      ).toContain("what-bin@1.5.0");

      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      out = await stdout.text();
      err = await stderr.text();
      expect(err).not.toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        expect.stringContaining("+ uses-what-bin@1.5.0"),
        expect.stringContaining("+ what-bin@1.0.0"),
        "",
        "3 packages installed",
      ]);
      expect(await exited).toBe(0);
      const secondLockfile = await (
        await file(join(packageDir, "bun.lock")).text()
      ).replaceAll(/localhost:\d+/g, "localhost:1234");
      expect(firstLockfile).toEqual(secondLockfile);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
    });

    // The three tests that use this check what `bun install` itself puts on the PATH of lifecycle
    // scripts, so the scripts get exactly `path` to search on top of that. The env can also carry
    // PATH under another spelling (`Path` on Windows), and a spawned bun keeps whichever spelling it
    // reads last, so all of them go.
    function envWithPath(env: Record<string, string>, path: string): Record<string, string> {
      return {
        ...Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== "PATH")),
        PATH: path,
      };
    }

    // Without a node-gyp dependency, the `node-gyp` that a lifecycle script finds is the script that
    // `bun install` writes to its temp dir, which runs `bun x node-gyp` with the `bun` that
    // `bun install` put next to its `node`. bunx installs the package outside of the project, where
    // the project's bunfig.toml does not apply, so the registry has to come from the environment.
    // The registry's node-gyp@latest writes the directory it runs in to `build.node`.
    function envForBunx(env: Record<string, string>): Record<string, string> {
      return { ...env, BUN_CONFIG_REGISTRY: verdaccio.registryUrl() };
    }

    test("node-gyp should always be available for lifecycle scripts", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          scripts: {
            install: "node-gyp --version",
          },
        }),
      );
      // A PATH that is not empty, but has no node, bun or node-gyp on it: `bun install` has to add
      // its directories to it. ("ensureTempNodeGypScript works" starts from an empty PATH.)
      const emptyDir = join(packageDir, "empty");
      await mkdir(emptyDir);

      await using proc = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        // On Windows the shim is a .cmd file, and cmd.exe echoes its lines to stdout.
        stdout: "ignore",
        stdin: "ignore",
        stderr: "pipe",
        env: envForBunx(envWithPath(testEnv, emptyDir)),
      });

      const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(splitErrLines(err)).toEqual(["No packages! Deleted empty lockfile", "", "$ node-gyp --version", ""]);
      expect(exitCode).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await file(join(packageDir, "build.node")).text()).toBe(join(packageDir, "build.node"));
    });

    // if this test fails, `electron` might be removed from the default list
    test("default trusted dependencies should work", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          dependencies: {
            "electron": "1.0.0",
          },
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      const out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ electron@1.0.0",
        "",
        "1 package installed",
      ]);
      expect(out).not.toContain("Blocked");
      expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeTrue();
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
    });

    test("bun pm ls --trusted uses default trusted list when trustedDependencies is not set", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          dependencies: {
            "electron": "1.0.0",
            "no-deps": "1.0.0",
          },
        }),
      );

      {
        const { stderr, exited } = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "ignore",
          stderr: "pipe",
          env: testEnv,
        });
        const err = await stderr.text();
        expect(err).not.toContain("error:");
        expect(err).toContain("Saved lockfile");
        expect(await exited).toBe(0);
      }

      // Without `trustedDependencies` in package.json, `--trusted` falls back to
      // the default trusted list. `electron` is on it, `no-deps` is not.
      {
        const { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "pm", "ls", "--trusted"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "ignore",
          stderr: "pipe",
          env: testEnv,
        });
        const out = await stdout.text();
        expect(await stderr.text()).toBe("");
        expect(out).toBe(`${packageDir} node_modules (2 installed)
└── electron@1.0.0
`);
        expect(await exited).toBe(0);
      }

      // With `trustedDependencies` set, the default list is ignored.
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          dependencies: {
            "electron": "1.0.0",
            "no-deps": "1.0.0",
          },
          trustedDependencies: ["no-deps"],
        }),
      );

      {
        const { stderr, exited } = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "ignore",
          stderr: "pipe",
          env: testEnv,
        });
        const err = await stderr.text();
        expect(err).not.toContain("error:");
        expect(await exited).toBe(0);
      }

      {
        const { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "pm", "ls", "--trusted"],
          cwd: packageDir,
          stdout: "pipe",
          stdin: "ignore",
          stderr: "pipe",
          env: testEnv,
        });
        const out = await stdout.text();
        expect(await stderr.text()).toBe("");
        expect(out).toBe(`${packageDir} node_modules (2 installed)
└── no-deps@1.0.0
`);
        expect(await exited).toBe(0);
      }
    });

    test("default trusted dependencies should not be used of trustedDependencies is populated", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          dependencies: {
            "uses-what-bin": "1.0.0",
            // fake electron package because it's in the default trustedDependencies list
            "electron": "1.0.0",
          },
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      // electron lifecycle scripts should run, uses-what-bin scripts should not run
      var err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      var out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ electron@1.0.0",
        expect.stringContaining("+ uses-what-bin@1.0.0"),
        "",
        "3 packages installed",
        "",
        "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeTrue();

      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await rm(join(packageDir, ".bun-cache"), { recursive: true, force: true });
      await rm(join(packageDir, "bun.lock"));

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          dependencies: {
            "uses-what-bin": "1.0.0",
            "electron": "1.0.0",
          },
          trustedDependencies: ["uses-what-bin"],
        }),
      );

      // now uses-what-bin scripts should run and electron scripts should not run.

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ electron@1.0.0",
        expect.stringContaining("+ uses-what-bin@1.0.0"),
        "",
        "3 packages installed",
        "",
        "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeTrue();
      expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeFalse();
    });

    test("does not run any scripts if trustedDependencies is an empty list", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          dependencies: {
            "uses-what-bin": "1.0.0",
            "electron": "1.0.0",
          },
          trustedDependencies: [],
        }),
      );

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      const out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ electron@1.0.0",
        expect.stringContaining("+ uses-what-bin@1.0.0"),
        "",
        "3 packages installed",
        "",
        "Blocked 2 postinstalls. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeFalse();
      expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeFalse();
    });

    test("default trusted dependencies should only apply to npm packages, not file: dependencies", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      // Create a file: dependency named "esbuild" (which is in the default trusted dependencies list)
      // with a postinstall script that would fail if it ran
      const esbuildPath = join(packageDir, "local-esbuild");
      await mkdir(esbuildPath, { recursive: true });
      await writeFile(
        join(esbuildPath, "package.json"),
        JSON.stringify({
          name: "esbuild",
          version: "1.0.0",
          scripts: {
            postinstall: "exit 1",
          },
        }),
      );

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            // file: dependency named "esbuild" - should NOT use default trusted list
            esbuild: "file:./local-esbuild",
          },
        }),
      );

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      const out = await stdout.text();

      // The install should succeed because the postinstall script should NOT run
      // (file: dependencies don't use default trusted list, even if name matches)
      // The postinstall is blocked (not trusted), so we expect the "Blocked" message
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ esbuild@local-esbuild",
        "",
        "1 package installed",
        "",
        "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);
    });

    test("file: dependency with default trusted name should run scripts when explicitly added to trustedDependencies", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      // Create a file: dependency named "esbuild" with a postinstall script that creates a marker file
      const esbuildPath = join(packageDir, "local-esbuild");
      await mkdir(esbuildPath, { recursive: true });
      await writeFile(
        join(esbuildPath, "package.json"),
        JSON.stringify({
          name: "esbuild",
          version: "1.0.0",
          scripts: {
            postinstall: `${bunExe()} -e "require('fs').writeFileSync('postinstall-ran.txt', 'ran')"`,
          },
        }),
      );

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            esbuild: "file:./local-esbuild",
          },
          // Explicitly trust the file: dependency
          trustedDependencies: ["esbuild"],
        }),
      );

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      const out = await stdout.text();

      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ esbuild@local-esbuild",
        "",
        "1 package installed",
        "",
      ]);
      expect(out).not.toContain("Blocked");
      expect(await exited).toBe(0);

      // The postinstall script should have run because we explicitly trusted it
      expect(await exists(join(packageDir, "node_modules", "esbuild", "postinstall-ran.txt"))).toBeTrue();
    });

    test("trustedDependencies entry must match by name, not truncated hash", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      // Trusted-dependency lookups are keyed by `Wyhash11::hash(0, name) as u32`
      // (the legacy 32-byte-round wyhash used by `String.Builder.string_hash`,
      // NOT `Bun.hash.wyhash`). These two distinct names share the truncated
      // 32-bit hash 0x6c4a82d1; they were found by an offline birthday search
      // over `pkg-<base36>` candidates against that exact hash function.
      const trustedName = "pkg-xjd";
      const colliderName = "pkg-ztd";

      const colliderPath = join(packageDir, "collider");
      await mkdir(colliderPath, { recursive: true });
      await writeFile(
        join(colliderPath, "package.json"),
        JSON.stringify({
          name: colliderName,
          version: "1.0.0",
          scripts: {
            postinstall: `${bunExe()} -e "require('fs').writeFileSync('postinstall-ran.txt', 'ran')"`,
          },
        }),
      );

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            [colliderName]: "file:./collider",
          },
          // Trusts a *different* name whose truncated hash collides with the
          // collider's. The collider's postinstall must NOT run.
          trustedDependencies: [trustedName],
        }),
      );

      let { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      let err = await stderr.text();
      let out = await stdout.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("error:");
      expect(out).toContain("Blocked 1 postinstall");
      expect(await exited).toBe(0);

      expect(await exists(join(packageDir, "node_modules", colliderName))).toBeTrue();
      expect(await exists(join(packageDir, "node_modules", colliderName, "postinstall-ran.txt"))).toBeFalse();

      // Trusting the collider by its exact name still grants trust to the same
      // package. Start from a clean slate so this is a plain install with a
      // matching trustedDependencies entry.
      await rm(join(packageDir, "node_modules"), { recursive: true, force: true });
      await rm(join(packageDir, "bun.lock"), { force: true });
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          dependencies: {
            [colliderName]: "file:./collider",
          },
          trustedDependencies: [colliderName],
        }),
      );

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      out = await stdout.text();
      expect(err).not.toContain("error:");
      expect(out).not.toContain("Blocked");
      expect(await exited).toBe(0);

      expect(await exists(join(packageDir, "node_modules", colliderName, "postinstall-ran.txt"))).toBeTrue();
    });

    test("will run default trustedDependencies after install that didn't include them", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;
      await verdaccio.writeBunfig(packageDir, { saveTextLockfile: false, linker: "hoisted" });

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          dependencies: {
            electron: "1.0.0",
          },
          trustedDependencies: ["blah"],
        }),
      );

      // first install does not run electron scripts

      var { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      });

      var err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      var out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "+ electron@1.0.0",
        "",
        "1 package installed",
        "",
        "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeFalse();

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          dependencies: {
            electron: "1.0.0",
          },
        }),
      );

      // The electron scripts should run now because it's in default trusted dependencies.

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("not found");
      expect(err).not.toContain("error:");
      out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        "Checked 1 install across 2 packages (no changes)",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeTrue();
    });

    describe("--trust", async () => {
      test("unhoisted untrusted scripts, none at root node_modules", async () => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        await Promise.all([
          write(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: {
                // prevents real `uses-what-bin` from hoisting to root
                "uses-what-bin": "npm:a-dep@1.0.3",
              },
              workspaces: ["pkg1"],
            }),
          ),
          write(
            join(packageDir, "pkg1", "package.json"),
            JSON.stringify({
              name: "pkg1",
              dependencies: {
                "uses-what-bin": "1.0.0",
              },
            }),
          ),
        ]);

        await runBunInstall(testEnv, packageDir);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

        const results = await Promise.all([
          exists(join(packageDir, "node_modules", "pkg1", "node_modules", "uses-what-bin")),
          exists(join(packageDir, "node_modules", "pkg1", "node_modules", "uses-what-bin", "what-bin.txt")),
        ]);

        expect(results).toEqual([true, false]);

        const { stderr, exited } = spawn({
          cmd: [bunExe(), "pm", "trust", "--all"],
          cwd: packageDir,
          stdout: "ignore",
          stderr: "pipe",
          env: testEnv,
        });

        const err = await stderr.text();
        expect(err).not.toContain("error:");

        expect(await exited).toBe(0);

        expect(
          await exists(join(packageDir, "node_modules", "pkg1", "node_modules", "uses-what-bin", "what-bin.txt")),
        ).toBeTrue();
      });

      test("must not trust a truncated-hash collision in the trusted subtree", async () => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        // `--trust` collects the trusted subtree into a set keyed by
        // `Wyhash11::hash(0, name) as u32` (the legacy 32-byte-round wyhash
        // used by `String.Builder.string_hash`). "pkg-jodsufb" was found by an
        // offline targeted search over `pkg-<base36>` candidates so that its
        // truncated hash equals hash32("uses-what-bin") == 0x9f4d06e5.
        const colliderName = "pkg-jodsufb";

        const colliderPath = join(packageDir, "collider2");
        await mkdir(colliderPath, { recursive: true });
        await writeFile(
          join(colliderPath, "package.json"),
          JSON.stringify({
            name: colliderName,
            version: "1.0.0",
            scripts: {
              postinstall: `${bunExe()} -e "require('fs').writeFileSync('postinstall-ran.txt', 'ran')"`,
            },
          }),
        );

        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies: {
              [colliderName]: "file:./collider2",
            },
          }),
        );

        const { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "i", "--trust", "uses-what-bin@1.0.0"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: testEnv,
        });

        const err = await stderr.text();
        const out = await stdout.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("error:");
        expect(await exited).toBe(0);

        // The package that was actually trusted ran its scripts...
        expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeTrue();
        // ...the hash-colliding package did not.
        expect(await exists(join(packageDir, "node_modules", colliderName, "postinstall-ran.txt"))).toBeFalse();

        // Only the name passed to --trust is written back to package.json.
        const pkgJson = await file(packageJson).json();
        expect(pkgJson.trustedDependencies).toEqual(["uses-what-bin"]);

        // The colliding alias is not persisted into the lockfile's
        // trustedDependencies either.
        const lockfile = await file(join(packageDir, "bun.lock")).text();
        const trusted = lockfile.match(/"trustedDependencies":\s*\[([^\]]*)\]/);
        expect(trusted).not.toBeNull();
        expect(trusted![1]).toContain('"uses-what-bin"');
        expect(trusted![1]).not.toContain(colliderName);
      });

      for (const linker of ["hoisted", "isolated"]) {
        test(`only trusts packages resolved inside the trusted subtree, not same-named dependencies elsewhere (${linker})`, async () => {
          using ctx = await setupTest();
          const { packageDir, packageJson, env } = ctx;
          const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

          const localPath = join(packageDir, "local-what-bin");
          await mkdir(localPath, { recursive: true });
          await Promise.all([
            writeFile(
              join(localPath, "package.json"),
              JSON.stringify({
                name: "what-bin",
                version: "9.9.9",
                scripts: {
                  postinstall: `${bunExe()} -e "require('fs').writeFileSync('postinstall-ran.txt', 'ran')"`,
                },
              }),
            ),
            writeFile(
              packageJson,
              JSON.stringify({
                name: "foo",
                dependencies: {
                  "what-bin": "file:./local-what-bin",
                },
              }),
            ),
          ]);

          const { stderr, exited } = spawn({
            cmd: [bunExe(), "i", `--linker=${linker}`, "--trust", "uses-what-bin@1.0.0"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            stdin: "ignore",
            env: testEnv,
          });

          const err = await stderr.text();
          expect(err).toContain("Saved lockfile");
          expect(err).not.toContain("error:");
          expect(await exited).toBe(0);

          expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeTrue();
          expect(await exists(join(packageDir, "node_modules", "what-bin", "postinstall-ran.txt"))).toBeFalse();
          expect(await file(join(packageDir, "node_modules", "what-bin", "package.json")).json()).toMatchObject({
            name: "what-bin",
            version: "9.9.9",
          });

          const pkgJson = await file(packageJson).json();
          expect(pkgJson.trustedDependencies).toEqual(["uses-what-bin"]);

          const lockfile = await file(join(packageDir, "bun.lock")).text();
          const trusted = lockfile.match(/"trustedDependencies":\s*\[([^\]]*)\]/);
          expect(trusted).not.toBeNull();
          expect(trusted![1]).toContain('"uses-what-bin"');
          expect(trusted![1]).not.toContain('"what-bin"');
        });
      }

      const trustTests = [
        {
          label: "only name",
          packageJson: {
            name: "foo",
          },
        },
        {
          label: "empty dependencies",
          packageJson: {
            name: "foo",
            dependencies: {},
          },
        },
        {
          label: "populated dependencies",
          packageJson: {
            name: "foo",
            dependencies: {
              "uses-what-bin": "1.0.0",
            },
          },
        },

        {
          label: "empty trustedDependencies",
          packageJson: {
            name: "foo",
            trustedDependencies: [],
          },
        },

        {
          label: "populated dependencies, empty trustedDependencies",
          packageJson: {
            name: "foo",
            dependencies: {
              "uses-what-bin": "1.0.0",
            },
            trustedDependencies: [],
          },
        },

        {
          label: "populated dependencies and trustedDependencies",
          packageJson: {
            name: "foo",
            dependencies: {
              "uses-what-bin": "1.0.0",
            },
            trustedDependencies: ["uses-what-bin"],
          },
        },

        {
          label: "empty dependencies and trustedDependencies",
          packageJson: {
            name: "foo",
            dependencies: {},
            trustedDependencies: [],
          },
        },
      ];
      for (const { label, packageJson: pkgJsonFixture } of trustTests) {
        test(label, async () => {
          using ctx = await setupTest();
          const { packageDir, env } = ctx;
          const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

          await writeFile(join(packageDir, "package.json"), JSON.stringify(pkgJsonFixture));

          let { stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "i", "--trust", "uses-what-bin@1.0.0"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            stdin: "ignore",
            env: testEnv,
          });

          let err = await stderr.text();
          expect(err).toContain("Saved lockfile");
          expect(err).not.toContain("not found");
          expect(err).not.toContain("error:");
          expect(err).not.toContain("warn:");
          let out = await stdout.text();
          expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
            expect.stringContaining("bun add v1."),
            "",
            "installed uses-what-bin@1.0.0",
            "",
            "2 packages installed",
          ]);
          expect(await exited).toBe(0);
          expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeTrue();
          expect(await file(join(packageDir, "package.json")).json()).toEqual({
            name: "foo",
            dependencies: {
              "uses-what-bin": "1.0.0",
            },
            trustedDependencies: ["uses-what-bin"],
          });

          // another install should not error with json SyntaxError
          ({ stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "i"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            stdin: "ignore",
            env: testEnv,
          }));

          err = await stderr.text();
          expect(err).not.toContain("Saved lockfile");
          expect(err).not.toContain("not found");
          expect(err).not.toContain("error:");
          expect(err).not.toContain("warn:");
          out = await stdout.text();
          expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
            expect.stringContaining("bun install v1."),
            "",
            "Checked 2 installs across 3 packages (no changes)",
          ]);
          expect(await exited).toBe(0);
        });
      }
      describe("packages without lifecycle scripts", async () => {
        test("initial install", async () => {
          using ctx = await setupTest();
          const { packageDir, packageJson, env } = ctx;
          const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

          await writeFile(
            packageJson,
            JSON.stringify({
              name: "foo",
            }),
          );

          const { stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "i", "--trust", "no-deps@1.0.0"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            stdin: "ignore",
            env: testEnv,
          });

          const err = await stderr.text();
          expect(err).toContain("Saved lockfile");
          expect(err).not.toContain("not found");
          expect(err).not.toContain("error:");
          expect(err).not.toContain("warn:");
          const out = await stdout.text();
          expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
            expect.stringContaining("bun add v1."),
            "",
            "installed no-deps@1.0.0",
            "",
            "1 package installed",
          ]);
          expect(await exited).toBe(0);
          expect(await exists(join(packageDir, "node_modules", "no-deps"))).toBeTrue();
          expect(await file(packageJson).json()).toEqual({
            name: "foo",
            dependencies: {
              "no-deps": "1.0.0",
            },
          });
        });
        test("already installed", async () => {
          using ctx = await setupTest();
          const { packageDir, packageJson, env } = ctx;
          const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

          await writeFile(
            packageJson,
            JSON.stringify({
              name: "foo",
            }),
          );
          let { stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "i", "no-deps"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            stdin: "ignore",
            env: testEnv,
          });

          let err = await stderr.text();
          expect(err).toContain("Saved lockfile");
          expect(err).not.toContain("not found");
          expect(err).not.toContain("error:");
          expect(err).not.toContain("warn:");
          let out = await stdout.text();
          expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
            expect.stringContaining("bun add v1."),
            "",
            "installed no-deps@2.0.0",
            "",
            "1 package installed",
          ]);
          expect(await exited).toBe(0);
          expect(await exists(join(packageDir, "node_modules", "no-deps"))).toBeTrue();
          expect(await file(packageJson).json()).toEqual({
            name: "foo",
            dependencies: {
              "no-deps": "^2.0.0",
            },
          });

          // oops, I wanted to run the lifecycle scripts for no-deps, I'll install
          // again with --trust.

          ({ stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "i", "--trust", "no-deps"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            stdin: "ignore",
            env: testEnv,
          }));

          // oh, I didn't realize no-deps doesn't have
          // any lifecycle scripts. It shouldn't automatically add to
          // trustedDependencies.

          err = await stderr.text();
          expect(err).not.toContain("Saved lockfile");
          expect(err).not.toContain("not found");
          expect(err).not.toContain("error:");
          out = await stdout.text();
          expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
            expect.stringContaining("bun add v1."),
            "",
            "installed no-deps@2.0.0",
            "",
            expect.stringContaining("done"),
            "",
          ]);
          expect(await exited).toBe(0);
          expect(await exists(join(packageDir, "node_modules", "no-deps"))).toBeTrue();
          expect(await file(packageJson).json()).toEqual({
            name: "foo",
            dependencies: {
              "no-deps": "^2.0.0",
            },
          });
        });
      });
    });

    describe("updating trustedDependencies", async () => {
      test("existing trustedDependencies, unchanged trustedDependencies", async () => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            trustedDependencies: ["uses-what-bin"],
            dependencies: {
              "uses-what-bin": "1.0.0",
            },
          }),
        );

        let { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "i"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: testEnv,
        });

        let err = await stderr.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        expect(err).not.toContain("warn:");
        let out = await stdout.text();
        expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
          expect.stringContaining("bun install v1."),
          "",
          expect.stringContaining("+ uses-what-bin@1.0.0"),
          "",
          "2 packages installed",
        ]);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

        expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeTrue();
        expect(await file(packageJson).json()).toEqual({
          name: "foo",
          dependencies: {
            "uses-what-bin": "1.0.0",
          },
          trustedDependencies: ["uses-what-bin"],
        });

        // no changes, lockfile shouldn't be saved
        ({ stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "i"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: testEnv,
        }));

        err = await stderr.text();
        expect(err).not.toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        expect(err).not.toContain("warn:");
        out = await stdout.text();
        expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
          expect.stringContaining("bun install v1."),
          "",
          "Checked 2 installs across 3 packages (no changes)",
        ]);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
      });

      test("existing trustedDependencies, removing trustedDependencies", async () => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            trustedDependencies: ["uses-what-bin"],
            dependencies: {
              "uses-what-bin": "1.0.0",
            },
          }),
        );

        let { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "i"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: testEnv,
        });

        let err = await stderr.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        expect(err).not.toContain("warn:");
        let out = await stdout.text();
        expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
          expect.stringContaining("bun install v1."),
          "",
          expect.stringContaining("+ uses-what-bin@1.0.0"),
          "",
          "2 packages installed",
        ]);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

        expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeTrue();
        expect(await file(packageJson).json()).toEqual({
          name: "foo",
          dependencies: {
            "uses-what-bin": "1.0.0",
          },
          trustedDependencies: ["uses-what-bin"],
        });

        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies: {
              "uses-what-bin": "1.0.0",
            },
          }),
        );

        // this script should not run because uses-what-bin is no longer in trustedDependencies
        await rm(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"), { force: true });

        ({ stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "i"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: testEnv,
        }));

        err = await stderr.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        expect(err).not.toContain("warn:");
        out = await stdout.text();
        expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
          expect.stringContaining("bun install v1."),
          "",
          "Checked 2 installs across 3 packages (no changes)",
        ]);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

        expect(await file(packageJson).json()).toEqual({
          name: "foo",
          dependencies: {
            "uses-what-bin": "1.0.0",
          },
        });
        expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeFalse();
      });

      test("non-existent trustedDependencies, then adding it", async () => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            dependencies: {
              "electron": "1.0.0",
            },
          }),
        );

        let { stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "i"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: testEnv,
        });

        let err = await stderr.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        expect(err).not.toContain("warn:");
        let out = await stdout.text();
        expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
          expect.stringContaining("bun install v1."),
          "",
          "+ electron@1.0.0",
          "",
          "1 package installed",
        ]);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

        expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeTrue();
        expect(await file(packageJson).json()).toEqual({
          name: "foo",
          dependencies: {
            "electron": "1.0.0",
          },
        });

        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            trustedDependencies: ["electron"],
            dependencies: {
              "electron": "1.0.0",
            },
          }),
        );

        await rm(join(packageDir, "node_modules", "electron", "preinstall.txt"), { force: true });

        // lockfile should save evenn though there are no changes to trustedDependencies due to
        // the default list

        ({ stdout, stderr, exited } = spawn({
          cmd: [bunExe(), "i"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
          env: testEnv,
        }));

        err = await stderr.text();
        expect(err).toContain("Saved lockfile");
        expect(err).not.toContain("not found");
        expect(err).not.toContain("error:");
        expect(err).not.toContain("warn:");
        out = await stdout.text();
        expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
          expect.stringContaining("bun install v1."),
          "",
          "Checked 1 install across 2 packages (no changes)",
        ]);
        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

        expect(await exists(join(packageDir, "node_modules", "electron", "preinstall.txt"))).toBeTrue();
      });
    });

    test("node -p should work in postinstall scripts", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      // With an empty PATH, the only `node` the script can find is the one `bun install` provides,
      // which is `bun install`'s own binary. A real node has no `process.versions.bun`.
      const postinstall = `node -p "require('fs').writeFileSync('postinstall.txt', process.versions.bun)"`;
      await writeFile(packageJson, JSON.stringify({ name: "foo", version: "1.0.0", scripts: { postinstall } }));

      await using proc = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stdin: "ignore",
        stderr: "pipe",
        env: envWithPath(testEnv, ""),
      });

      const [out, err, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(splitErrLines(err)).toEqual(["No packages! Deleted empty lockfile", "", `$ ${postinstall}`, ""]);
      // `node -p` prints what `writeFileSync` returned.
      expect(normalizeBunSnapshot(out)).toMatchInlineSnapshot(`
        "bun install <version> (<revision>)
        undefined
         done"
      `);
      expect(exitCode).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await file(join(packageDir, "postinstall.txt")).text()).toBe(process.versions.bun);
    });

    test("ensureTempNodeGypScript works", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.0.0",
          scripts: {
            preinstall: "node-gyp --version",
          },
        }),
      );

      await using proc = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        // On Windows the shim is a .cmd file, and cmd.exe echoes its lines to stdout.
        stdout: "ignore",
        stderr: "pipe",
        stdin: "ignore",
        env: envForBunx(envWithPath(testEnv, "")),
      });

      const [err, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(splitErrLines(err)).toEqual(["No packages! Deleted empty lockfile", "", "$ node-gyp --version", ""]);
      expect(exitCode).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      expect(await file(join(packageDir, "build.node")).text()).toBe(join(packageDir, "build.node"));
    });

    test("bun pm trust and untrusted on missing package", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          dependencies: {
            "uses-what-bin": "1.5.0",
          },
        }),
      );

      let { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "i"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env: testEnv,
      });

      let err = await stderr.text();
      expect(err).toContain("Saved lockfile");
      expect(err).not.toContain("error:");
      expect(err).not.toContain("warn:");
      let out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "",
        expect.stringContaining("+ uses-what-bin@1.5.0"),
        "",
        "2 packages installed",
        "",
        "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
        "",
      ]);
      expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeFalse();
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

      // remove uses-what-bin from node_modules, bun pm trust and untrusted should handle missing package
      await rm(join(packageDir, "node_modules", "uses-what-bin"), { recursive: true, force: true });

      ({ stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "pm", "untrusted"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env: testEnv,
      }));

      err = await stderr.text();
      expect(err).toContain("bun pm untrusted");
      expect(err).not.toContain("error:");
      expect(err).not.toContain("warn:");
      out = await stdout.text();
      expect(out).toContain("Found 0 untrusted dependencies with scripts");
      expect(await exited).toBe(0);

      ({ stderr, exited } = spawn({
        cmd: [bunExe(), "pm", "trust", "uses-what-bin"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env: testEnv,
      }));

      expect(await exited).toBe(1);

      err = await stderr.text();
      expect(err).toContain("bun pm trust");
      expect(err).toContain("0 scripts ran");
      expect(err).toContain("uses-wha");
    });

    describe("add trusted, delete, then add again", async () => {
      // Either way the package leaves node_modules, with the what-bin only it needed.
      for (const withRm of [true, false]) {
        test(withRm ? "withRm" : "withoutRm", async () => {
          using ctx = await setupTest();
          const { packageDir, packageJson, env } = ctx;
          const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

          await verdaccio.writeBunfig(packageDir, { saveTextLockfile: false, linker: "hoisted" });
          await writeFile(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: {
                "no-deps": "1.0.0",
                "uses-what-bin": "1.0.0",
              },
            }),
          );

          let { stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "install"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            env: testEnv,
          });

          let err = await stderr.text();
          expect(err).toContain("Saved lockfile");
          expect(err).not.toContain("not found");
          expect(err).not.toContain("error:");
          expect(err).not.toContain("warn:");
          let out = await stdout.text();
          expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
            expect.stringContaining("bun install v1."),
            "",
            expect.stringContaining("+ no-deps@1.0.0"),
            expect.stringContaining("+ uses-what-bin@1.0.0"),
            "",
            "3 packages installed",
            "",
            "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
            "",
          ]);
          expect(await exited).toBe(0);
          assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

          expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeFalse();

          ({ stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "pm", "trust", "uses-what-bin"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            env: testEnv,
          }));

          err = await stderr.text();
          expect(err).not.toContain("error:");
          expect(err).not.toContain("warn:");
          out = await stdout.text();
          expect(out).toContain("1 script ran across 1 package");
          expect(await exited).toBe(0);

          expect(await exists(join(packageDir, "node_modules", "uses-what-bin", "what-bin.txt"))).toBeTrue();
          expect(await file(packageJson).json()).toEqual({
            name: "foo",
            dependencies: {
              "no-deps": "1.0.0",
              "uses-what-bin": "1.0.0",
            },
            trustedDependencies: ["uses-what-bin"],
          });

          // now remove and install again
          if (withRm) {
            ({ stdout, stderr, exited } = spawn({
              cmd: [bunExe(), "rm", "uses-what-bin"],
              cwd: packageDir,
              stdout: "pipe",
              stderr: "pipe",
              env: testEnv,
            }));

            err = await stderr.text();
            expect(err).toContain("Saved lockfile");
            expect(err).not.toContain("not found");
            expect(err).not.toContain("error:");
            expect(err).not.toContain("warn:");
            out = await stdout.text();
            expect(out).toContain("1 package removed");
            expect(out).toContain("uses-what-bin");
            expect(await exited).toBe(0);
          }
          await writeFile(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: {
                "no-deps": "1.0.0",
              },
            }),
          );

          ({ stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "install"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            env: testEnv,
          }));

          err = await stderr.text();
          expect(err).toContain("Saved lockfile");
          expect(err).not.toContain("not found");
          expect(err).not.toContain("error:");
          expect(err).not.toContain("warn:");
          out = await stdout.text();
          let expected = withRm
            ? ["", "Checked 1 install across 2 packages (no changes)"]
            : ["", expect.stringContaining("1 package removed")];
          expected = [expect.stringContaining("bun install v1."), ...expected];
          expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual(expected);
          expect(await exited).toBe(0);
          expect(await readdirSorted(join(packageDir, "node_modules"))).toEqual([".bin", "no-deps"]);

          // add again, bun pm untrusted should report it as untrusted

          await writeFile(
            packageJson,
            JSON.stringify({
              name: "foo",
              dependencies: {
                "no-deps": "1.0.0",
                "uses-what-bin": "1.0.0",
              },
            }),
          );

          ({ stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "i"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            env: testEnv,
          }));

          err = await stderr.text();
          expect(err).toContain("Saved lockfile");
          expect(err).not.toContain("not found");
          expect(err).not.toContain("error:");
          expect(err).not.toContain("warn:");
          out = await stdout.text();
          expect(out.replace(/\s*\[[0-9\.]+m?s\]$/m, "").split(/\r?\n/)).toEqual([
            expect.stringContaining("bun install v1."),
            "",
            expect.stringContaining("+ uses-what-bin@1.0.0"),
            "",
            "2 packages installed",
            "",
            "Blocked 1 postinstall. Run `bun pm untrusted` for details.",
            "",
          ]);

          ({ stdout, stderr, exited } = spawn({
            cmd: [bunExe(), "pm", "untrusted"],
            cwd: packageDir,
            stdout: "pipe",
            stderr: "pipe",
            env: testEnv,
          }));

          err = await stderr.text();
          expect(err).not.toContain("error:");
          expect(err).not.toContain("warn:");
          out = await stdout.text();
          expect(out).toContain("./node_modules/uses-what-bin @1.0.0".replaceAll("/", sep));
          expect(await exited).toBe(0);
        });
      }
    });

    describe.if(!forceWaiterThread || process.platform === "linux")("does not use 100% cpu", async () => {
      test("install", async () => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            version: "1.0.0",
            scripts: {
              preinstall: `${bunExe()} -e 'Bun.sleepSync(1000)'`,
            },
          }),
        );

        const proc = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "ignore",
          stderr: "ignore",
          stdin: "ignore",
          env: testEnv,
        });

        expect(await proc.exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

        expect(proc.resourceUsage()?.cpuTime.total).toBeLessThan(750_000);
      });

      test("a script waits for another one to exit", async () => {
        const pkg = { scripts: { postinstall: `if mkdir ../first; then ${bunExe()} -e 'Bun.sleepSync(1000)'; fi` } };
        using ctx = await setupScriptPackages("hoisted", { a: pkg, b: pkg });
        await writeFile(
          ctx.packageJson,
          JSON.stringify({ dependencies: { a: "1.0.0", b: "1.0.0" }, trustedDependencies: ["a", "b"] }),
        );

        await using proc = spawn({
          cmd: [bunExe(), "install", "--concurrent-scripts=1"],
          cwd: ctx.packageDir,
          stdio: ["ignore", "ignore", "ignore"],
          env: forceWaiterThread ? { ...ctx.env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : ctx.env,
        });

        expect(await proc.exited).toBe(0);
        expect(existsSync(ctx.installed("first"))).toBeTrue();
        expect(proc.resourceUsage()?.cpuTime.total).toBeLessThan(750_000);
      });

      test("bun pm trust", async () => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        const dep = isWindows ? "uses-what-bin-slow-window" : "uses-what-bin-slow";
        await writeFile(
          packageJson,
          JSON.stringify({
            name: "foo",
            version: "1.0.0",
            dependencies: {
              [dep]: "1.0.0",
            },
          }),
        );

        var { exited } = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "ignore",
          stderr: "ignore",
          env: testEnv,
        });

        expect(await exited).toBe(0);
        assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());

        expect(await exists(join(packageDir, "node_modules", dep, "what-bin.txt"))).toBeFalse();

        const proc = spawn({
          cmd: [bunExe(), "pm", "trust", "--all"],
          cwd: packageDir,
          stdout: "ignore",
          stderr: "ignore",
          env: testEnv,
        });

        expect(await proc.exited).toBe(0);

        expect(await exists(join(packageDir, "node_modules", dep, "what-bin.txt"))).toBeTrue();

        expect(proc.resourceUsage()?.cpuTime.total).toBeLessThan(750_000 * (isWindows ? 5 : 1));
      });
    });

    // The message names the signal with the OS's name for its number (SIGUSR1
    // is 30 on macOS, which the Linux table called SIGPWR; 16 on Linux is
    // SIGSTKFLT, which had no name), and bun install then dies from the same
    // signal. Signal 40 is a Linux real-time signal with no name at all; it
    // used to be re-raised as SIGTERM.
    const signaled: [number, string][] = [
      [osConstants.signals.SIGUSR1, "terminated by SIGUSR1"],
      ...(isLinux
        ? ([
            [osConstants.signals.SIGSTKFLT, "terminated by SIGSTKFLT"],
            [40, "terminated by code 40"],
          ] as [number, string][])
        : []),
    ];
    test.skipIf(isWindows).each(signaled)(
      "a postinstall killed by signal %d is reported and re-raised",
      async (signal, message) => {
        using ctx = await setupTest();
        const { packageDir, packageJson, env } = ctx;
        const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

        await writeFile(
          packageJson,
          JSON.stringify({ name: "foo", version: "1.0.0", scripts: { postinstall: `kill -${signal} $$` } }),
        );

        await using proc = spawn({
          cmd: [bunExe(), "install"],
          cwd: packageDir,
          stdout: "pipe",
          stderr: "pipe",
          env: testEnv,
        });
        const [, err, exited] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

        expect(err).toContain(message);
        expect(exited).toBe(128 + signal);
      },
    );
  });

  describe.concurrent("stdout/stderr is inherited from root scripts during install", async () => {
    test("without packages", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      const exe = bunExe().replace(/\\/g, "\\\\");
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          scripts: {
            "preinstall": `${exe} -e 'process.stderr.write("preinstall stderr 🍦\\n")'`,
            "install": `${exe} -e 'process.stdout.write("install stdout 🚀\\n")'`,
            "prepare": `${exe} -e 'Bun.sleepSync(200); process.stdout.write("prepare stdout done ✅\\n")'`,
          },
        }),
      );

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      expect(err).not.toContain("error:");
      expect(err).not.toContain("warn:");
      expect(splitErrLines(err)).toEqual([
        "No packages! Deleted empty lockfile",
        "",
        `$ ${exe} -e 'process.stderr.write("preinstall stderr 🍦\\n")'`,
        "preinstall stderr 🍦",
        `$ ${exe} -e 'process.stdout.write("install stdout 🚀\\n")'`,
        `$ ${exe} -e 'Bun.sleepSync(200); process.stdout.write("prepare stdout done ✅\\n")'`,
        "",
      ]);
      const out = await stdout.text();
      expect(out.split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "install stdout 🚀",
        "prepare stdout done ✅",
        "",
        expect.stringContaining("done"),
        "",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
    });

    test("with a package", async () => {
      using ctx = await setupTest();
      const { packageDir, packageJson, env } = ctx;
      const testEnv = forceWaiterThread ? { ...env, BUN_FEATURE_FLAG_FORCE_WAITER_THREAD: "1" } : env;

      const exe = bunExe().replace(/\\/g, "\\\\");
      await writeFile(
        packageJson,
        JSON.stringify({
          name: "foo",
          version: "1.2.3",
          scripts: {
            "preinstall": `${exe} -e 'process.stderr.write("preinstall stderr 🍦\\n")'`,
            "install": `${exe} -e 'process.stdout.write("install stdout 🚀\\n")'`,
            "prepare": `${exe} -e 'Bun.sleepSync(200); process.stdout.write("prepare stdout done ✅\\n")'`,
          },
          dependencies: {
            "no-deps": "1.0.0",
          },
        }),
      );

      const { stdout, stderr, exited } = spawn({
        cmd: [bunExe(), "install"],
        cwd: packageDir,
        stdout: "pipe",
        stderr: "pipe",
        env: testEnv,
      });

      const err = await stderr.text();
      expect(err).not.toContain("error:");
      expect(err).not.toContain("warn:");
      expect(splitErrLines(err)).toEqual([
        "Resolving dependencies",
        expect.stringContaining("Resolved, downloaded and extracted "),
        "Saved lockfile",
        "",
        `$ ${exe} -e 'process.stderr.write("preinstall stderr 🍦\\n")'`,
        "preinstall stderr 🍦",
        `$ ${exe} -e 'process.stdout.write("install stdout 🚀\\n")'`,
        `$ ${exe} -e 'Bun.sleepSync(200); process.stdout.write("prepare stdout done ✅\\n")'`,
        "",
      ]);
      const out = await stdout.text();
      expect(out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/)).toEqual([
        expect.stringContaining("bun install v1."),
        "install stdout 🚀",
        "prepare stdout done ✅",
        "",
        expect.stringContaining("+ no-deps@1.0.0"),
        "",
        "1 package installed",
      ]);
      expect(await exited).toBe(0);
      assertManifestsPopulated(join(packageDir, ".bun-cache"), verdaccio.registryUrl());
    });
  });
}
