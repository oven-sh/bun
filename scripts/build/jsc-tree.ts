/**
 * vendor/jsc: the part of oven-sh/WebKit that Bun is built from, at WebKit's own paths. A hash of its content is
 * part of the engine's key (engine-cache.ts). scripts/jsc.ts moves changes between the two repositories.
 */

import { spawnSync } from "node:child_process";
import { createHash, hash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export const jscTreePath = "vendor/jsc";

const included = /^(Source\/(JavaScriptCore|WTF|bmalloc)\/|icu\/|build-icu\.ps1$)/;
const excluded = [
  /\.xcodeproj\//,
  /\/(\.gitignore|\.gitattributes|\.DS_Store)$|\/__pycache__\//,
  /^Source\/\w+\/(Configurations|SaferCPPExpectations)\//,
  /^Source\/JavaScriptCore\/(API\/(tests|glib)|Scripts\/tests|inspector\/scripts\/tests|testmem)\//,
  /^Source\/WTF\/benchmarks\//,
  /^Source\/bmalloc\/libpas\/(?!src\/libpas\/)/,
  /^Source\/bmalloc\/mimalloc\/(?!mimalloc\/(include\/|LICENSE$))/,
];

/** Whether a path of WebKit's repository is one of the engine's, all of which vendor/jsc has. */
export function isVendored(path: string): boolean {
  return included.test(path) && !excluded.some(pattern => pattern.test(path));
}

const tests = [
  /^JSTests\/(?!test262\/)/,
  /^LayoutTests\/(jsc-layout-tests\.yaml$|(js|resources|fast\/regex)\/)/,
  /^LayoutTests\/imported\/w3c\/web-platform-tests\/(wasm|resources)\//,
  /^PerformanceTests\/(SunSpider\/|ARES-6\/|JetStream\/cdjs\/|JetStream2\/(wasm\/|[^/]+$))/,
  /^Source\/ThirdParty\/gtest\/(include|src)\//,
  /^Tools\/(Scripts\/(?!libraries\/|webkitpy\/)|yarr-fuzz\/)/,
  /^Tools\/TestWebKitAPI\/([^/]+$|(generic|Helpers|Runner|Tests\/(WTF|JavaScriptCore))\/)/,
];

/** Whether it belongs to the engine's tests. vendor/jsc has only those that differ from upstream WebKit's. */
export function isTest(path: string): boolean {
  return tests.some(pattern => pattern.test(path)) && !/\/(\.gitattributes|\.DS_Store)$|\/__pycache__\//.test(path);
}

/** Where scripts/jsc-test.ts puts all of them together. */
export const jscTestsPath = "build/jsc-tests";

/** Whether a change to this file of Bun's repository has CI run them. */
export function affectsJscTests(path: string): boolean {
  return [
    /^vendor\/jsc\/(?!.*\.md$)/,
    /^src\/bti\.lds$/,
    /^scripts\/(build\/)?jsc-/,
    /^scripts\/build\/(engine-|(cmake|compile|flags|source|ci-images\/spec)\.ts$)/,
    /^scripts\/build\/deps\/(webkit\.ts$|icu\.ts$|fortify-headers\/|mach-exc\/)/,
  ].some(pattern => pattern.test(path));
}

/** Of paths and their git blob ids, so that what git already knows is hashed without reading it. */
function hashOfBlobs(blobs: Iterable<readonly [path: string, id: string]>): string {
  const lines = [...blobs].filter(([path]) => isVendored(path)).map(([path, id]) => `${path}\0${id}\n`);
  return hash("sha256", lines.sort().join("")).slice(0, 40);
}

function blobId(file: string): string {
  const bytes = readFileSync(file);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** What editors and merges leave behind, which should start no compile. */
const leftOver = /(^|\/)[.#]|(~|\.(sw.|orig|rej|bak|tmp))$/;

/** vendor/jsc as it is on disk. */
export function hashOfJscTree(repo: string): string {
  const tree = join(repo, jscTreePath);
  const args = ["ls-files", "-z", "-t", "--stage", "--modified", "--others", "--exclude-standard", "--", jscTreePath];
  const listed = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 });
  const blobs = new Map<string, string>();
  if (listed.status === 0 && listed.stdout !== "") {
    // `<tag> <mode> <id> <stage>\t<path>`. A file that differs from the index is listed again, with the tag C.
    // An untracked one is `? <path>`.
    for (const [, tag, id, inRepo] of listed.stdout.matchAll(/(\S) (?:\d+ (\w+) \d\t)?([^\0]+)\0/g)) {
      const path = inRepo!.slice(jscTreePath.length + 1);
      if (tag === "?" && (leftOver.test(path) || path.endsWith("/"))) continue;
      if (tag === "H" || (tag === "S" && !existsSync(join(tree, path)))) blobs.set(path, id!);
      else if (existsSync(join(tree, path))) blobs.set(path, blobId(join(tree, path)));
      else blobs.delete(path);
    }
  } else {
    // A source archive.
    for (const entry of readdirSync(tree, { recursive: true, withFileTypes: true })) {
      const file = join(entry.parentPath, entry.name);
      if (entry.isFile()) blobs.set(relative(tree, file).replaceAll("\\", "/"), blobId(file));
    }
  }
  return hashOfBlobs(blobs);
}
