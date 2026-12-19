// Writes Prettier's and oxfmt's output for the inputs in `cases` next to them.
//
//   bun test/cli/format/own/sync.ts <directory with node_modules/prettier> <directory with node_modules/.bin/oxfmt>
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { collect } from "../bundle.ts";
import { render, rowsOf, type Options } from "../oxfmt/fixtures.ts";

const [prettierRoot, oxfmtRoot] = process.argv.slice(2);
if (!prettierRoot || !oxfmtRoot) {
  console.error("usage: bun sync.ts <directory with node_modules/prettier> <directory with node_modules/.bin/oxfmt>");
  process.exit(1);
}
const prettier = await import(resolve(prettierRoot, "node_modules/prettier/index.mjs"));
const oxfmt = resolve(oxfmtRoot, "node_modules/.bin/oxfmt");
// `bun fmt` prints what oxfmt 0.72.0 prints. In these it follows a later version, see README.md. A `.snap` is only
// written by the version that it is of.
const laterOxfmt: Record<string, string> = {
  "cases/calls/short-name-that-is-not-ascii.ts": "0.75.0",
  "cases/calls/short-regular-expression-that-is-not-ascii.ts": "0.75.0",
  "cases/jsdoc/type-that-is-not-ascii.js": "0.75.0",
  "cases/names/short-argument-that-is-wide.ts": "0.75.0",
};
const oxfmtVersion = /\d+\.\d+\.\d+/.exec(Bun.spawnSync([oxfmt, "--version"]).stdout.toString())?.[0];
const skipped: string[] = [];
const files = new Map<string, Uint8Array>();
collect(import.meta.dir, "cases", files, name => name.endsWith(".snap") || name.endsWith(".todo"));

for (const [path, bytes] of files) {
  if (!path.endsWith(".input")) continue;
  const name = path.slice(0, -".input".length);
  const [asPrettier, asOxfmt]: [Options, string][][] = [[], []];
  for (const options of rowsOf(name, files)) {
    const failure = (error: Error) => `<${error.name}>`;
    const printed = await prettier.format(Buffer.from(bytes).toString(), { ...options, filepath: name }).catch(failure);
    // Prettier doesn't support TOML, so only oxfmt's output is recorded.
    if (printed !== "<UndefinedParserError>") asPrettier.push([options, printed]);
    const directory = mkdtempSync(join(tmpdir(), "oxfmt-"));
    writeFileSync(join(directory, ".oxfmtrc.json"), JSON.stringify(options));
    const { stdout, exitCode } = Bun.spawnSync([oxfmt, `--stdin-filepath=${basename(name)}`], { cwd: directory, stdin: bytes });
    // If oxfmt rejects the input, only Prettier's output is recorded.
    if (exitCode === 0) asOxfmt.push([options, stdout.toString()]);
    rmSync(directory, { recursive: true });
  }
  writeFileSync(join(import.meta.dir, `${name}.prettier.snap`), render(asPrettier));
  // `.todo` means `bun fmt` doesn't print that yet, so it isn't compared.
  const snapshot = join(import.meta.dir, `${name}.snap`);
  if (asOxfmt.length === 0) continue;
  const wanted = laterOxfmt[name] ?? "0.72.0";
  if (oxfmtVersion !== wanted) skipped.push(`${name}.snap (oxfmt ${wanted})`);
  else writeFileSync(existsSync(`${snapshot}.todo`) ? `${snapshot}.todo` : snapshot, render(asOxfmt));
}
if (skipped.length > 0) console.log(`Not written by oxfmt ${oxfmtVersion}:\n${skipped.join("\n")}`);
