#!/usr/bin/env bun
/**
 * Writes src/icu/data/package.bin from the data in ICU4C's release.
 *
 * Usage:
 *   bun scripts/pack-icu-data.ts          # writes the file
 *   bun scripts/pack-icu-data.ts --check  # fails if the file is not what would be written
 *
 * `BUN_ICU_SOURCES` names the archive if it has been downloaded.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkSha256, downloadWithRetry, extractTarGz, sha256OfFile } from "./build/download.ts";

// As in WebKit's icu/source.json.
const version = "79.1";
const sha256 = "06fa63ecb521048f8082f12ad988f6b678d90cbd88aafce24cbc94902b191d99";
const url = `https://github.com/unicode-org/icu/releases/download/release-${version}/icu4c-${version}-sources.tgz`;

const { check } = parseArgs({ options: { check: { type: "boolean" } } }).values;
const repo = resolve(import.meta.dirname, "..");
const file = "src/icu/data/package.bin";
const directory = mkdtempSync(join(tmpdir(), "icu-"));
process.on("exit", () => rmSync(directory, { recursive: true }));

const { BUN_ICU_SOURCES: archive = join(directory, "sources.tgz") } = process.env;
if (!process.env.BUN_ICU_SOURCES) await downloadWithRetry(url, archive, "icu");
checkSha256(archive, sha256);
await extractTarGz(archive, directory);

const data = join(directory, `source/data/in/icudt${parseInt(version)}l.dat`);
const { stdout: packed, exitCode } = Bun.spawnSync({
  cmd: ["cargo", "run", "--quiet", "--release", "-p", "bun_icu_pack"],
  cwd: repo,
  stdio: [Bun.file(data), "pipe", "inherit"],
});
if (exitCode !== 0) process.exit(1);
console.log(`${sha256OfFile(data)}  ICU's data\n${Bun.SHA256.hash(packed, "hex")}  ${file}`);

if (!check) {
  await Bun.write(resolve(repo, file), packed);
} else if (!packed.equals(await Bun.file(resolve(repo, file)).bytes())) {
  console.error(`${file} is not what the packer writes. Run: bun scripts/pack-icu-data.ts`);
  process.exit(1);
}
