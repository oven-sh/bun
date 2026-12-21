// Several threads that need the same type at about the same time must not all work it out.
import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { measureCommand, workRatio } from "../../aot/analysis-scaling/measure-check";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
  },
});

async function check(files: Record<string, string>, threads: number) {
  using dir = tempDir("check-work-of-several-threads", { "tsconfig.json": tsconfig, ...files });
  await using proc = spawn({
    cmd: [bunExe(), "check", `--threads=${threads}`],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    timeout: longLimit,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  const errors = stdout.split("\n").filter(line => line.includes("error TS"));
  return { errors: errors.sort(), exitCode, milliseconds: Number(proc.resourceUsage()!.cpuTime.total) / 1000 };
}

// A call has the type of a union of all that the function returns, each member compared with the others.
const returning = (name: string, count: number) => {
  const returns = Array.from(
    { length: count },
    (_, i) => `  if (n === ${i}) return { name: "n${i}", size: n, next: { ${name}${i}: ${i} } };`,
  );
  return `export function ${name}(n: number) {\n${returns.join("\n")}\n  return null;\n}\n`;
};
const callers = Object.fromEntries(
  Array.from({ length: 16 }, (_, i) => [
    `caller${i + 10}.ts`,
    `import { costly } from "./costly";\nexport const name: number | undefined = costly(${i})?.name;\n`,
  ]),
);

// Without it, 16 threads took 30 times the processor time of one. With it they take twice as much.
test.each([
  ["", returning("costly", 400), {}],
  // The check of the file itself gets to the function after one of the callers, whose last statement is the call.
  [", first in one of them", `${returning("before", 200)}${returning("costly", 600)}`, {}],
  [", beside an unchecked file", returning("costly", 400), { "unchecked.ts": "// @ts-nocheck\nexport {};\n" }],
])(
  "16 threads work out the type of a function that 16 files call about as often as one%s",
  async (_, costly, others) => {
    const files = { "costly.ts": costly, ...callers, ...others };
    const one = await check(files, 1);
    expect({ errors: one.errors, exitCode: one.exitCode }).toEqual({
      errors: Object.keys(callers).map(file =>
        expect.stringContaining(
          `${file}(2,14): error TS2322: Type 'string | undefined' is not assignable to type 'number`,
        ),
      ),
      exitCode: 1,
    });
    const several = () => check(files, 16);
    let many = await several();
    // A run on the slow cores of a processor that has two kinds takes more of it.
    for (let run = 1; run < 4 && many.milliseconds / one.milliseconds >= 5; run++) many = await several();
    expect(many.errors).toEqual(one.errors);
    expect(many.milliseconds / one.milliseconds).toBeLessThan(5);
  },
);

test.concurrent.each([
  ["string[] | Own[]", "map(it => it)"],
  ["Promise<string> | Promise<Own>", "then(it => it)"],
  ["Box<string> | Box<Own>", "zip(1)"],
])("files that call a generic method of %s are checked once", async (type, call) => {
  const file = `interface Own { own: 1 }
export function f(list: number[], union: ${type}) {
${Array.from({ length: 30 }, (_, i) => `  list.map(it => it + ${i});`).join("\n")}
  union.${call};
}`;
  await expectToBeCheckedOnce(file);
});

// With a global declaration in it, the check of any earlier file may get to a file.
test.concurrent("files that pass a function that's its own contextual type are checked once", async () => {
  await expectToBeCheckedOnce(`declare global {}
declare function callback<T extends Function>(f: T): T;
declare function id<T>(value: T): T;
export function f(list: number[]): void {
${Array.from({ length: 30 }, (_, i) => `  list.map(it => it + ${i});`).join("\n")}
  callback(() => id(list));
}`);
});

test.concurrent.each([
  [
    "push to an array in a loop",
    `/** @returns {number[]} */ function g() { const a = []; for (let i = 0; i < 3; i++) a.push(i); return a; }`,
  ],
  [
    "pass type arguments to an import type that isn't found",
    `// @ts-ignore\n/** @typedef {import("./missing").Box<string>} Names */`,
  ],
  [
    "look for a suggestion among the names of an @import tag",
    `// @ts-ignore\n/** @import { misspelled } from "./missing" */\n// @ts-ignore\nmispelled;`,
  ],
])("JavaScript files in an import cycle that %s are checked once", async (_, statement) => {
  const file = (i: number) => `import "./file${(i + 1) % 24}";
/** @param {number[]} list */
export function f(list) {
${Array.from({ length: 30 }, (_, i) => `  list.map(it => it + ${i});`).join("\n")}
}
${statement}`;
  await expectToBeCheckedOnce(file, "js");
});

test.concurrent.each(["", "constructor() { this.x = null; }"])(
  "an earlier file decides the type of a property that a method fills in a loop: %j",
  async member => {
    const files = {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, checkJs: true },
        files: ["b.js"],
      }),
      "a.js": `import { C } from "./b";
${Array.from({ length: 300 }, (_, i) => `[0].map(it => it + ${i});`).join(" ")}
/** @type {symbol} */
export const x = new C().x?.[0];`,
      "b.js": `import "./a";
export class C {
  ${member}
  /** @returns {void} */
  m(i = 0) {
    const a = [], b = [];
    let v;
    while (i++) { v = a[0]; b.push(a); a.push({ p: b[0] }); }
    this.x = b;
  }
}`,
    };
    const [one, several] = await Promise.all([check(files, 1), check(files, 4)]);
    expect(one.errors).toEqual([
      expect.stringContaining("a.js(4,14): error TS2322: Type '{ p: any[]; }[] | undefined'"),
      expect.stringContaining("b.js(6,11): error TS7034"),
      expect.stringContaining("b.js(8,36): error TS7005"),
    ]);
    expect(several.errors).toEqual(one.errors);
  },
);

