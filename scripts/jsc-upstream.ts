/** Upstream WebKit without a clone: a repository in the build cache that has only the commits and files asked for. */

import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { sharedCacheDir } from "./build/config.ts";
import { isTest, jscTreePath } from "./build/jsc-tree.ts";

export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const scratch = mkdtempSync(join(tmpdir(), "bun-jsc-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

// Git sets these for a hook and for `rebase -x`. They win over -C, and would turn Bun's repository into the cache.
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"]) {
  delete process.env[name];
}

interface GitOptions {
  input?: string | Buffer;
  env?: Record<string, string>;
  /** The highest exit code that is an answer. */
  upTo?: number;
  /** For what uses the network. */
  retries?: number;
}

export function gitBytes(cwd: string, args: string[], options: GitOptions = {}): Buffer {
  const { input = "", env, upTo = 0, retries = 0 } = options;
  const run = spawnSync("git", ["-C", cwd, ...args], { input, env: { ...process.env, ...env }, maxBuffer: 1 << 30 });
  if (run.status !== null && run.status <= upTo) return run.stdout;
  if (run.status !== null && retries > 0) return gitBytes(cwd, args, { ...options, retries: retries - 1 });
  return fail(`git ${args.join(" ")} (in ${cwd}):\n${run.error ?? run.stderr}`);
}
export const git = (cwd: string, args: string[], options?: GitOptions) =>
  gitBytes(cwd, args, options).toString().trim();

export const repo = git(process.cwd(), ["rev-parse", "--show-toplevel"]);

export interface Entry {
  mode: string;
  id: string;
  /** A repository that has the blob, or can fetch it. */
  from: string;
}
/** By their paths in WebKit's repository. */
export type Files = Map<string, Entry>;

export const only = (files: Files, keep: (path: string) => boolean): Files =>
  new Map([...files].filter(([path]) => keep(path)));

export function filesOf(from: string, tree: string, keep = (_path: string) => true): Files {
  const files: Files = new Map();
  const listed = git(from, ["ls-tree", "-rz", "--full-tree", tree]);
  for (const [, mode, id, path] of listed.matchAll(/(\d+) blob (\w+)\t([^\0]+)\0/g)) {
    if (keep(path!)) files.set(path!, { mode: mode!, id: id!, from });
  }
  return files;
}

/** The tree of `commit`, with `after` in the place of `before`. The repository's own index is left alone. */
export function treeWith(cwd: string, commit: string, before: Files, after: Files, prefix = ""): string {
  const env = { GIT_INDEX_FILE: join(scratch, "index") };
  const input = [...only(before, path => !after.has(path)), ...after]
    .map(([path, { mode, id }]) => `${after.has(path) ? mode : 0} ${id}\t${prefix}${path}\0`)
    .join("");
  git(cwd, ["read-tree", commit], { env });
  git(cwd, ["update-index", "-z", "--index-info"], { env, input });
  return git(cwd, ["write-tree", "--missing-ok"], { env });
}
export const treeOf = (cwd: string, files: Files) => treeWith(cwd, "--empty", new Map(), files);

export interface UpstreamRecord {
  /** The commit of WebKit/WebKit that was last merged. */
  commit: string;
  /** Tests that it has and Bun does not. */
  deletedTests: string[];
}
export const recordPath = `${jscTreePath}/upstream.json`;
export const readRecord = (): UpstreamRecord => JSON.parse(readFileSync(join(repo, recordPath), "utf8"));

export const upstream = join(sharedCacheDir(repo), "webkit-upstream");
const upstreamUrl = process.env.BUN_WEBKIT_REMOTE || "https://github.com/WebKit/WebKit";
let isConfigured = false;

function configureUpstream(): void {
  if (isConfigured) return;
  isConfigured = true;
  const attributes = join(upstream, ".git", "info", "attributes");
  if (!existsSync(attributes)) {
    mkdirSync(join(attributes, ".."), { recursive: true });
    git(upstream, ["init", "-q"]);
    git(upstream, ["config", "maintenance.auto", "false"]);
    writeFileSync(attributes, "* -text\n");
  }
  git(upstream, ["config", "remote.origin.url", upstreamUrl]);
}

/** Fetches a commit, branch or tag, with its history back to the time `since`. git fetches a file when it reads it. */
export function fetchUpstream(name: string, since?: number): string {
  configureUpstream();
  const ref = `refs/fetched/${name}`;
  const fetched = () => git(upstream, ["rev-parse", "-q", "--verify", `${ref}^{commit}`], { upTo: 1 });
  if (since === undefined && fetched() === name) return name;
  const history = since === undefined ? "--depth=1" : `--shallow-since=@${since}`;
  git(upstream, ["fetch", "-q", "--no-tags", "--filter=blob:none", history, "origin", `+${name}:${ref}`], {
    retries: 2,
  });
  return fetched();
}

/** GitHub also serves, by its id, a commit that only a fork has. */
function requireOnMain(commit: string): void {
  // Commits alone, so not in `upstream`, whose commits must have their trees.
  const history = `${upstream}-main-${hash("sha256", upstreamUrl).slice(0, 8)}`;
  mkdirSync(history, { recursive: true });
  git(history, ["init", "-q"]);
  const isOnMain = () => git(history, ["rev-list", "--all"]).split("\n").includes(commit);
  if (isOnMain()) return;
  git(history, ["config", "maintenance.auto", "false"]);
  git(history, ["config", "remote.origin.url", upstreamUrl]);
  // The last is git's number for all of it.
  for (const depth of [2_000, 20_000, 2 ** 31 - 1]) {
    const commits = ["--no-tags", "--filter=tree:0", `--depth=${depth}`];
    git(history, ["fetch", "-q", ...commits, "origin", "+refs/heads/main:refs/fetched/main"], { retries: 2 });
    if (isOnMain()) return;
  }
  fail(`${commit} is not on upstream's main ($BUN_WEBKIT_REMOTE's, if set), so ${recordPath} cannot name it.`);
}

/** They are run, and no diff here shows them. */
export function upstreamTests(commit: string): Files {
  if (!/^[0-9a-f]{40}$/.test(commit) || fetchUpstream(commit) !== commit) {
    fail(`${commit} is not the full id of a commit.`);
  }
  requireOnMain(commit);
  return filesOf(upstream, commit, isTest);
}

/** `ours` and the rest of the tests. */
export function withUpstreamTests(ours: Files, { commit, deletedTests }: UpstreamRecord): Files {
  return new Map([...only(upstreamTests(commit), path => !deletedTests.includes(path)), ...ours]);
}

/** Makes `directory` hold upstream's tests with those of vendor/jsc, as they are on disk, in their place. */
export function checkOutTests(directory: string): void {
  configureUpstream();
  const tree = join(repo, jscTreePath);
  const paths = readdirSync(tree, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(tree, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .filter(isTest);
  const input = paths.map(path => `${join(tree, path)}\n`).join("");
  const ids = git(upstream, ["hash-object", "-w", "--no-filters", "--stdin-paths"], { input }).split("\n");
  const modeOf = (path: string) => (statSync(join(tree, path)).mode & 0o100 ? "100755" : "100644");
  const ours: Files = new Map(paths.map((path, i) => [path, { mode: modeOf(path), id: ids[i]!, from: upstream }]));

  mkdirSync(directory, { recursive: true });
  git(upstream, ["read-tree", "--reset", "-u", treeOf(upstream, withUpstreamTests(ours, readRecord()))], {
    env: { GIT_WORK_TREE: directory, GIT_INDEX_FILE: join(directory, ".index") },
    retries: 2,
  });
}
