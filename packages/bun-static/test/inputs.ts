// Tries the signatures of bench/signatures on files that they were not written for, under --check.
// bun test/inputs.ts <directory> <even | odd> [workload...]

import { $ } from "bun";
import { join, resolve } from "node:path";
import { workloads } from "../bench/workloads";

const MAX_FILES = 150;
const EXTENSIONS: Record<string, string> = {
  "micromark": "md",
  "diff": "md",
  "pako": "md",
  "yaml": "{yml,yaml}",
  "js-yaml": "{yml,yaml}",
  "lodash": "json",
  "parse5": "{html,svg,xml,md}",
  "fast-xml-parser": "{html,svg,xml}",
  "acorn": "{js,mjs}",
  "babel-parser": "{js,mjs}",
};
const [directory, half, ...names] = process.argv.slice(2);
if (half !== "even" && half !== "odd")
  throw new Error("usage: bun test/inputs.ts <directory> <even | odd> [workload...]");
const root = join(import.meta.dir, "..");
const cwd = join(root, "../../test/node_modules/.bun");

await Promise.all(
  workloads
    .filter(w => w.name in EXTENSIONS && (!names.length || names.includes(w.name)))
    .map(async w => {
      const exe = resolve(directory, w.name);
      await Bun.write(`${exe}.js`, w.source());
      await $`${process.execPath} ${root}/cli.ts ${exe}.js -o ${exe} --image --check --allow-traps --assume-env --signatures ${root}/bench/signatures/${w.name}.sig`.quiet();
      // By content, so that copies of a file are in the same half and count once.
      const files = new Map<number, string>();
      for (const path of new Bun.Glob(`**/*.${EXTENSIONS[w.name]}`).scanSync({ cwd, dot: true, absolute: true }))
        if (Bun.file(path).size < 100_000) files.set(Bun.hash.crc32(await Bun.file(path).bytes()), path);
      const chosen = [...files].filter(([hash]) => hash % 2 === +(half === "odd")).sort((a, b) => a[0] - b[0]);
      const results: [string, string][] = [];
      for (const [, path] of chosen.slice(0, MAX_FILES)) {
        const expected = await $`${process.execPath} ${exe}.js 1 ${path}`.env({}).nothrow().quiet();
        const actual = await $`${exe} 1 ${path}`.env({}).nothrow().quiet();
        const same = actual.exitCode === expected.exitCode && actual.text() === expected.text();
        const outcome = same
          ? actual.exitCode
            ? "both throw"
            : "same"
          : (/^fatal: .*/m.exec(`${actual.stderr}`)?.[0] ?? "WRONG");
        results.push([outcome, same ? "" : path.slice(cwd.length)]);
        if (!same) process.exitCode = 1;
      }
      for (const [outcome, list] of Map.groupBy(results, r => r[0]))
        console.log(w.name, list.length, outcome, list[0][1]);
    }),
);
