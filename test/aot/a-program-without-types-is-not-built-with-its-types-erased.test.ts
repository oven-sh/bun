// run-parallel.ts leaves the build with --aot-erase-types out where the compiler checks the types of no file: that build would write the bytes of the first again.
import { expect } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const typed = `interface Point { x: number; y: number }
export function sum(list: number[]): number {
  const points: Point[] = JSON.parse(JSON.stringify(list.map(x => ({ x, y: x }))));
  let total = 0;
  for (const point of points) total += point.x * point.y;
  return total;
}
`;
const calls = "console.log(sum([1, 2, 3.5]));\n";
const programs = {
  "tsconfig.json": "{}",
  // All that says a type outside TypeScript: comments under checkJs, declarations beside a file and in a package, data.
  "described/tsconfig.json": JSON.stringify({ compilerOptions: { allowJs: true, checkJs: true } }),
  "described/main.mjs": `// @ts-check
import half from "./half.cjs";
import { twice } from "@made-up/twice";
import data from "./data.json";
/** @param {{ x: number }[]} points */
const sum = points => points.reduce((total, point) => total + point.x, 0);
console.log(sum(JSON.parse(JSON.stringify(data))), half(3), twice(4));
`,
  "described/half.cjs": "module.exports = n => n / 2;\n",
  "described/half.d.cts": "declare function half(n: number): number;\nexport = half;\n",
  "described/data.json": '[{ "x": 1 }, { "x": 2.5 }]',
  "described/node_modules/@made-up/twice/package.json": '{ "main": "index.js", "types": "index.d.ts" }',
  "described/node_modules/@made-up/twice/index.js": "exports.twice = n => n * 2;\n",
  "described/node_modules/@made-up/twice/index.d.ts": "export function twice(n: number): number;\n",
  "not-checked/main.mjs": `import { sum } from "./sum.ts";\n${calls}`,
  "not-checked/sum.ts": `// @ts-nocheck\n${typed}`,
  "by-name/main.mjs": `import { sum } from "./sum.ts";\n${calls}`,
  "by-name/sum.ts": typed,
  "without-extension/main.mjs": `import { sum } from "./sum";\n${calls}`,
  "without-extension/sum": typed,
  "by-attribute/main.mjs": `import { sum } from "./sum.txt" with { type: "ts" };\n${calls}`,
  "by-attribute/sum.txt": typed,
  "in-a-package/main.mjs": `import { sum } from "@made-up/sum";\n${calls}`,
  "in-a-package/node_modules/@made-up/sum/package.json": '{ "main": "index.ts" }',
  "in-a-package/node_modules/@made-up/sum/index.ts": typed,
  "in-a-worker/main.mjs": `new Worker(new URL("./sum.ts", import.meta.url));\n`,
  "in-a-worker/sum.ts": typed + calls,
  "as-entry-point/main.mjs": "console.log(1);\n",
  "as-entry-point/sum.ts": typed + calls,
  "alone/plain.mjs": "console.log(1);\n",
  "alone/typed.ts": "console.log(1);\n",
  "alone/statistic.mjs": "// STATISTIC: SourceFilesChecked = 0\nconsole.log(1);\n",
  "alone/build-prints.mjs": "// Build prints: 0 x nothing\nconsole.log(1);\n",
  "alone/counts.mjs": "// COUNT: operations >= 0\nconsole.log(1);\n",
  "alone/grows.mjs": `// Sizes: 1 4 16\n// Passes: 1\n// Grows: linear
const turns = 3e6 * Number(process.env.SIZE ?? 1);
let told = 0;
for (let turn = 0; turn < turns; turn++) told = ((told ^ turn) + 1) | 0;
console.log(told);
`,
  "alone/under.mjs": "// Under: --aot-erase-types: for the test\nconsole.log(1);\n",
  "alone/todo-under.mjs": "// Todo under --aot-erase-types: it grows: for the test\nconsole.log(1);\n",
  "alone/no-build-under.mjs": "// No build under --aot-erase-types: for the test\nconsole.log(1);\n",
  "alone/runs-last.mjs":
    "// Runs by itself: for the test\n// Prints what the compiler saves: nothing, for the test\nconsole.log(1);\n",
  "alone/is-refused.mjs": "console.log(;\n",
  "alone/is-never-asked.mjs": "// Todo under --aot-testing=FailSpeculations:3: some day\nconsole.log(1);\n",
};

