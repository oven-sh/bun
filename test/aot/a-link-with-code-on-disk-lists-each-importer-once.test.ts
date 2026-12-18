import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runtimeEnvironment } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./measures";

// A module on disk imports compiled modules that all import one library, in which each tenth module imports an export of node:fs that is made when it is first read.
// Where the link of each compiled module listed the library's modules again, the list grew with the product of the two numbers.
const sizes = [
  { importing: 100, library: 1000 },
  { importing: 400, library: 1000 },
  { importing: 100, library: 4000 },
  { importing: 400, library: 4000 },
];

function project(importing: number, library: number) {
  const files: Record<string, string> = {
    "main.mjs":
      `if (process.env.NEVER) {\n${Array.from({ length: importing }, (_, i) => `await import("./c${i}.mjs");\n`).join("")}}\n` +
      `await import("./root.mjs");\n`,
    "root.mjs": `import "./on-disk.mjs"; import { count } from "./library.mjs"; console.log("library", count());\n`,
    "on-disk.mjs": Array.from({ length: importing }, (_, i) => `import "./c${i}.mjs";\n`).join(""),
    "library.mjs":
      `import { seen } from "./seen.mjs";\nexport const count = () => seen.size;\n` +
      Array.from({ length: library / 50 }, (_, i) => `import "./l${i * 50}.mjs";\n`).join(""),
    "seen.mjs": `export const seen = new Set();\n`,
  };
  for (let i = 0; i < importing; i++)
    files[`c${i}.mjs`] = `import { count } from "./library.mjs"; import "./root.mjs"; export const c${i} = count;\n`;
  for (let i = 0; i < library; i++) {
    const next = (i + 1) % 50 ? `import "./l${i + 1}.mjs";\n` : "";
    const lazy = i % 10 ? "" : `import { ReadStream } from "node:fs"; seen.add(ReadStream);\n`;
    files[`l${i}.mjs`] = `import { seen } from "./seen.mjs";\n${next}${lazy}seen.add(${i});\n`;
  }
  return files;
}

const listed = new Map<string, number>();

test.concurrent.each(sizes)("$importing modules that import a library of $library", async ({ importing, library }) => {
  using dir = tempDir("aot-link-lists-importers-once", project(importing, library));
  const cwd = String(dir);
  const flags = ["--compile", "--aot", "--compile-in-place", "--aot-allow-code-from-disk", "--external", "./on-disk*"];
  const built = await run([bunExe(), "build", ...flags, "main.mjs", "--outfile", "compiled.exe"], cwd, bunEnv);
  expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const { stdout, exitCode } = await run([join(cwd, "compiled.exe")], cwd, {
    ...bunEnv,
    [runtimeEnvironment.countsPath]: join(cwd, "counts-%p"),
  });
  expect({ stdout, exitCode }).toEqual({ stdout: `library ${library + 1}\n`, exitCode: 0 });
  const lines = readdirSync(cwd)
    .filter(name => name.startsWith("counts-"))
    .flatMap(name => readFileSync(join(cwd, name), "utf8").split("\n"))
    .filter(line => line.endsWith("\tsought:ImportersListedForLinks"));
  expect(lines.length).toBeGreaterThan(0);
  listed.set(
    `${importing} ${library}`,
    lines.reduce((sum, line) => sum + Number(line.split("\t")[0]), 0),
  );
});

test("the list is no longer than the modules of the graph", () => {
  const found = sizes.map(({ importing, library }) => {
    const length = listed.get(`${importing} ${library}`)!;
    return {
      importing,
      library,
      listsLazyImporters: length >= library / 10,
      listsEachOnce: length <= importing + library + 5,
    };
  });
  expect(found).toEqual(sizes.map(size => ({ ...size, listsLazyImporters: true, listsEachOnce: true })));
});
