/** The steps of engine-cache.ts, run in the build directory: `manifest`, `pack <archive>`, `unpack <archive> <url> <sha256>`. */

import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { downloadRetry, downloadWithRetry, extractTarGz, sha256OfFile } from "./download.ts";
import { unusableFile } from "./engine-store.ts";
import { describeError } from "./error.ts";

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

const ARCHIVES_KEPT = 4;

const [command, archive, url, archiveSha256] = process.argv.slice(2) as [string, string, string, string];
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

async function download(): Promise<void> {
  if (existsSync(archive) && sha256OfFile(archive) === archiveSha256)
    return utimesSync(archive, new Date(), new Date());
  console.log(`fetching ${url}`);
  mkdirSync(dirname(archive), { recursive: true });
  // Few attempts: compiling takes about as long as all of the usual ones.
  await downloadWithRetry(url, archive, { ...downloadRetry, attempts: 3 }, archiveSha256);
  const lastUsed = (path: string) => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const archives = readdirSync(dirname(archive))
    .filter(name => name.endsWith(".tar.gz"))
    .map(name => join(dirname(archive), name));
  for (const old of archives.sort((a, b) => lastUsed(b) - lastUsed(a)).slice(ARCHIVES_KEPT))
    rmSync(old, { force: true });
}

async function unpack(): Promise<void> {
  const staging = "engine-unpacked";
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging);
  await download();
  await extractTarGz(archive, staging, 0);
  const manifest = JSON.parse(readFileSync(join(staging, manifestName), "utf8")) as EngineManifest;
  if (manifest.key !== list.key) throw new Error(`${archive} has the key ${manifest.key}`);
  for (const path of list.compiledWith) {
    if (sha256(path) !== manifest.compiledWith[path]) {
      throw new Error(`${archive} was compiled with another ${path}`);
    }
  }
  for (const path of [...filesIn(staging), manifestName]) {
    // A header that is the same keeps its mtime, so Bun's C++ is not compiled again.
    if (existsSync(path) && sha256(path) === manifest.files[path]) continue;
    // Absolute: on Windows, bun throws EEXIST for ".".
    mkdirSync(dirname(resolve(path)), { recursive: true });
    renameSync(join(staging, path), path);
  }
  rmSync(staging, { recursive: true });
}

if (command === "manifest") {
  const manifest: EngineManifest = {
    key: list.key,
    files: hashes(filesIn(".")),
    compiledWith: hashes(list.compiledWith),
  };
  writeFileSync(manifestName, JSON.stringify(manifest, null, 1));
} else if (command === "pack") {
  // Relative: GNU tar takes a drive letter for a host.
  const partial = "engine.partial";
  execFileSync("tar", ["-czf", partial, "-T", "-"], { input: [manifestName, ...filesIn(".")].join("\n") });
  renameSync(partial, archive);
} else if (command === "unpack") {
  await unpack().catch(error => {
    writeFileSync(unusableFile, list.key);
    console.error(describeError(error));
    process.exitCode = 1;
  });
} else {
  throw new Error(`Unknown command: ${command}`);
}
