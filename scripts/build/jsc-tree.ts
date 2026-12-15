/**
 * vendor/jsc: the part of oven-sh/WebKit that Bun is built from, at WebKit's own paths. A hash of its content decides
 * whether a build links the prebuilt or compiles it. scripts/jsc.ts moves changes between the two repositories.
 */

import { spawnSync } from "node:child_process";
import { createHash, hash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export const jscTreePath = "vendor/jsc";
/** `<WEBKIT_VERSION> <hash of the vendored part of that version>`. Written by `bun run jsc:import`. */
export const jscPinPath = "scripts/build/deps/webkit.tree";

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

/** Whether a path of WebKit's repository is one that vendor/jsc has. */
export function isVendored(path: string): boolean {
  return included.test(path) && !excluded.some(pattern => pattern.test(path));
}

/** Of paths and their git blob ids, so that a commit of WebKit is hashed without reading its files. */
export function hashOfBlobs(blobs: Iterable<readonly [path: string, id: string]>): string {
  const lines = [...blobs].filter(([path]) => isVendored(path)).map(([path, id]) => `${path}\0${id}\n`);
  return hash("sha256", lines.sort().join("")).slice(0, 40);
}

function blobId(file: string): string {
  const bytes = readFileSync(file);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** vendor/jsc as it is on disk. A new file counts once git knows it, so an editor's swap file starts no compile. */
export function hashOfJscTree(repo: string): string {
  const tree = join(repo, jscTreePath);
  const args = ["ls-files", "-z", "-t", "--stage", "--modified", "--", jscTreePath];
  const listed = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 });
  const blobs = new Map<string, string>();
  if (listed.status === 0 && listed.stdout !== "") {
    // `<tag> <mode> <id> <stage>\t<path>`. A file that differs from the index is listed again, with the tag C.
    for (const [, tag, id, inRepo] of listed.stdout.matchAll(/(\S) \d+ (\w+) \d\t([^\0]+)\0/g)) {
      const path = inRepo!.slice(jscTreePath.length + 1);
      if (tag === "H" || tag === "S") blobs.set(path, id!);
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

export function readJscPin(repo: string): { version: string; hash: string } {
  const pin = /^(\S+) ([0-9a-f]{40})\s*$/.exec(readFileSync(join(repo, jscPinPath), "utf8"));
  if (pin === null) throw new Error(`${jscPinPath} is not one line of "<version> <hash>"`);
  return { version: pin[1]!, hash: pin[2]! };
}

/** The hash of vendor/jsc, unless it is what the prebuilt was compiled from or a sparse checkout leaves it out. */
export function editedJscHash(repo: string): string | undefined {
  if (!existsSync(join(repo, jscTreePath))) return undefined;
  const current = hashOfJscTree(repo);
  return current === readJscPin(repo).hash ? undefined : current;
}
