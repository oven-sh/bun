// `bun test --aot` is there to say whether the executable works, so it has to run the executable's code. Each program here is built twice: as an
// executable, and as a test file that imports it. The compiler's map lists every function it made: where it is written, its name, which form of it
// (typed, generic ..) and how many bytes. The two lists of the program's own files have to be the same.
//
// What may differ, and why, is one table: docs/compiler/debugging.mdx, "What differs from an executable".
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { buildEnvironment } from "./harness/flags";
import { describe, test } from "./supported";

// supported.ts sets the limit for the first file of a process alone.
raiseDefaultTimeout(120_000);

const lib = `
export const LIMIT = 4;
export function add(a: number, b: number): number { return (a + b) | 0; }
export class Point {
  constructor(public x: number, public y: number) {}
  length(): number { return Math.sqrt(this.x * this.x + this.y * this.y); }
}
`;

type Program = {
  files: Record<string, string>;
  /** In the place of a test file that only imports main.ts. */
  testFile?: string;
  /** The files that the test file asks to be compiled in another way. The others have to be the executable's. */
  opened?: string[];
  /** The row "All of Bun's own JavaScript that such a file could reach is compiled in": `file:position name form` of a function, and the operations that it has more in the test run. Nothing else of it may differ. */
  moreInTestRun?: Record<string, string[]>;
  /**
   * What differs, with its count: it stands in the name of the case. That both ways are built stays a case of its own, which also holds the count: a mark does not see a number
   * grow worse.
   */
  differsToday?: string;
  unitsThatDifferToday?: number;
};

