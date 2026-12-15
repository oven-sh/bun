/** The steps of engine-cache.ts, run in the build directory: `engine-cli.ts <manifest|pack|unpack> <archive>`. */

import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface EngineList {
  key: string;
  files: string[];
  directories: string[];
  /** What Bun's code generators write for the engine. The key cannot have these, so unpacking compares them. */
  compiledWith: string[];
}

/** The sha256 of each file. */
export interface EngineManifest {
  key: string;
  files: Record<string, string>;
  compiledWith: Record<string, string>;
}

const [command, archive] = process.argv.slice(2) as [string, string];
const manifestName = "engine-manifest.json";
const list = JSON.parse(readFileSync("engine-list.json", "utf8")) as EngineList;
const sha256 = (path: string) => hash("sha256", readFileSync(path));
const hashes = (paths: string[]) => Object.fromEntries(paths.map(path => [path, sha256(path)]));
const filesIn = (root: string) => [
  ...new Set([
    ...list.files,
    ...list.directories.flatMap(dir =>
      readdirSync(join(root, dir))
        .sort()
        .map(name => `${dir}/${name}`),
    ),
  ]),
];

if (command === "manifest") {
  const manifest: EngineManifest = {
    key: list.key,
    files: hashes(filesIn(".")),
    compiledWith: hashes(list.compiledWith),
  };
  writeFileSync(manifestName, JSON.stringify(manifest, null, 1));
} else if (command === "pack") {
  const partial = `${archive}.${process.pid}`;
  execFileSync("tar", ["-czf", partial, "-T", "-"], { input: [manifestName, ...filesIn(".")].join("\n") });
  renameSync(partial, archive);
} else if (command === "unpack") {
  const staging = "engine-unpacked";
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging);
  execFileSync("tar", ["-xzmf", archive, "-C", staging]);
  const manifest = JSON.parse(readFileSync(join(staging, manifestName), "utf8")) as EngineManifest;
  if (manifest.key !== list.key) throw new Error(`${archive} has the key ${manifest.key}`);
  for (const path of list.compiledWith) {
    if (sha256(path) !== manifest.compiledWith[path]) {
      throw new Error(`${archive} was compiled with another ${path}. Build without --engine-cache.`);
    }
  }
  for (const path of [...filesIn(staging), manifestName]) {
    // A header that is the same keeps its mtime, so Bun's C++ is not compiled again.
    if (existsSync(path) && sha256(path) === manifest.files[path]) continue;
    mkdirSync(dirname(path), { recursive: true });
    renameSync(join(staging, path), path);
  }
  rmSync(staging, { recursive: true });
} else {
  throw new Error(`Unknown command: ${command}`);
}