async function expectToBeCheckedOnce(file: string | ((i: number) => string), extension = "ts") {
  using dir = tempDir("check-work-of-several-threads", {
    "tsconfig.json": tsconfig,
    "box.ts": `interface Box<T> { zip<U>(other: U, own?: T): [U, T] }`,
    ...Object.fromEntries(
      Array.from({ length: 24 }, (_, i) => [`file${i}.${extension}`, typeof file === "string" ? file : file(i)]),
    ),
  });
  async function queries(threads: number) {
    await using proc = spawn({
      cmd: [bunExe(), "check", "--timing", "--skipLibCheck", "--checkJs", `--threads=${threads}`],
      cwd: String(dir),
      env: { ...bunEnv, NO_COLOR: "1" },
      timeout: longLimit,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "",
      stderr: expect.stringMatching(/\d+ queries/),
      exitCode: 0,
    });
    return Number(/(\d+) queries/.exec(stderr)![1]);
  }
  const [one, several] = await Promise.all([queries(1), queries(4)]);
  expect(several / one).toBeLessThan(1.5);
}

// The type of `rest` comes after a ring of methods, and the check of any file but the first is thrown away at the ring.
const ring = (i: number) => `import type { Any } from "./index";
export class Ring${i} {
  even(n: number) { if (n === 0) return true; const odd = this.odd(n - 1) as boolean; return odd; }
  odd(n: number) { if (n === 0) return false; const even = this.even(n - 1) as boolean; return even; }
  rest(n: number) { if (n === ${i}) return { of: this.even(n), any: null as Any | null }; return this.odd(n); }
}
export const wrong${i}: string = new Ring${i}().rest(1);
`;
const rings = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`ring${i + 10}.ts`, ring(i)]));
const index = `${Object.keys(rings)
  .map((file, i) => `import { Ring${i} } from "./${file.replace(".ts", "")}";`)
  .join("\n")}\nexport type Any = ${Object.keys(rings)
  .map((_, i) => `Ring${i}`)
  .join(" | ")};\n`;

test("a check that's thrown away at a ring of methods costs no error", async () => {
  const files = { "index.ts": index, ...rings };
  const one = await check(files, 1);
  expect(one.errors).toHaveLength(12);
  expect(one.errors.every(it => /^ring\d\d\.ts\(7,14\): error TS2322: /.test(it))).toBe(true);
  const runs = await Promise.all([2, 4, 8, 16].map(threads => check(files, threads)));
  for (const { errors } of runs) expect(errors).toEqual(one.errors);
});

// Each file first tries to resolve its imports by itself, and repeats a little of the work of other files for that.
const members = Array.from({ length: isDebug || isASAN ? 50 : 1000 }, (_, i) => i);

test.each([
  [
    "a name from their `export *` barrel",
    (i: number) => `export * from "./m${i}";`,
    `import type { A0 as Other } from "./FROM";`,
  ],
  [
    "a barrel as a namespace",
    (i: number) => `export type { T as A${i}, T as B${i}, T as C${i}, T as D${i} } from "./type";`,
    `import * as Other from "./FROM";`,
  ],
])("files that import %s don't each go through all of it", async (_, reExport, importing) => {
  // Both programs have the barrel. They differ in whether the imported names lead through it.
  async function importFrom(from: string) {
    const member = (i: number) =>
      `import "./cycle";\n${importing.replace("FROM", from)}\nexport type A${i} = 1;\nexport type B${i} = 2;\n`;
    using dir = tempDir("check-work-of-several-threads", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { noEmit: true, module: "preserve", lib: ["es5"], types: [], skipLibCheck: true },
      }),
      // The files of one cycle of imports share the work on what they import.
      "cycle.ts": members.map(i => `import "./m${i}";`).join("\n"),
      "type.ts": `export type T = 1;`,
      "index.ts": members.map(reExport).join("\n"),
      ...Object.fromEntries(members.map(i => [`m${i}.ts`, member(i)])),
    });
    return await measureCommand(String(dir), [bunExe(), "check", "--threads=1"], longLimit);
  }
  const [direct, barrel] = [await importFrom("m0"), await importFrom("index")];
  expect(workRatio(barrel, direct)).toBeLessThan(3);
});

