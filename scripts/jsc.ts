/** Moves changes between vendor/jsc and a clone of oven-sh/WebKit. "Working on JavaScriptCore" in CONTRIBUTING.md has the flow. */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { hashOfBlobs, hashOfJscTree, isVendored, jscPinPath, jscTreePath, readJscPin } from "./build/jsc-tree.ts";

const usage = `usage: bun run jsc:import <clone> <version>   merge a commit or autobuild-* tag into ${jscTreePath}, and pin it
       bun run jsc:export <clone> <branch>    make a branch in the clone: the pinned commit plus the edits here
       bun run jsc:check [<clone>]            fail unless ${jscTreePath} is what the pinned prebuilt was compiled from`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const scratch = mkdtempSync(join(tmpdir(), "bun-jsc-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

interface GitOptions {
  input?: string | Buffer;
  env?: Record<string, string>;
  /** The highest exit code that is an answer. */
  upTo?: number;
}

function gitBytes(cwd: string, args: string[], { input = "", env, upTo = 0 }: GitOptions = {}): Buffer {
  const run = spawnSync("git", ["-C", cwd, ...args], { input, env: { ...process.env, ...env }, maxBuffer: 1 << 30 });
  if (run.status === null || run.status > upTo) fail(`git ${args.join(" ")} (in ${cwd}):\n${run.stderr || run.error}`);
  return run.stdout;
}
const git = (cwd: string, args: string[], options?: GitOptions) => gitBytes(cwd, args, options).toString().trim();

const repo = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
const versionFile = join(repo, "scripts/build/deps/webkit.ts");
const versionPattern = /(?<=^export const WEBKIT_VERSION = ")[^"]+/m;

interface Entry {
  mode: string;
  id: string;
  path: string;
}

function entriesOf(cwd: string, tree: string): Entry[] {
  const listed = git(cwd, ["ls-tree", "-rz", "--full-tree", tree]).matchAll(/(\d+) blob (\w+)\t([^\0]+)\0/g);
  return Array.from(listed, ([, mode, id, path]) => ({ mode: mode!, id: id!, path: path! }));
}
const vendoredPartOf = (clone: string, commit: string) => entriesOf(clone, commit).filter(e => isVendored(e.path));
const hashOf = (entries: Entry[]) => hashOfBlobs(entries.map(e => [e.path, e.id]));

function commitOf(clone: string, version: string): string {
  const commit = git(clone, ["rev-parse", "-q", "--verify", "--end-of-options", `${version}^{commit}`], { upTo: 1 });
  return commit || fail(`${clone} does not have ${version}. Fetch it first.`);
}

function copyBlobs(from: string, to: string, entries: Entry[], present: Entry[]): void {
  const known = new Set(present.map(e => e.id));
  const input = entries.flatMap(e => (known.has(e.id) ? [] : [`${e.id}\n`])).join("");
  if (input === "") return;
  git(to, ["index-pack", "--stdin"], { input: gitBytes(from, ["pack-objects", "-q", "--stdout"], { input }) });
}

/** The tree of `commit`, less `removed` and with `added`. The repository's own index is left alone. */
function treeWith(cwd: string, commit: string, removed: Entry[], added: Entry[], prefix = ""): string {
  const env = { GIT_INDEX_FILE: join(scratch, "index") };
  const kept = new Set(added.map(e => e.path));
  const input = [...removed.filter(e => !kept.has(e.path)).map(e => ({ ...e, mode: "0" })), ...added]
    .map(e => `${e.mode} ${e.id}\t${prefix}${e.path}\0`)
    .join("");
  git(cwd, ["read-tree", commit], { env });
  git(cwd, ["update-index", "-z", "--index-info"], { env, input });
  return git(cwd, ["write-tree", "--missing-ok"], { env });
}

function committedEntries(): Entry[] {
  const changes = git(repo, ["status", "--porcelain", "--", jscTreePath, jscPinPath]);
  if (changes !== "") fail(`Commit these first:\n${changes}`);
  return git(repo, ["ls-tree", "HEAD", jscTreePath]) === "" ? [] : entriesOf(repo, `HEAD:${jscTreePath}`);
}

function importVersion(clone: string, name: string): void {
  const ours = committedEntries();
  const commit = commitOf(clone, name);
  const version = name.startsWith("autobuild-") ? name : commit;
  const theirs = vendoredPartOf(clone, commit);
  const base = existsSync(join(repo, jscPinPath))
    ? vendoredPartOf(clone, commitOf(clone, readJscPin(repo).version))
    : [];
  copyBlobs(clone, repo, [...base, ...theirs], ours);

  // The step from the pinned version to the new one as a commit of this repository, for git to merge.
  const commitWith = (entries: Entry[], parent: string) => {
    const tree = treeWith(repo, "HEAD", ours, entries, `${jscTreePath}/`);
    return git(repo, ["commit-tree", "--no-gpg-sign", "-p", parent, "-m", `Update WebKit to ${version}`, tree]);
  };
  git(repo, ["cherry-pick", "--no-commit", commitWith(theirs, commitWith(base, "HEAD"))], { upTo: 1 });

  writeFileSync(join(repo, jscPinPath), `${version} ${hashOf(theirs)}\n`);
  writeFileSync(versionFile, readFileSync(versionFile, "utf8").replace(versionPattern, version));
  console.log(`Imported ${version}. Once its release is published: bun run pin-webkit`);
  const conflicts = git(repo, ["diff", "--name-only", "--diff-filter=U"]);
  if (conflicts !== "") fail(`Resolve the conflicts in:\n${conflicts}`);
}

function exportEdits(clone: string, branch: string): void {
  const ours = committedEntries();
  const strays = ours.filter(e => !isVendored(e.path)).map(e => e.path);
  if (strays.length > 0) fail(`Outside of what scripts/build/jsc-tree.ts vendors:\n${strays.join("\n")}`);
  const pinned = commitOf(clone, readJscPin(repo).version);
  const base = vendoredPartOf(clone, pinned);
  if (hashOf(ours) === hashOf(base)) fail(`${jscTreePath} has no edits to export.`);

  copyBlobs(repo, clone, ours, base);
  const input = git(repo, ["log", "-1", "--no-merges", "--format=%B", "--", jscTreePath]) + "\n";
  const commit = git(clone, ["commit-tree", "-p", pinned, treeWith(clone, pinned, base, ours)], { input });
  git(clone, ["branch", "--", branch, commit]);
  console.log(`${branch} is at ${commit} in ${clone}. Nothing was pushed.`);
}

function check(clone: string | undefined): void {
  const pin = readJscPin(repo);
  const version = versionPattern.exec(readFileSync(versionFile, "utf8"))?.[0];
  if (version !== pin.version) {
    fail(`WEBKIT_VERSION is ${version}, but ${jscTreePath} is from ${pin.version}. Use: bun run jsc:import`);
  }
  if (clone !== undefined && hashOf(vendoredPartOf(clone, commitOf(clone, version))) !== pin.hash) {
    fail(`${jscPinPath} does not have the hash of ${version}. Use: bun run jsc:import`);
  }
  if (hashOfJscTree(repo) !== pin.hash) {
    fail(
      `${jscTreePath} has edits that no prebuilt has: merged like this, every build would compile JavaScriptCore.\n` +
        `Land them in oven-sh/WebKit (bun run jsc:export), then pin that commit (bun run jsc:import).`,
    );
  }
  console.log(`${jscTreePath} is ${version}.`);
}

const [command, clone, name] = process.argv.slice(2);
if (command === "import" && clone && name) importVersion(resolve(clone), name);
else if (command === "export" && clone && name) exportEdits(resolve(clone), name);
else if (command === "check") check(clone ? resolve(clone) : undefined);
else fail(usage);
