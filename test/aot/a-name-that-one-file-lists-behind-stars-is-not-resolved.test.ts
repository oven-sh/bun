// A name that one CommonJS file alone lists behind the stars of a barrel is found without asking every other file.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runtimeEnvironment } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./supported";

const programs: Record<string, Record<string, string>> = {
  "files of their own names": {
    ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}.cjs`, `exports.a${i} = globalThis.x ?? ${i};\n`])),
    "barrel.mjs": Array.from({ length: 30 }, (_, i) => `export * from "./f${i}.cjs";\n`).join(""),
  },
  "a chain of barrels": {
    ...Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [
        [`f${i}.cjs`, `exports.a${i} = globalThis.x ?? ${i};\n`],
        [
          i ? `b${i}.mjs` : "barrel.mjs",
          `export * from "./f${i}.cjs";\n${i < 19 ? `export * from "./b${i + 1}.mjs";\n` : ""}`,
        ],
      ]).flat(),
    ),
  },
  "names that others list too": {
    "one.cjs": `exports.both = globalThis.x ?? 1; exports.one = 1; exports.own = 1; exports.shown = 1; exports.default = 1;\n`,
    "two.cjs": `exports.both = globalThis.x ?? 2; exports.two = 2; exports.hidden = 2; exports.named = 2;\n`,
    "three.cjs": `module.exports = require("./two.cjs");\n`,
    "four.cjs": `module.exports = function four() {}; module.exports.four = 4; Object.defineProperty(module.exports, "still", { get: () => 5, enumerable: true });\n`,
    "five.cjs": `Object.assign(exports, require("./one.cjs"), { five: globalThis.x ?? 5 });\n`,
    "six.cjs": `exports.six = globalThis.x ?? 6; exports.ofRing = 6;\n`,
    "seven.cjs": `module.exports = globalThis.x ?? 7;\n`,
    "written.mjs": `export const shown = "written"; export let alone = globalThis.x ?? "alone";\n`,
    "ring.mjs": `export * from "./six.cjs"; export * from "./barrel.mjs"; export const ofRing = "ring";\n`,
    "named.mjs": `export { named } from "./two.cjs"; export * as whole from "./six.cjs";\n`,
    "barrel.mjs": `
      export * from "./one.cjs";
      export * from "./two.cjs";
      export * from "./three.cjs";
      export * from "./four.cjs";
      export * from "./five.cjs";
      export * from "./seven.cjs";
      export * from "./written.mjs";
      export * from "./ring.mjs";
      export * from "./named.mjs";
      export const own = "barrel";
    `,
  },
};

const main = `
  const names = await import("./barrel.mjs");
  for (const name of Object.keys(names)) console.log(name, typeof names[name], typeof names[name] === "object" ? Object.keys(names[name]).join() : String(names[name]));
  for (const name of ["both", "hidden", "default", "a3", "one", "six", "nothing"]) console.log(name, name in names, Object.hasOwn(names, name));
`;

test.concurrent.each([
  ["files of their own names", 30],
  ["a chain of barrels", 20],
  ["names that others list too", 4],
] as const)(
  "%s",
  async (name, fewest) => {
    using dir = tempDir("aot-names-of-one-file", { ...programs[name], "main.mjs": main });
    const cwd = String(dir);
    const executable = join(cwd, isWindows ? "x.exe" : "x");
    const built = await run([bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", executable], cwd, bunEnv);
    expect(built.exitCode).toBe(0);
    const counts = join(cwd, "counts");
    const { stdout, exitCode } = await run([executable], cwd, { ...bunEnv, [runtimeEnvironment.countsPath]: counts });
    const plain = await run([bunExe(), "main.mjs"], cwd, bunEnv);
    expect(stdout).toBe(plain.stdout);
    expect(exitCode).toBe(0);
    const line = readFileSync(counts, "utf8")
      .split("\n")
      .find(line => line.endsWith("\tcounter:NamesOfOneFileBehindStars"))!;
    expect(Number(line.split("\t")[0])).toBeGreaterThanOrEqual(fewest);
  },
);