// A file can repeat the work of 3 others. With 100 it gives up halfway, and none of what it had by then may be kept.
test.concurrent.each([3, 100])("imports through barrels and chains of %d files in one cycle", async count => {
  const all = Array.from({ length: count }, (_, i) => i);
  const last = count - 1;
  const files = {
    // This puts `use.ts` after the files it imports, and `early.ts` before some of them.
    "a.ts": `import "./use";`,
    "stars.ts": all.map(i => `export * from "./m${i}";`).join("\n") + `\nexport type * from "./hidden";`,
    "named.ts": all.map(i => `export { v${i} } from "./m${i}";`).join("\n"),
    "hidden.ts": `export const hidden = 1;`,
    "broken.ts": `import "./use";\nexport { missing } from "./stars";\nexport { undeclared };`,
    "ring1.ts": `export { ring } from "./ring2";`,
    "ring2.ts": `export { ring } from "./ring1";`,
    ...Object.fromEntries(
      all.map(i => [
        `m${i}.ts`,
        `import "./early";\nexport const v${i} = "m";\n` +
          (i < last ? `export { chained } from "./m${i + 1}";` : `export const chained = "end";`),
      ]),
    ),
    ...Object.fromEntries(
      ["early.ts", "use.ts"].map(file => [
        file,
        `import { v${last} as starred, hidden } from "./stars";
import * as named from "./named";
import { chained } from "./m0";
import { missing, undeclared } from "./broken";
export const a: 0 = starred;
export const b: 0 = named.v${last};
export const c: 0 = chained;
export const d = [hidden, missing, undeclared];`,
      ]),
    ),
    "into-ring.ts": `import { ring } from "./ring2";\nexport const e: 0 = ring;`,
  };
  for (const { errors, exitCode } of await Promise.all([1, 8].map(threads => check(files, threads)))) {
    expect(errors.map(it => /^.*?TS\d+(: Type '.*?')?/.exec(it)![0])).toEqual([
      "broken.ts(2,10): error TS2305",
      "broken.ts(3,10): error TS2304",
      `early.ts(5,14): error TS2322: Type '"m"'`,
      `early.ts(6,14): error TS2322: Type '"m"'`,
      `early.ts(7,14): error TS2322: Type '"end"'`,
      "early.ts(8,19): error TS1362",
      "ring1.ts(1,10): error TS2303",
      "ring2.ts(1,10): error TS2303",
      `use.ts(5,14): error TS2322: Type '"m"'`,
      `use.ts(6,14): error TS2322: Type '"m"'`,
      `use.ts(7,14): error TS2322: Type '"end"'`,
      "use.ts(8,19): error TS1362",
    ]);
    expect(exitCode).toBe(1);
  }
});

// The modules that a barrel has been through are in a list, and also in a set once there are many.
test.concurrent.each([1, 30])("a barrel that reaches a module twice after %d others reports it once", async count => {
  const others = Array.from({ length: count }, (_, i) => `other${i}`);
  const files = {
    ...Object.fromEntries(others.map(name => [`${name}.ts`, `export const ${name} = 1;`])),
    "first.ts": others.map(name => `export * from "./${name}";\n`).join("") + `export const a = 1;`,
    "twice.ts": `export const a = 2;`,
    "again.ts": `export * from "./twice";`,
    "index.ts": `export * from "./first";\nexport * from "./twice";\nexport * from "./again";`,
  };
  expect(await check(files, 1)).toMatchObject({
    errors: [expect.stringContaining("index.ts(2,1): error TS2308")],
    exitCode: 1,
  });
});

test.concurrent("a barrel that reaches a module of its second long barrel again reports it once", async () => {
  const files: Record<string, string> = {
    "first.ts": `export const a = 1;\n`,
    "second.ts": `export * from "./twice";\n`,
    "twice.ts": `export const a = 2;`,
    "whole.ts": `export * from "./first";\nexport * from "./second";\nexport * from "./twice";`,
  };
  for (const barrel of ["first", "second"]) {
    for (let i = 0; i < 20; i++) {
      files[`${barrel}${i}.ts`] = `export const ${barrel}${i} = 1;`;
      files[`${barrel}.ts`] += `export * from "./${barrel}${i}";\n`;
    }
  }
  expect(await check(files, 1)).toMatchObject({
    errors: [expect.stringContaining("whole.ts(2,1): error TS2308")],
    exitCode: 1,
  });
});
