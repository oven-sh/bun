// Which file of a load is running is asked at each require() of an ES module. Files that have ended are not looked at again.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runtimeEnvironment } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./supported";

function wrapped(count: number) {
  const files: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    files[`f${i}.cjs`] = `exports.f = require("./g${i}.mjs").g;\n`;
    files[`g${i}.mjs`] = `export const g = ${i};\n`;
  }
  const numbers = Array.from({ length: count }, (_, i) => i);
  files["main.mjs"] =
    numbers.map(i => `import f${i} from "./f${i}.cjs";\n`).join("") +
    `console.log(${numbers.map(i => `f${i}.f`).join(" + ")});\n`;
  return files;
}

const again = {
  "a.cjs": `
    globalThis.runs = (globalThis.runs ?? 0) + 1;
    exports.run = globalThis.runs;
    exports.seen = globalThis.runs > 1 ? Object.keys(require("./cycle.mjs")).join() : "first";
    exports.last = true;
  `,
  "b.cjs": `exports.b = require("./plain.mjs").plain;\n`,
  "c.cjs": `
    delete require.cache[require.resolve("./a.cjs")];
    const a = require("./a.cjs");
    exports.c = a.run + " " + a.seen + " " + require("./plain.mjs").plain;
  `,
  "d.cjs": `
    exports.d = "before";
    const { cycle } = require("./around.mjs");
    exports.d = "after " + cycle;
  `,
  "e.cjs": `try { require("./throws.cjs"); } catch (error) { exports.e = error.message + " " + require("./plain.mjs").plain; }\n`,
  "throws.cjs": `require("./plain.mjs"); throw new Error("thrown");\n`,
  "plain.mjs": `export const plain = "plain";\n`,
  "cycle.mjs": `import a from "./a.cjs";\nexport const ofA = () => a;\n`,
  "around.mjs": `import { inner } from "./inner.mjs";\nexport const cycle = inner;\n`,
  "inner.mjs": `export const inner = "inner";\n`,
  "main.mjs": `
    import a from "./a.cjs";
    import b from "./b.cjs";
    import c from "./c.cjs";
    import d from "./d.cjs";
    import e from "./e.cjs";
    console.log(a.run, a.seen, b.b, c.c, d.d, e.e, globalThis.runs);
  `,
};

async function compiled(files: Record<string, string>) {
  using dir = tempDir("aot-running-files", files);
  const cwd = String(dir);
  const executable = join(cwd, isWindows ? "x.exe" : "x");
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", executable], cwd, bunEnv);
  expect(built.exitCode).toBe(0);
  const counts = join(cwd, "counts");
  const { stdout, exitCode } = await run([executable], cwd, { ...bunEnv, [runtimeEnvironment.countsPath]: counts });
  const line = readFileSync(counts, "utf8")
    .split("\n")
    .find(line => line.endsWith("\tsought:RequestsScannedForRunningFiles"))!;
  const plainExecutable = join(cwd, isWindows ? "plain.exe" : "plain");
  const plainBuilt = await run([bunExe(), "build", "--compile", "main.mjs", "--outfile", plainExecutable], cwd, bunEnv);
  expect(plainBuilt.exitCode).toBe(0);
  const plain = await run([plainExecutable], cwd, bunEnv);
  return { stdout, exitCode, plain: plain.stdout, sought: Number(line.split("\t")[0]) };
}

test.concurrent("a require() looks at as many files in a larger program", async () => {
  const sizes = [50, 200];
  const [small, large] = await Promise.all(
    sizes.map(async size => {
      const { stdout, exitCode, sought } = await compiled(wrapped(size));
      expect({ stdout, exitCode }).toEqual({ stdout: `${(size * (size - 1)) / 2}\n`, exitCode: 0 });
      return sought / size;
    }),
  );
  expect(small).toBeGreaterThan(0);
  expect(large).toBeLessThanOrEqual(1.5 * small);
});

test.concurrent(
  "files that require modules, throw and take one another out of the cache while their program loads",
  async () => {
    const { stdout, exitCode, plain } = await compiled(again);
    expect({ stdout, exitCode }).toEqual({ stdout: plain, exitCode: 0 });
  },
);
