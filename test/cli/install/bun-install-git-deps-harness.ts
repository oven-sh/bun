// What the bun-install-git-deps*.test.ts files share: bare repositories written with `git fast-import`, tarballs built
// in memory, runs of `bun install` with a cache of their own, and what is read back from a project.
import { afterAll, beforeAll, expect } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isCI, isWindows, tempDir } from "harness";
import { join } from "path";

// CI has a limit of its own.
export const timeout = isCI ? undefined : 30_000;

export const gitEnv: NodeJS.Dict<string> = {
  ...bunEnv,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

export async function run(cwd: string, cmd: string[], what: string, stdin?: string) {
  await using proc = Bun.spawn({
    cmd,
    cwd,
    env: gitEnv,
    stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  if (exitCode !== 0) {
    throw new Error(`${what} failed in ${cwd}:\n${stderr}`);
  }
}

export function git(cwd: string, ...args: string[]) {
  return run(cwd, ["git", ...args], `git ${args.join(" ")}`);
}

export const nullDevice = isWindows ? "NUL" : "/dev/null";

// `path` as one word of a `sh` script.
export const quote = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;

// The fixture packages are `@scope/pkg-<letter>`. Each one's branch or tarball
// is named `pkg-<letter>`, and so is the marker its index.js exports, which is
// how a test tells what got installed (a later commit exports its own marker).
export const letters = "abcdefghijklmnop".split("");
export const nameOf = (l: string) => `@scope/pkg-${l}`;
export const markers = (installed: string[]) => Object.fromEntries(installed.map(l => [nameOf(l), `pkg-${l}`]));

export interface BranchPackage {
  name?: string;
  branch: string;
  dependencies?: Record<string, string>;
  /** Files committed next to package.json; an `index.js` entry replaces the default one. */
  files?: Record<string, string>;
  /** Symbolic links committed to the branch: path -> target. */
  links?: Record<string, string>;
}

export function indexJs(marker: string) {
  return `module.exports = ${JSON.stringify(marker)};\n`;
}

export function packageFiles(name: string | undefined, marker: string, dependencies?: Record<string, string>) {
  return {
    "package.json": JSON.stringify({ name, version: "1.0.0", dependencies }),
    "index.js": indexJs(marker),
  };
}

export interface Commit {
  /** The full name of the ref the commit lands on: `refs/heads/<branch>` or `refs/tags/<tag>`. */
  ref: string;
  /**
   * The ref or commit the new commit extends, as the repo has it before this
   * call; its files carry over unless `files` replaces them. Without it the
   * commit has no parent.
   */
  from?: string;
  message: string;
  files: Record<string, string>;
  links?: Record<string, string>;
}

export function fastImportData(text: string) {
  return `data ${Buffer.byteLength(text)}\n${text}\n`;
}

// Writes the commits to the bare repo with a single `git fast-import`, so a
// fixture costs the same two processes however many refs it has, then
// regenerates the static files that dumb HTTP clients read.
export async function commitTo(bare: string, commits: Commit[]) {
  let stream = "";
  for (const { ref, from, message, files, links } of commits) {
    stream += `commit ${ref}\n`;
    stream += `committer ${gitEnv.GIT_COMMITTER_NAME} <${gitEnv.GIT_COMMITTER_EMAIL}> 0 +0000\n`;
    stream += fastImportData(message);
    // `^0` makes fast-import look the name up in the repo instead of in this
    // stream, so a commit can extend the very ref it updates.
    if (from) stream += `from ${from}^0\n`;
    for (const [path, contents] of Object.entries(files)) {
      stream += `M 100644 inline ${path}\n${fastImportData(contents)}`;
    }
    for (const [path, target] of Object.entries(links ?? {})) {
      stream += `M 120000 inline ${path}\n${fastImportData(target)}`;
    }
    stream += "\n";
  }
  await run(bare, ["git", "fast-import", "--quiet"], "git fast-import", stream);
  await git(bare, "update-server-info");
}

// Creates `<root>/<repoName>`, a bare repo with one branch per package (a
// single root commit each), ready to be served over dumb HTTP.
export async function makeSharedRepo(
  root: string,
  packages: BranchPackage[],
  repoName: string = "shared-repo.git",
): Promise<string> {
  const bare = join(root, repoName);
  await git(root, "init", "-q", "--bare", repoName);
  await commitTo(
    bare,
    packages.map(pkg => ({
      ref: `refs/heads/${pkg.branch}`,
      message: pkg.branch,
      files: { ...packageFiles(pkg.name, pkg.branch, pkg.dependencies), ...pkg.files },
      links: pkg.links,
    })),
  );
  return bare;
}

// Adds a commit to `branch` that changes the marker its index.js exports.
export function moveBranch(bare: string, branch: string, marker: string) {
  const ref = `refs/heads/${branch}`;
  return commitTo(bare, [{ ref, from: ref, message: marker, files: { "index.js": indexJs(marker) } }]);
}

// branch -> commit SHA, read from the `info/refs` that `update-server-info`
// writes (one `<sha>\t<ref>` line per ref).
export function branchCommits(bare: string): Record<string, string> {
  const commits: Record<string, string> = {};
  for (const line of readFileSync(join(bare, "info", "refs"), "utf8").split("\n")) {
    const [sha, ref] = line.split("\t");
    if (ref?.startsWith("refs/heads/")) commits[ref.slice("refs/heads/".length)] = sha;
  }
  return commits;
}

export function serveStatic(root: string) {
  return Bun.serve({
    port: 0,
    async fetch(req) {
      const file = Bun.file(join(root, new URL(req.url).pathname));
      return (await file.exists()) ? new Response(file) : new Response("not found", { status: 404 });
    },
  });
}

// A gzipped tarball of `files` under `rootDir`, built in memory. Like the
// `tar -czf <dir>` output it replaces, it starts with the root directory's own
// entry: for a GitHub tarball bun reads the `<owner>-<repo>-<committish>` name
// of that first entry and takes the committish as the resolved one.
export function tarballOf(rootDir: string, files: Record<string, string>) {
  const entries: Record<string, string> = { [`${rootDir}/`]: "" };
  for (const [path, contents] of Object.entries(files)) entries[`${rootDir}/${path}`] = contents;
  return new Bun.Archive(entries, { compress: "gzip" }).bytes();
}

// letter -> the tarball of `@scope/pkg-<letter>`; `dependencies` become pkg-a's.
export async function packageTarballs(
  letters: string[],
  dependencies: Record<string, string>,
  rootDirOf: (l: string) => string,
) {
  const tarballs = new Map<string, Uint8Array>();
  for (const l of letters) {
    const files = packageFiles(nameOf(l), `pkg-${l}`, l === "a" ? dependencies : undefined);
    tarballs.set(l, await tarballOf(rootDirOf(l), files));
  }
  return tarballs;
}

// The integrity bun.lock records for a tarball.
export function integrityOf(tarball: Uint8Array) {
  return `sha512-${new Bun.CryptoHasher("sha512").update(tarball).digest("base64")}`;
}

export type OtherGroup = "optionalDependencies" | "peerDependencies";

export function writeProject(
  root: string,
  dependencies: Record<string, string>,
  otherGroups: Partial<Record<OtherGroup, Record<string, string>>> = {},
): string {
  const project = join(root, "project");
  mkdirSync(project, { recursive: true });
  writeFileSync(
    join(project, "package.json"),
    JSON.stringify({ name: "project", version: "1.0.0", dependencies, ...otherGroups }),
  );
  return project;
}

// Runs `bun <command...>`, for example `bun update <name>`. An `undefined` value
// in `extraEnv` removes that variable from its environment.
export async function runBun(cwd: string, cacheDir: string, extraEnv: NodeJS.Dict<string>, ...command: string[]) {
  const env: NodeJS.Dict<string> = { ...gitEnv, ...extraEnv, BUN_INSTALL_CACHE_DIR: cacheDir };
  // Set on ASAN CI lanes; it arms a subreaper around internal git spawns that
  // SIGKILLs concurrent clone tasks (see #33982). This test exercises install
  // task bookkeeping, not orphan reaping.
  delete env.BUN_FEATURE_FLAG_NO_ORPHANS;
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...command],
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

export function runInstall(cwd: string, cacheDir: string, extraEnv: NodeJS.Dict<string>, ...args: string[]) {
  return runBun(cwd, cacheDir, extraEnv, "install", ...args);
}

// What `bun install` printed, as lines: its version header, `+ <name>@<resolution>`
// for each package it installed (sorted by name) and the summary, minus the timing.
export function installOutput(stdout: string): string[] {
  return stdout.replace(/\s*\[[\d.]+m?s\]\s*$/, "").split(/\r?\n/);
}

export function expectInstalled(stdout: string, resolutions: Record<string, string>) {
  const names = Object.keys(resolutions).sort();
  expect(installOutput(stdout)).toEqual([
    expect.stringContaining("bun install v"),
    "",
    ...names.map(name => `+ ${name}@${resolutions[name]}`),
    "",
    `${names.length} package${names.length === 1 ? "" : "s"} installed`,
  ]);
}

// bun.lock's `packages` section: name -> [`<name>@<resolution>`, metadata, ...resolution details].
export async function lockedPackages(project: string): Promise<Record<string, unknown[]>> {
  const lockfile = Bun.JSONC.parse(await Bun.file(join(project, "bun.lock")).text()) as {
    packages: Record<string, unknown[]>;
  };
  return lockfile.packages;
}

// The marker that the index.js of the package in `folder` exports (null if absent).
export async function markerIn(folder: string): Promise<string | null> {
  const file = Bun.file(join(folder, "index.js"));
  if (!(await file.exists())) return null;
  const text = await file.text();
  return JSON.parse(text.slice(text.indexOf("=") + 1, text.lastIndexOf(";")));
}

export function installedVersionOf(dir: string, name: string): Promise<string | null> {
  return markerIn(join(dir, "node_modules", name));
}

// name -> marker exported by the installed package's index.js (null if absent).
export async function installedVersions(dir: string, names: string[]): Promise<Record<string, string | null>> {
  return Object.fromEntries(await Promise.all(names.map(async name => [name, await installedVersionOf(dir, name)])));
}

// The read-only fixture the git tests install from: one bare repo with the
// branches pkg-a..pkg-p, served over dumb HTTP for the whole file. pkg-a
// re-declares 11 of its siblings as its own dependencies through the served
// URL, so those specs appear both directly (from a project) and transitively.
// Every test installs into a directory and cache of its own; the tests that
// have to change a repo build their own.
export let sharedRoot: ReturnType<typeof tempDir>;
export let sharedServer: ReturnType<typeof Bun.serve>;
export let sharedBare: string;
export let sharedRepoUrl: string;
export let sharedCommits: Record<string, string>;
export let sharedTransitive: Record<string, string>;

// Builds and serves that fixture for the test file that calls this. It is a function because `bun test` loads this
// module once for all the files of a run, and a hook belongs to the file that registers it.
export function serveSharedRepo() {
  beforeAll(async () => {
    sharedRoot = tempDir("git-deps-shared", {});
    sharedServer = serveStatic(String(sharedRoot));
    sharedRepoUrl = `git+http://localhost:${sharedServer.port}/shared-repo.git`;
    sharedTransitive = Object.fromEntries(letters.slice(1, 12).map(l => [nameOf(l), `${sharedRepoUrl}#pkg-${l}`]));
    sharedBare = await makeSharedRepo(
      String(sharedRoot),
      letters.map(l => ({
        name: nameOf(l),
        branch: `pkg-${l}`,
        dependencies: l === "a" ? sharedTransitive : undefined,
      })),
    );
    sharedCommits = branchCommits(sharedBare);
  });

  afterAll(() => {
    sharedServer?.stop(true);
    sharedRoot?.[Symbol.dispose]();
  });
}

// What installing the `pkg-<letter>` branches of one repo must print and lock:
// each branch resolves to the commit at its tip. `dependencies` holds the
// package.json dependencies of the packages that declare any.
export function expectedGitPackages(
  repoUrl: string,
  commits: Record<string, string>,
  installed: string[],
  dependencies: Record<string, Record<string, string>> = {},
) {
  const resolutions: Record<string, string> = {};
  const locked: Record<string, unknown[]> = {};
  for (const l of installed) {
    const name = nameOf(l);
    const sha = commits[`pkg-${l}`];
    resolutions[name] = `${repoUrl}#${sha}`;
    locked[name] = [`${name}@${repoUrl}#${sha}`, name in dependencies ? { dependencies: dependencies[name] } : {}, sha];
  }
  return { resolutions, locked };
}

// The `error:` and `warn:` lines of an install's stderr. What git itself prints
// between them depends on its version.
export function diagnostics(stderr: string): string[] {
  return stderr.split(/\r?\n/).filter(line => /^(error|warn):/.test(line));
}

export const gitFailed = (kind: "error" | "warn") =>
  expect.stringMatching(new RegExp(`^${kind}: git failed with exit code \\d+$`));

// Removes node_modules and the checkouts in the cache but not the bare clone, so that
// the next install has to refresh the clone and check out from it.
export function dropCheckouts(project: string, cache: string) {
  rmSync(join(project, "node_modules"), { recursive: true, force: true });
  for (const entry of readdirSync(cache)) {
    if (entry.startsWith("@G@")) rmSync(join(cache, entry), { recursive: true, force: true });
  }
}

export async function gitOutput(cwd: string, args: string[], stdin = "") {
  await using proc = Bun.spawn({ cmd: ["git", ...args], cwd, env: gitEnv, stdin: Buffer.from(stdin), stdout: "pipe" });
  return (await proc.stdout.text()).trim();
}
