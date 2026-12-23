// Regenerates test/cli/format/astro/cases.json: the output of Prettier with prettier-plugin-astro for its inputs.
//
//   bun make-fixtures.ts <directory with node_modules/prettier and prettier-plugin-astro 1.1.2>
//
// A case without `prettier` makes the plugin throw.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

type Case = { name: string; options: Record<string, unknown>; input: string; prettier?: string };
const target = process.env.CASES ?? join(import.meta.dir, "../../astro/cases.json");
const cases: Case[] = JSON.parse(readFileSync(target, "utf8"));
const require = createRequire(resolve(process.argv[2]) + "/");
const prettier = require("prettier");
const plugin = require("prettier-plugin-astro");

for (const it of cases) {
  delete it.prettier;
  try {
    it.prettier = await prettier.format(it.input, { ...it.options, parser: "astro", plugins: [plugin] });
  } catch {}
}
writeFileSync(target, JSON.stringify(cases, null, 1) + "\n");
