/** Moves changes between vendor/jsc and WebKit's repositories. vendor/jsc/README.md has the flow. */

import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isTest, isVendored, jscTreePath } from "./build/jsc-tree.ts";
import type { Files, UpstreamRecord } from "./jsc-upstream.ts";
import {
  fail,
  fetchUpstream,
  filesOf,
  git,
  gitBytes,
  only,
  readRecord,
  recordPath,
  repo,
  treeOf,
  treeWith,
  upstream,
  upstreamTests,
  withUpstreamTests,
} from "./jsc-upstream.ts";

const usage = `usage: bun run jsc:merge <commit>             merge upstream WebKit up to a commit of main (its full id), or main
       bun run jsc:apply <commit>             cherry-pick a commit of upstream WebKit (its full id)
       bun run jsc:apply <clone> <commits>    cherry-pick <commit> or <from>..<to> of a clone of WebKit
       bun run jsc:patch <commits>            print <commit> or <from>..<to> of this repository as a patch for WebKit

With a clone of oven-sh/WebKit:
       bun run jsc:import <clone> <version>   merge a commit or autobuild-* tag into ${jscTreePath}, and pin it
               [--upstream=<commit>]          the commit of upstream WebKit, if the fork has merged a newer one
       bun run jsc:export <clone> <branch>    make a branch in the clone: the pinned commit plus the edits here`;

/** The version that was last imported: what the next import merges from. */
const basePath = "scripts/build/deps/webkit.base";
const baseVersion = () => readFileSync(join(repo, basePath), "utf8").trim();
const versionPath = "scripts/build/deps/webkit.ts";
const versionFile = join(repo, versionPath);
const versionPattern = /(?<=^export const WEBKIT_VERSION = ")[^"]+/m;
const previewPattern = /(?<=^export const WEBKIT_PREVIEW_COMMIT\b.* = )[^;]+/m;

const prefix = `${jscTreePath}/`;
const isTaken = (path: string) => isVendored(path) || isTest(path);
const ownFiles = ["upstream.json", "README.md", "CLAUDE.md"];

function commitOf(clone: string, version: string): string {
  const name = /^autobuild-([0-9a-f]{40})$/.exec(version)?.[1] ?? version;
  const commit = git(clone, ["rev-parse", "-q", "--verify", "--end-of-options", `${name}^{commit}`], { upTo: 1 });
  return commit || fail(`${clone} does not have ${name}. Fetch it first.`);
}

/** The commit that `<commit>` or `<from>..<to>` starts from, and its last. */
function endsOf(clone: string, commits: string): [string, string] {
  const [from, to] = commits.includes("..") ? commits.split(/\.{2,3}/) : [`${commits}^`, commits];
  const last = commitOf(clone, to || "HEAD");
  const start = git(clone, ["merge-base", commitOf(clone, from || "HEAD"), last], { upTo: 1 });
  return [start || fail(`${clone} has no history that ${from} and ${to} share. Fetch more of it.`), last];
}

function differing(a: Files, b: Files): Set<string> {
  const differs = (path: string) => a.get(path)?.id !== b.get(path)?.id || a.get(path)?.mode !== b.get(path)?.mode;
  return new Set([...a.keys(), ...b.keys()].filter(differs));
}

function copyBlobs(to: string, present: Files, ...needed: Files[]): void {
  const known = new Set(Array.from(present.values(), entry => entry.id));
  const missing = needed.flatMap(files => [...files.values()]).filter(({ id, from }) => from !== to && !known.has(id));
  for (const from of new Set(missing.map(entry => entry.from))) {
    const input = missing.flatMap(entry => (entry.from === from ? [`${entry.id}\n`] : [])).join("");
    const pack = gitBytes(from, ["pack-objects", "-q", "--stdout"], { input, retries: 2 });
    git(to, ["index-pack", "--stdin"], { input: pack });
  }
}

/** vendor/jsc at a commit of this repository, with all of the tests. */
function ourFiles(commit: string): Files {
  const files = filesOf(repo, `${commit}:${jscTreePath}`, path => !ownFiles.includes(path));
  const strays = [...files.keys()].filter(path => !isTaken(path));
  if (strays.length > 0) fail(`Outside of what scripts/build/jsc-tree.ts vendors:\n${strays.join("\n")}`);
  return withUpstreamTests(files, JSON.parse(git(repo, ["cat-file", "blob", `${commit}:${recordPath}`])));
}

function requireCommitted(...more: string[]): void {
  const paths = [jscTreePath, basePath, ...more];
  const changes = git(repo, ["status", "--porcelain", "--untracked-files=normal", "--", ...paths]);
  if (changes !== "") fail(`Commit these first:\n${changes}`);
}