const programs: Record<string, Program> = {
  "one file that imports and exports nothing": {
    files: {
      "main.ts": `
function add(a: number, b: number): number { return (a + b) | 0; }
class Point {
  constructor(public x: number, public y: number) {}
  length(): number { return Math.sqrt(this.x * this.x + this.y * this.y); }
}
function sum(n: number): number { let total = 0; for (let i = 0; i < n; i++) total = add(total, i); return total; }
const counters = [1, 2, 3].map(step => { let count = 0; return () => (count += step); });
console.log(sum(Number(process.argv.length) + 1000), new Point(3, 4).length(), counters.map(next => next() + next()).join());
`,
    },
  },
  "calls, a class and a constant of another file": {
    files: {
      "lib.ts": lib,
      "main.ts": `
import { add, Point, LIMIT } from "./lib.ts";
export function sum(n: number): number { let total = 0; for (let i = 0; i < n; i++) total = add(total, i); return total; }
export function far(n: number): number { return new Point(n, LIMIT).length(); }
console.log(sum(1000), far(3));
`,
    },
    differsToday:
      "2 units of the executable for 1 of the test run: the test run copies far() into the body of main.ts and keeps no body of it",
    unitsThatDifferToday: 2,
  },
  "a namespace object that goes somewhere, and no spy that could take it": {
    files: {
      "lib.ts": lib,
      "again.ts": `export * as lib from "./lib.ts";`,
      "main.ts": `
import * as whole from "./lib.ts";
import { lib } from "./again.ts";
export function sum(n: number): number { let total = 0; for (let i = 0; i < n; i++) total = whole.add(total, i); return total; }
export function far(n: number): number { return new lib.Point(n, lib.LIMIT).length(); }
const late = await import("./lib.ts");
console.log(sum(1000), far(3), Object.keys(whole).join(), [lib, late].length);
`,
    },
    // A built-in is read for the first time behind the \`await\`.
    // In a test run lib.ts is listed in require.cache, where it may be found before LIMIT has its value.
    moreInTestRun: {
      "main.ts:0  CoroutineBody": ["InitializeBuiltin Closed"],
      "main.ts:199 far Body": ["CheckInitialized Open", "GetModuleVariable Open", "Unbox Open"],
    },
  },
  "a namespace object that goes somewhere, and a spy on some object under a name that nothing exports": {
    files: {
      "lib.ts": lib,
      "again.ts": `export * as lib from "./lib.ts";`,
      "main.ts": `
import * as whole from "./lib.ts";
import { lib } from "./again.ts";
export function sum(n: number): number { let total = 0; for (let i = 0; i < n; i++) total = whole.add(total, i); return total; }
export function far(n: number): number { return new lib.Point(n, lib.LIMIT).length(); }
const late = await import("./lib.ts");
console.log(sum(1000), far(3), Object.keys(whole).join(), [lib, late].length);
`,
    },
    moreInTestRun: {
      "main.ts:0  CoroutineBody": ["InitializeBuiltin Closed"],
      "main.ts:199 far Body": ["CheckInitialized Open", "GetModuleVariable Open", "Unbox Open"],
    },
    testFile: `
import { expect, spyOn, test } from "bun:test";
import "./main.ts";
test("spies", () => {
  const doors = [{ open() { return 1; } }];
  const spy = spyOn(doors[0], "open").mockReturnValue(2);
  expect(doors[0].open()).toBe(2);
  spy.mockRestore();
});
`,
  },
  "a package that defines toString on the prototype of what it is handed": {
    files: {
      "node_modules/failures/package.json": `{ "name": "failures", "version": "1.0.0", "type": "module", "main": "index.js" }`,
      "node_modules/failures/index.js": `
const done = new WeakSet([Object.prototype, Error.prototype]);
export function describe(failure) {
  const proto = Object.getPrototypeOf(failure);
  if (done.has(proto)) return failure;
  done.add(proto);
  Object.defineProperty(proto, "toString", { configurable: true, value() { return "failure: " + this.message; } });
  return failure;
}
`,
      "main.ts": `
import { describe } from "failures";
class Failure { constructor(public message: string) {} }
function join(parts: unknown[]): string { let text = ""; for (const part of parts) text += String(part) + \`\${part}\`; return text; }
console.log(join([describe(new Failure("one")), {}, [1, 2], () => 3, 4]));
`,
    },
  },
  // `Symbol`, `Object`, `Array` and `Map` are looked up in a test run. What hangs below them is what the executable has: a key of a layout, a constant.
  "what hangs below a built-in that a test may replace": {
    files: {
      "main.ts": `
class Row {
  constructor(public cells: number[]) {}
  *[Symbol.iterator]() { yield* this.cells; }
  get [Symbol.toStringTag]() { return "Row"; }
}
function own(o: object, key: string): boolean { return Object.prototype.hasOwnProperty.call(o, key); }
function rest(...all: number[]): number[] { return Array.prototype.slice.call(all, 1); }
console.log([...new Row([1, 2, 3])].join(), String(new Row([])), own({ a: 1 }, "a"), rest(1, 2, 3).join(), Object.getPrototypeOf(new Map()) === Map.prototype);
`,
    },
    // `Map.prototype` is read behind calls that run the program's own code.
    moreInTestRun: { "main.ts:0  Body": ["InitializeBuiltin Closed"] },
  },
  "CommonJS files that require each other": {
    files: {
      "shapes.cjs": `
exports.area = function area(width, height) { return width * height; };
exports.Box = class Box { constructor(side) { this.side = side; } volume() { return exports.area(this.side, this.side) * this.side; } };
`,
      "sums.cjs": `
const { area } = require("./shapes.cjs");
module.exports = function total(sides) { let sum = 0; for (const side of sides) sum += area(side, side); return sum; };
`,
      "main.ts": `
const shapes = require("./shapes.cjs");
const total = require("./sums.cjs");
console.log(total([1, 2, 3]), new shapes.Box(2).volume(), (await import("./sums.cjs")).default([4]));
`,
    },
    differsToday:
      "3 units differ: the bodies of shapes.cjs and sums.cjs, of 217 and 196 bytes on Linux x64 where the test run has 195 and 189, which none may, and total()",
    // total() checks that `area` has its value. Code that a test loads from disk finds sums.cjs half done in require.cache while it requires shapes.cjs, so
    // a test run proves nothing of the variables of a CommonJS file that requires others and that another file names. An executable does.
    unitsThatDifferToday: 3,
  },
  "a test takes one file out of require.cache, and the others are not touched": {
    files: {
      "lib.ts": lib,
      "counter.ts": `export let loads = ((globalThis as any).loads = ((globalThis as any).loads ?? 0) + 1);\nexport function twice(n: number): number { return n * 2; }`,
      "uses-counter.ts": `import { twice } from "./counter.ts";\nexport function four(n: number): number { return twice(twice(n)); }`,
      "main.ts": `
import { add, Point, LIMIT } from "./lib.ts";
export function sum(n: number): number { let total = 0; for (let i = 0; i < n; i++) total = add(total, i); return total; }
export function far(n: number): number { return new Point(n, LIMIT).length(); }
const late = await import("./lib.ts");
console.log(sum(1000), far(3), late.add(1, 2), Object.keys(late).length, (await import("./uses-counter.ts")).four(1));
`,
    },
    testFile: `
import { expect, test } from "bun:test";
import "./main.ts";
test("loads again", async () => {
  delete require.cache[require.resolve("./counter.ts")];
  expect((await import("./counter.ts")).loads).toBe(2);
});
`,
    // Whatever imports a file that loads again may be bound to the new instance. It loads again too, from disk, and may ask lib.ts for any
    // export: `Object.keys(late)` asks for them all in the executable.
    opened: ["counter.ts", "uses-counter.ts", "main.ts"],
  },
  "a function of one of Bun's own modules": {
    files: {
      "main.ts": `
import { basename, join } from "node:path";
function name(folder: string, file: string): string { return basename(join(folder, file), ".ts"); }
console.log(name("a/b", "c.ts"), name("d", "e.ts"));
`,
    },
  },
};