test.each<[string, number, string[]]>([
  ["described", 0, []],
  ["not-checked", 0, []],
  ["by-name", 1, []],
  ["without-extension", 1, []],
  ["by-attribute", 1, []],
  ["in-a-package", 1, []],
  ["in-a-worker", 1, []],
  ["as-entry-point", 1, ["./sum.ts"]],
])("%s: %d files are checked, and the bytes stay where it is none", async (name, checked, entryPoints) => {
  using folder = tempDir("no-types-to-erase", programs);
  const built = async (flag: string) => {
    const outfile = join(String(folder), flag.slice(2), "program.aot");
    const words = ["--compile", "--aot", "--no-compile-runtime", flag, "./main.mjs", ...entryPoints];
    const { stderr, exitCode } = await run(
      [bunExe(), "build", ...words, "--outfile", outfile],
      join(String(folder), name),
    );
    expect({ said: stderr.match(/^(?:error|warn).*$/gm), exitCode }).toEqual({ said: null, exitCode: 0 });
    return { stderr, hash: Bun.hash(await Bun.file(outfile).bytes()) };
  };
  const [counted, erased] = await Promise.all([built("--explain=statistics"), built("--aot-erase-types")]);
  expect({
    checked: Number(/^SourceFilesChecked (\d+)$/m.exec(counted.stderr)?.[1]),
    same: counted.hash === erased.hash,
  }).toEqual({ checked, same: checked === 0 });
});

async function driven(files: string[], ...words: string[]) {
  using folder = tempDir("no-types-to-erase", programs);
  const root = String(folder);
  const driver = join(import.meta.dir, "run-parallel.ts");
  const { stdout, stderr, exitCode } = await run(
    [bunExe(), driver, `--root=${root}`, "--jobs=4", "--one-guess-in=3", ...words, ...files.map(it => join(root, it))],
    root,
  );
  const named = (text: string) => text.replaceAll(root, "").replaceAll("\\", "/");
  const lines = stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line))
    .filter(({ state }) => state !== "compiling");
  const of = <T>(said: (line: any) => T) =>
    Object.fromEntries<T>(lines.map(line => [named(line.file ?? line.files[0]).slice(1), said(line)]));
  return { of, stderr: named(stderr), exitCode };
}
const erasedWay = ({ ways }: { ways: Record<string, string> }) => ways["under --aot-erase-types"];

test("the build is left out where no file is checked, and stderr counts what is made", async () => {
  const expected = {
    "alone/plain.mjs": "no types to erase",
    "alone/runs-last.mjs": "no types to erase",
    "alone/grows.mjs": "pass",
    "without-extension/main.mjs": "pass",
  };
  const { of, stderr, exitCode } = await driven(Object.keys(expected));
  expect({
    erased: of(erasedWay),
    lines: Object.values(of(({ state, way }) => `${way}: ${state}`)),
    builds: /^builds by way: (.*)$/m.exec(stderr)?.[1].split(" | ").sort() ?? stderr,
    notCompared: stderr.match(/^ {2}not compared: .*$/gm),
    exitCode,
  }).toEqual({
    erased: expected,
    lines: Array(4).fill("compiled: pass"),
    builds: [
      "compiled 4",
      "no types to erase in 2",
      "under --aot-erase-types 2",
      "under --aot-harden=proof-checks 4",
      "under --aot-testing=FailSpeculations:3 4",
    ],
    notCompared: [
      "  not compared: /alone/runs-last.mjs under --aot-testing=FailSpeculations:3",
      "  not compared: /alone/runs-last.mjs under --aot-harden=proof-checks",
    ],
    exitCode: 0,
  });
});

test("the build is made where nothing was counted, and under --under", async () => {
  const [uncounted, asked] = await Promise.all([
    driven(["alone/is-refused.mjs", "alone/is-never-asked.mjs"]),
    driven(["alone/plain.mjs"], "--under=--aot-erase-types"),
  ]);
  expect([uncounted, asked].map(({ of, exitCode }) => ({ erased: of(erasedWay), exitCode }))).toEqual([
    { erased: { "alone/is-refused.mjs": "fail", "alone/is-never-asked.mjs": "pass" }, exitCode: 1 },
    { erased: { "alone/plain.mjs": "pass" }, exitCode: 0 },
  ]);
});

test("--deal prices the build where it is made without asking", async () => {
  const builds = {
    "alone/plain.mjs": 3,
    "alone/no-build-under.mjs": 3,
    "alone/typed.ts": 4,
    "alone/statistic.mjs": 4,
    "alone/build-prints.mjs": 4,
    "alone/counts.mjs": 4,
    "alone/grows.mjs": 4,
    "alone/under.mjs": 4,
    "alone/todo-under.mjs": 4,
  };
  const [first, all] = await Promise.all([
    driven(["alone/plain.mjs"], "--deal", "--no-erased"),
    driven(Object.keys(builds), "--deal"),
  ]);
  const [one] = Object.values(first.of<number>(({ ms }) => ms));
  expect({
    builds: all.of(({ ms }) => ms / one),
    ends: [first, all].map(({ stderr, exitCode }) => ({ stderr, exitCode })),
  }).toEqual({ builds, ends: Array(2).fill({ stderr: "", exitCode: 0 }) });
});