/** Merges the step from one commit of WebKit to another into the index and the working tree, and records `onto`. */
function mergeStep(clone: string, from: string, to: string, message: string, onto = readRecord().commit): void {
  const ours = ourFiles("HEAD");
  const checkedIn = only(ours, path => ours.get(path)!.from === repo);
  const base = filesOf(clone, from, isTaken);
  const theirs = filesOf(clone, to, isTaken);
  const newTests = upstreamTests(onto);

  // The tests that can end up different from upstream's are in vendor/jsc for as long as git merges.
  const concerned = new Set([...differing(base, theirs), ...differing(ours, newTests), ...checkedIn.keys()]);
  const concernedOf = (files: Files) => only(files, path => concerned.has(path) || isVendored(path));
  copyBlobs(repo, checkedIn, ...[ours, base, theirs].map(concernedOf));
  const treeHere = (files: Files) => treeWith(repo, "HEAD", checkedIn, concernedOf(files), prefix);
  const commitWith = (files: Files, parent: string) =>
    git(repo, ["commit-tree", "--no-gpg-sign", "-p", parent, "-m", message, treeHere(files)]);
  const step = commitWith(theirs, commitWith(base, "HEAD"));
  git(repo, ["read-tree", "-m", "-u", "HEAD", treeHere(ours)]);
  // With most of its files missing, a directory of tests would look renamed as soon as one of them moves.
  git(repo, ["-c", "merge.directoryRenames=false", "cherry-pick", "--no-commit", step], { upTo: 1 });

  const staged: Files[] = [new Map(), new Map(), new Map(), new Map()];
  const listed = git(join(repo, jscTreePath), ["ls-files", "-z", "--stage"]);
  for (const [, mode, id, stage, path] of listed.matchAll(/(\d+) (\w+) (\d)\t([^\0]+)\0/g)) {
    staged[Number(stage)]!.set(path!, { mode: mode!, id: id!, from: repo });
  }
  const [merged, , onOurSide, onTheirSide] = staged as [Files, Files, Files, Files];
  const different = differing(merged, newTests);
  const input = [...merged.keys()].flatMap(path => (different.has(path) ? [] : [`${prefix}${path}\0`])).join("");
  if (input !== "") {
    git(repo, ["--literal-pathspecs", "rm", "-qf", "--pathspec-from-file=-", "--pathspec-file-nul"], { input });
  }

  // A test that one side deleted and the other changed is listed: resolved by keeping it, the file here wins.
  const isKept = (path: string) => merged.has(path) || (onOurSide.has(path) && onTheirSide.has(path));
  const deletedTests = [...newTests.keys()].filter(path => concerned.has(path) && !isKept(path));
  const record: UpstreamRecord = { commit: onto, deletedTests };
  writeFileSync(join(repo, recordPath), JSON.stringify(record, null, 2) + "\n");
  git(repo, ["add", "--", recordPath]);
}

/** Says what the step changes that is not merged, and fails if it left conflicts. */
function report(clone: string, from: string, to: string): void {
  const changed = git(clone, ["diff-tree", "-r", "-z", "--name-only", from, to]).split("\0").filter(Boolean);
  const isCMake = (path: string) =>
    path.startsWith("Source/cmake/") ||
    (isTaken(path) && /\/(CMakeLists\.txt|PlatformJSCOnly\.cmake|AOT\.cmake)$/.test(path));
  const cmake = changed.filter(isCMake);
  if (cmake.length > 0) {
    console.log(
      "scripts/build/{deps/webkit,jsc-tests}.ts restate WebKit's flags, options and generator commands by hand. Read:",
    );
    console.log(`  git -C ${clone} diff ${from} ${to} -- ${cmake.join(" ")}`);
  }
  const rest = changed.filter(path => !isTaken(path) && !isCMake(path));
  if (rest.length > 0)
    console.log(`Not vendored, so left out: ${rest.length > 50 ? `${rest.length} files` : rest.join(", ")}`);
  const conflicts = git(repo, ["diff", "--name-only", "--diff-filter=U"]);
  if (conflicts !== "") fail(`Resolve the conflicts in:\n${conflicts}`);
}

