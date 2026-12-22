import { expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";

// Transpiling this takes longer than loading every other file here.
const long = Array.from({ length: 6000 }, (_, i) => `function f${i}(a, b) { return a * ${i} + b; }`).join("\n");
const says = (name: string) => `console.log("${name}"); exports.value = "${name}";\n`;

// A compiled file that queues a job while it loads, as express does. What stands behind it is left to the module loader.
const library = `exports.ready = Promise.resolve().then(() => {});\n`;

// The files `onDisk` aren't compiled. Each of them is the long one once.
const programs: [title: string, files: Record<string, string>, onDisk: string[]][] = [
  [
    "of two modules",
    {
      "main.mjs": `import "./first.mjs"; import "./second.mjs"; console.log("main");`,
      "first.mjs": `import "./library.cjs"; import "./a.cjs";`,
      "second.mjs": `import "./between.mjs";`,
      "between.mjs": `import "./b.cjs";`,
      "library.cjs": library,
      "a.cjs": says("a"),
      "b.cjs": says("b"),
    },
    ["a.cjs", "b.cjs"],
  ],
  [
    "of a module and the one that imports it",
    {
      "main.mjs": `import "./library.cjs"; import "./module.mjs"; import "./b.cjs"; console.log("main");`,
      "module.mjs": `import "./a.cjs";`,
      "library.cjs": library,
      "a.cjs": says("a"),
      "b.cjs": says("b"),
    },
    ["a.cjs", "b.cjs"],
  ],
  [
    "of two modules that files on disk import",
    {
      "main.mjs": `import "./first.mjs"; import "./second.mjs"; console.log("main"); globalThis.never && import("./all.mjs");`,
      "all.mjs": `import "./below-first.mjs"; import "./below-second.mjs";`,
      "first.mjs": `import "./below-first.mjs";\n`,
      "second.mjs": `import "./below-second.mjs";\n`,
      "below-first.mjs": `import "./a.cjs";`,
      "below-second.mjs": `import "./b.cjs";`,
      "a.cjs": says("a"),
      "b.cjs": says("b"),
    },
    ["first.mjs", "second.mjs", "a.cjs", "b.cjs"],
  ],
];

async function runWithLongFile(files: Record<string, string>, onDisk: string[], longFile: string) {
  using dir = tempDir("aot-order-of-files-on-disk", { ...files, [longFile]: files[longFile] + long });
  const cwd = String(dir);
  const program = join(cwd, isWindows ? "program.exe" : "program");
  const flags = ["--compile", "--aot", "--compile-in-place", "--aot-allow-code-from-disk"];
  const external = onDisk.flatMap(file => ["--external", "./" + file]);
  const build = [bunExe(), "build", ...flags, ...external, "./main.mjs", "--outfile", program];
  const built = await run(build, cwd, bunEnv);
  expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const { stdout, stderr, exitCode } = await run([program], cwd, { ...bunEnv, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout.trim().split("\n").join(" ");
}

test.concurrent.each(programs)(
  "CommonJS files on disk run in the same order, whichever is transpiled last: the imports %s",
  async (_, files, onDisk) => {
    const printed = await Promise.all(onDisk.map(file => runWithLongFile(files, onDisk, file)));
    expect(printed[0].split(" ").sort()).toEqual(["a", "b", "main"]);
    expect(printed).toEqual(onDisk.map(() => printed[0]));
  },
);