/** `position name form bytes` of each function of the program's own files. Of a function in `byOperations`: `position name form` and each of its operations, `name form`, in the place of its bytes. */
function ownFunctions(mapPath: string, files: string[], byOperations: string[]): string[] {
  const rows = readFileSync(mapPath, "latin1")
    .split("\n")
    .map(row => row.split("\t"));
  return rows
    .flatMap((columns, at) => {
      const file = columns[0] === "F" && files.find(name => (columns[10] ?? "").endsWith("/" + name));
      if (!file) return [];
      const name = `${file}:${columns[11]} ${columns[7]} ${columns[8]}`;
      if (!byOperations.includes(name)) return [`${name} ${columns[3]}`];
      const words = rows[at + 1]?.[0] === "FO" ? rows[at + 1].slice(1) : [];
      const operations = Array.from({ length: words.length / 3 }, (_, i) => words.slice(3 * i, 3 * i + 3));
      return operations.flatMap(([operation, form, count]) =>
        Array<string>(Number(count)).fill(`${name}: ${operation} ${form}`),
      );
    })
    .sort();
}

// The map is written on every platform. The forms are the same there, the bytes are not worth a second look.
describe.skipIf(isWindows)("compile/aot/a-test-run-compiles-what-an-executable-compiles", () => {
  for (const [title, program] of Object.entries(programs)) {
    const { files, testFile, opened = [], moreInTestRun = {}, differsToday, unitsThatDifferToday = 0 } = program;
    let built: Promise<{ executable: string[]; testRun: string[] }> | undefined;
    const buildBothWays = async () => {
      const folder = String(
        tempDir("aot-both-ways", {
          ...files,
          "entry.ts": `import "./main.ts";\n`,
          "entry.test.ts":
            testFile ?? `import { test } from "bun:test";\nimport "./main.ts";\ntest("runs", () => {});\n`,
        }),
      );
      const build = async (map: string, ...command: string[]) => {
        const env = { ...bunEnv, [buildEnvironment.mapFilePath]: join(folder, map) };
        await using child = Bun.spawn({
          cmd: [bunExe(), ...command],
          cwd: folder,
          env,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [out, err, exitCode] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
        expect({ out, err, exitCode }).toEqual({ out: expect.any(String), err: expect.any(String), exitCode: 0 });
        const compared = Object.keys(files).filter(file => !opened.includes(file));
        return ownFunctions(join(folder, map), compared, Object.keys(moreInTestRun));
      };
      const executable = await build(
        "executable.map",
        "build",
        "--compile",
        "--aot",
        "./entry.ts",
        "--outfile",
        "program",
      );
      const testRun = await build("test-run.map", "test", "--aot", "./entry.test.ts");
      expect(executable).not.toBeEmpty();
      return { executable, testRun };
    };
    if (differsToday)
      test(`${title}: both ways are built, and no more than ${unitsThatDifferToday} units differ`, async () => {
        const { executable, testRun } = await (built ??= buildBothWays());
        expect(executable.filter(it => !testRun.includes(it)).length).toBeLessThanOrEqual(unitsThatDifferToday);
        expect(testRun.filter(it => !executable.includes(it)).length).toBeLessThanOrEqual(unitsThatDifferToday);
      });
    // `failing`: it turns red the day the two agree. Then take the reason out.
    (differsToday ? test.failing : test)(differsToday ? `${title}: ${differsToday}` : title, async () => {
      const { executable, testRun } = await (built ??= buildBothWays());
      // A file that loads again comes from disk, so the loader of the run time has to find the others: each has a few bytes more for that.
      if (opened.length) expect(executable.filter(it => !testRun.includes(it))).toEqual([]);
      else {
        const more = Object.entries(moreInTestRun).flatMap(([name, operations]) =>
          operations.map(it => `${name}: ${it}`),
        );
        expect(testRun).toEqual([...executable, ...more].sort());
      }
    });
  }
});