function mergeUpstream(name: string): void {
  requireCommitted();
  const from = fetchUpstream(readRecord().commit);
  const to = fetchUpstream(name);
  const times = git(upstream, ["log", "--no-walk", "--format=%ct", from, to]).split("\n").map(Number);
  fetchUpstream(to, Math.min(...times) - 1);
  if (git(upstream, ["merge-base", from, to], { upTo: 1 }) !== from) {
    fail(`${name} does not come after ${from}, the commit in ${recordPath}.`);
  }
  mergeStep(upstream, from, to, `Merge upstream WebKit ${to.slice(0, 12)}`, to);
  console.log(`Merged upstream WebKit ${to}. Nothing was committed. Its commits to the engine:`);
  console.log(`  git -C ${upstream} log ${from}..${to} -- Source/JavaScriptCore Source/WTF Source/bmalloc`);
  report(upstream, from, to);
}

function applyCommits(clone: string, [from, to]: [string, string]): void {
  requireCommitted();
  mergeStep(clone, from, to, git(clone, ["log", "-1", "--format=%s", to]));
  console.log(`Applied ${from}..${to}. Nothing was committed.`);
  report(clone, from, to);
}

function applyUpstreamCommit(name: string): void {
  const commit = fetchUpstream(name);
  // `<commit>^` does not resolve where a shallow history ends.
  const parent = /^parent (\w+)$/m.exec(git(upstream, ["cat-file", "commit", commit]))?.[1];
  applyCommits(upstream, [fetchUpstream(parent ?? fail(`${name} has no parent.`)), commit]);
}

function printPatch(commits: string): void {
  const ends = endsOf(repo, commits).map(ourFiles) as [Files, Files];
  const changed = differing(...ends);
  if (changed.size === 0) fail(`${commits} changes nothing of WebKit's in ${jscTreePath}.`);
  const sides = ends.map(files => only(files, path => changed.has(path)));
  copyBlobs(repo, new Map(), ...sides);
  process.stdout.write(gitBytes(repo, ["diff-tree", "-p", "--binary", ...sides.map(files => treeOf(repo, files))]));
}

function importVersion(clone: string, name: string, onto: string | undefined): void {
  requireCommitted(versionPath);
  const from = commitOf(clone, baseVersion());
  const to = commitOf(clone, name);
  const version = name.startsWith("autobuild-") ? name : to;
  const isPreview = version.startsWith("autobuild-preview-");
  if (isPreview && !version.endsWith(`-${to.slice(0, 8)}`)) {
    fail(`${version} points at ${to}, not at the commit it was built from. Correct the tag in ${clone}: git tag -f`);
  }
  mergeStep(clone, from, to, `Update WebKit to ${version}`, onto === undefined ? undefined : fetchUpstream(onto));

  writeFileSync(join(repo, basePath), `${version}\n`);
  const preview = isPreview ? `"${to}"` : "undefined";
  const source = readFileSync(versionFile, "utf8");
  writeFileSync(versionFile, source.replace(versionPattern, version).replace(previewPattern, preview));
  git(repo, ["add", "--", basePath, versionPath]);
  console.log(`Imported ${version}. Once its release is published: bun run pin-webkit`);
  const newest = git(clone, [
    "rev-list",
    "-1",
    "--grep=^Canonical link: https://commits.webkit.org/",
    `${from}..${to}`,
  ]);
  if (newest !== "" && onto === undefined) {
    console.log(
      `${newest} is from upstream. Unless it is a cherry-pick, import again with --upstream=<what was merged>.`,
    );
  }
  report(clone, from, to);
}

function exportEdits(clone: string, branch: string): void {
  requireCommitted();
  const ours = ourFiles("HEAD");
  const pinned = commitOf(clone, baseVersion());
  const base = filesOf(clone, pinned, isTaken);
  if (differing(ours, base).size === 0) fail(`${jscTreePath} has no edits to export.`);

  copyBlobs(clone, base, ours);
  const input = git(repo, ["log", "-1", "--no-merges", "--format=%B", "--", jscTreePath]) + "\n";
  const commit = git(clone, ["commit-tree", "-p", pinned, treeWith(clone, pinned, base, ours)], { input });
  git(clone, ["branch", "--", branch, commit]);
  console.log(`${branch} is at ${commit} in ${clone}. Nothing was pushed.`);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { upstream: { type: "string" }, help: { type: "boolean" } },
});
const [command, first, second, ...more] = positionals;
if (values.help || !first || more.length > 0 || (values.upstream !== undefined && command !== "import")) fail(usage);
else if (command === "merge" && !second) mergeUpstream(first);
else if (command === "apply" && !second) applyUpstreamCommit(first);
else if (command === "apply" && second) applyCommits(resolve(first), endsOf(resolve(first), second));
else if (command === "patch" && !second) printPatch(first);
else if (command === "import" && second) importVersion(resolve(first), second, values.upstream);
else if (command === "export" && second) exportEdits(resolve(first), second);
else fail(usage);
