// A build with --aot gives the same executable, byte for byte, whatever the number of threads. The flow analysis goes in rounds, on 32 lanes; when this fault stood it had one lane at one thread.
// The library lays accessors in fields, and each waits until its field is asked. Who asked a field of another lane once woke it a round later than who asked a field of its own,
// so calls saw other types on the way, and what they had asked for on the way stood in the tables: two executables of this program.
import { describe, expect } from "bun:test";
import { readFileSync, rmSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { built, slot, spawned, unsupported } from "./harness/commands";
import { afterAll, test } from "./harness/default-timeout";
import { withoutDebugInformation } from "./harness/without-debug-information";

const sources = {
  "entry.mjs": `
import util from "node:util";
const found = util.debuglog({ toUpperCase: () => "constructor" });
console.log(
  found === Object
    ? found.getOwnPropertyDescriptor(Reflect.getPrototypeOf(function () {}), "constructor").value("return 6 * 7")()
    : "nothing is inherited",
);
`,
  // The flow asks which functions name the list where it looks for constructor functions: on a thread of its own it once asked before the answer was there.
  "methods.mjs": `
const METHODS = ["get", "post", "put"];
class App {
  constructor() { this.count = 0; }
  has(name) { return METHODS.includes(name) && METHODS.indexOf(name) >= 0; }
}
METHODS.forEach(method => {
  App.prototype[method] = function (path) { return this.has(method) ? path.length + this.count++ : -1; };
});
const app = new App();
console.log(app.get("a"), app.post("ab"), app.put("abc"), app.has("delete"));
`,
};

// An alias may name the type of a value whose annotation names other aliases of the same file. Such an annotation was once looked at on its own while those aliases were still being looked at:
// they counted as trusted there, and every thread was told. Which thread asked first decided whether `table` is of its declared type or only expected to be.
const sourcesOfNamedTypes = {
  "entry.ts": `
import { show, type Id, type Key } from "./table";
function count(names: [Key, Id]) { return names.length; }
console.log(count(["a", "b"]), show());
`,
  "table.ts": `
const names = { first: "a", second: "b", third: "c" } as const;
export type Key = (typeof names)[keyof typeof names];
interface Row { id: string; weight: number; next: string | null }
function create(): Record<Key, Row> {
  const rows = {} as Record<Key, Row>;
  for (const key of Object.values(names)) rows[key] = { id: key, weight: key.length, next: null };
  return rows;
}
export const table: Record<Key, Row> = create();
export type Id = (typeof table)[Key]["id"];
export function show() { return Object.keys(table).length + table.a.weight; }
`,
};

// The same of an alias that a package declares: no declaration of a package is trusted, so neither is `Loaded`, whichever of `Loaded | Weight` and `Loaded` is asked for first. Trusted it is where the
// program declares `Weight` itself.
function writeSidesOfUnion(order: "union first" | "union last", weight: "Grams" | "number") {
  const classes = [
    "class Both { held: Loaded | Weight; constructor(held: Loaded | Weight) { this.held = held; } kind(): string { return typeof this.held; } }",
    "class Alone { value: Loaded; constructor(value: Loaded) { this.value = value; } twice(): number { return this.value * 2; } }",
  ];
  if (order === "union last") classes.reverse();
  const filler = Array.from(
    { length: 3000 },
    (_, index) =>
      `export function fill${index}(n: number): number { let all = ${index}; for (let i = 0; i < n; i++) all = (all * 17 + i) % 7919; return all; }`,
  );
  return {
    "node_modules/units/package.json": `{ "name": "units", "version": "1.0.0", "main": "index.js", "types": "index.d.ts" }`,
    "node_modules/units/index.d.ts": `export type Grams = number;\nexport declare function weigh(): Grams;\n`,
    "node_modules/units/index.js": `exports.weigh = function () { return JSON.parse("14"); };\n`,
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "module": "esnext", "moduleResolution": "bundler", "target": "esnext" } }`,
    "types.ts": `import type { Grams } from "units";\nimport { loaded } from "./data";\nexport type Weight = ${weight};\nexport type Loaded = typeof loaded;\nexport type Unused = Grams;\n`,
    "data.ts": `import { weigh } from "units";\nimport type { Weight } from "./types";\n${filler.join("\n")}\nexport const loaded: Weight = weigh();\n`,
    "entry.ts": `import type { Loaded, Weight } from "./types";\nimport { loaded, fill5 } from "./data";\n${classes.join("\n")}\nconsole.log(new Alone(loaded).twice(), fill5(4), new Both(loaded).kind());\n`,
  };
}

function writeRingOfVariances() {
  const files: Record<string, string> = {
    "tsconfig.json": `{ "compilerOptions": { "strict": true, "target": "esnext", "module": "preserve", "moduleResolution": "bundler", "noEmit": true, "skipLibCheck": true }, "files": ["entry.ts"] }`,
    "ring.ts": `export type Peel<X> = X extends Wrap<number> ? { n: number } : { n: string };
export abstract class Schema<O> { private made: ((x: O) => void) | null = null; readonly out!: O; check(x: O): boolean { return this.made === null; } opt(): Wrap<this["out"]> { return new Wrap<this["out"]>(null); } }
export class Wrap<T> extends Schema<T | undefined> { private own: T | null = null; readonly kind: Peel<Wrap<string>>; set: ((x: T) => void) | null = null; constructor(k: any) { super(); this.kind = k; } }
export class Text extends Schema<string> { private n = 1; }
`,
    "entry.ts": "",
  };
  for (let index = 0; index < 16; index++) {
    files[`alias${index}.ts`] =
      `import type { Peel, Wrap } from "./ring";\nexport const alias: { n: string } | undefined = null as unknown as Peel<Wrap<string>>;\nconsole.log("alias${index}");\n`;
    files[`member${index}.ts`] =
      `import { Wrap } from "./ring";\nfunction sum${index}(x: Wrap<string>) { const list = []; for (let i = 0; i < 4; i++) list.push({ v: x.kind.n }); let o: any = 0; for (const e of list) o += e.v; return o; }\nconsole.log(sum${index}(new Wrap<string>({ n: 2 })), sum${index}(new Wrap<string>({ n: "z" })));\n`;
    files[`assigned${index}.ts`] =
      `import { Text, type Schema } from "./ring";\nexport const wide: Schema<any> = new Text().opt();\nexport const own: Schema<string | undefined> = new Text().opt();\nconsole.log(typeof Text);\n`;
    files["entry.ts"] += ["alias", "member", "assigned"].map(name => `import "./${name}${index}";\n`).join("");
  }
  return files;
}

// What a function reads off a value tells which record it expects. A function that a comparator calls looks for that record in the files that import its own too, one in a loop does not.
// A thread once kept one answer for both, the one that it was asked for first.
function writeComparators() {
  const library: string[] = [];
  const makers: string[] = [];
  const names = ["makers"];
  const uses: string[] = [];
  // Long enough that no function with it is inlined.
  const rest = Array.from({ length: 40 }, (_, i) => `if (sum === ${1000 + i}) sum += ${i} + text.length;`).join(" ");
  for (let i = 0; i < 24; i++) {
    const read = `sum += item.first${i} * 3; sum += item.second${i}; ${rest}`;
    library.push(
      `function rank${i}(item, text) { let sum = 0; ${read} return sum; }`,
      `export function sort${i}(list) { return [...list].sort((a, b) => rank${i}(a, "a") - rank${i}(b, "b")); }`,
    );
    names.push(`sort${i}`);
    uses.push(`const list${i} = hide(sort${i}(hide([4, 2, 3].map(n => ({ first${i}: n, second${i}: -n })))));`);
    for (let k = 0; k < 3; k++) {
      library.push(
        `export function add${i}_${k}(list, text) { let sum = ${k}; for (let at = 0; at < list.length; at++) { const item = list[at]; ${read} } return sum; }`,
      );
      names.push(`add${i}_${k}`);
      uses.push(`total += add${i}_${k}(list${i}, "c");`);
    }
    // An answer is kept where more than four records hold each name.
    for (let k = 0; k < 5; k++)
      makers.push(`n => ({ first${i}: n, a${i}_${k}: n })`, `n => ({ second${i}: n, b${i}_${k}: n })`);
  }
  return {
    "library.js": `${library.join("\n")}\nexport const makers = [${makers.join(", ")}];\n`,
    "entry.js": `import { ${names.join(", ")} } from "./library.js";
function hide(value) {
  const name = "hidden" + process.argv.length;
  globalThis[name] = [];
  globalThis[name].push(value);
  return globalThis[name].pop();
}
function run() {
  let total = 0;
  for (const make of makers) total += Object.keys(hide(make(1))).length;
  ${uses.join("\n  ")}
  return total;
}
console.log(run());
`,
  };
}

// Each entry passes a class of its own to a mixin in another file. While that file is compiled, the build asks for the class.
function writeClassesPassedToMixins() {
  const files: Record<string, string> = {};
  for (let entry = 0; entry < 3; entry++) {
    const functions = Array.from(
      { length: 25 * entry },
      (_, index) =>
        `export function pad${index}(list: { n: number }[]) { return list.map(it => ({ ...it, n: it.n + ${index} })).filter(it => it.n > 3).length; }`,
    );
    files[`mixin${entry}.ts`] = `${functions.join("\n")}
export function Counted<B extends new (...args: any[]) => { sum(): number }>(Base: B) {
  return class extends Base {
    count = 1;
    total() { return this.sum() + super.sum() + this.count++; }
  };
}
`;
    files[`entry${entry}.ts`] = `import { Counted } from "./mixin${entry}";
class Point { x = ${entry}; y = 2; sum() { return this.x + this.y; } }
class CountedPoint extends Counted(Point) { own = 3; }
const point = new CountedPoint();
console.log(point.total(), point.total(), Object.keys(point).join());
`;
    files[`mixin${entry}.test.ts`] = `import { expect, test } from "bun:test";
import { Counted } from "./mixin${entry}";
class Pair { left = ${entry}; right = 4; sum() { return this.left + this.right; } }
test("a class of this file in a mixin", () => {
  expect(new (class extends Counted(Pair) {})().total()).toBe(${2 * (entry + 4) + 1});
});
`;
  }
  return files;
}

// `{ ...record }` keeps the layouts of `record` where it holds only literals, and the build lists them for each copy, as a type. Each function here copies a pair that no other type names.
// The threads that looked for the copies once made those types themselves, all in the one table of the build: a build on two threads or more ended with `panic: abort() called`,
// with `Segmentation fault`, or not at all (#51275). The method laid on a second prototype makes the build unite two sets of layouts when the copies are listed, which is where it aborted.
function writeCopiesOfRecords() {
  const files: Record<string, string> = {};
  const imports: string[] = [];
  const calls: string[] = [];
  for (let module = 0; module < 12; module++) {
    const functions: string[] = [];
    for (let index = 0; index < 50; index++) {
      const id = `${module}_${index}`;
      functions.push(`export function copy${id}(flag) {
  const record = flag ? { a${id}: 1, b${id}: "x" } : { c${id}: 2, d${id}: true };
  const copied = { ...record };
  return Object.keys(copied).length;
}`);
      calls.push(`count += m${module}.copy${id}(flag);`);
    }
    files[`m${module}.mjs`] = functions.join("\n") + "\n";
    imports.push(`import * as m${module} from "./m${module}.mjs";`);
  }
  files["entry.mjs"] = `${imports.join("\n")}
const flag = process.argv.length > 2;
let count = 0;
${calls.join("\n")}
// A pair of literals that is a type before the copies are listed.
function pair(flag) {
  return flag ? { first1: 1, first2: "x" } : { second1: 2, second2: true };
}
class Mixin {
  constructor() { this.name = "mixin"; }
  hello() { return "hello " + this.name; }
}
class Subject {
  constructor() { this.name = "subject"; this.size = 1; }
}
Subject.prototype.hello = Mixin.prototype.hello;
console.log(count, Object.keys(pair(flag)).length, new Mixin().hello(), new Subject().hello());
`;
  return files;
}

describe.skipIf(!!unsupported)("compile/aot/builds-on-one-thread-and-on-several-give-the-same-bytes", () => {
  const folder = String(tempDir("aot-same-bytes-by-threads", sources));
  const folderOfNamedTypes = String(tempDir("aot-same-bytes-by-threads-named-types", sourcesOfNamedTypes));
  const folderOfUnionFirst = String(
    tempDir("aot-same-bytes-by-threads-union-first", writeSidesOfUnion("union first", "Grams")),
  );
  const folderOfUnionLast = String(
    tempDir("aot-same-bytes-by-threads-union-last", writeSidesOfUnion("union last", "Grams")),
  );
  const folderOfOwnAlias = String(
    tempDir("aot-same-bytes-by-threads-own-alias", writeSidesOfUnion("union first", "number")),
  );
  const folderOfVariances = String(tempDir("aot-same-bytes-by-threads-variances", writeRingOfVariances()));
  const folderOfComparators = String(tempDir("aot-same-bytes-by-threads-comparators", writeComparators()));
  const folderOfCopies = String(tempDir("aot-same-bytes-by-threads-copies", writeCopiesOfRecords()));
  const folderOfMixins = String(tempDir("aot-same-bytes-by-threads-mixins", writeClassesPassedToMixins()));
  afterAll(() => {
    for (const each of [
      folder,
      folderOfNamedTypes,
      folderOfUnionFirst,
      folderOfUnionLast,
      folderOfOwnAlias,
      folderOfVariances,
      folderOfComparators,
      folderOfCopies,
      folderOfMixins,
    ])
      rmSync(each, { recursive: true, force: true });
  });

  async function countBuilds(folder: string, threadCounts: number[]) {
    const executable = join(folder, isWindows ? "compiled.exe" : "compiled");
    const counts: string[] = [];
    for (const threads of threadCounts) {
      const build = await spawned(
        [
          bunExe(),
          "build",
          "--compile",
          ...withoutDebugInformation,
          "--aot",
          `--aot-threads=${threads}`,
          "--explain=statistics",
          "./entry.ts",
          "--outfile",
          executable,
        ],
        folder,
        bunEnv,
      );
      built(build);
      rmSync(executable);
      const lines = `${build.stdout}\n${build.stderr}`
        .split("\n")
        .filter(line => /^ *(?:Accesses|Values)[A-Za-z]+:? +\d+ *$/.test(line));
      expect(lines).not.toBeEmpty();
      counts.push(lines.map(line => line.trim()).join("\n"));
    }
    return counts;
  }

  async function hashBuilds(folder: string, entry: string, threadCounts: number[]) {
    const executable = join(folder, isWindows ? "compiled.exe" : "compiled");
    const wire = join(folder, "compiled.ir");
    const hashes: string[] = [];
    for (const threads of threadCounts) {
      built(
        await spawned(
          [
            bunExe(),
            "build",
            "--compile",
            ...withoutDebugInformation,
            "--aot",
            `--aot-threads=${threads}`,
            `--aot-out=${wire}`,
            entry,
            "--outfile",
            executable,
          ],
          folder,
          bunEnv,
        ),
      );
      hashes.push(`${Bun.hash(readFileSync(wire)).toString(16)} ${Bun.hash(readFileSync(executable)).toString(16)}`);
      rmSync(wire);
      rmSync(executable);
    }
    return hashes;
  }

  test("builds on one, two and eight threads are equal", async () => {
    await slot(async () => {
      const hashes = await hashBuilds(folder, "./entry.mjs", [1, 2, 8]);
      expect(hashes).toEqual(hashes.map(() => hashes[0]));
    });
  }, 600_000);

  test("builds of methods laid under a list of names are equal on one, two and eight threads", async () => {
    await slot(async () => {
      const hashes = await hashBuilds(folder, "./methods.mjs", [1, 2, 8]);
      expect(hashes).toEqual(hashes.map(() => hashes[0]));
    });
  }, 600_000);

  test("builds of types that name each other are equal on one thread and on many", async () => {
    await slot(async () => {
      const hashes = await hashBuilds(folderOfNamedTypes, "./entry.ts", [1, 4, 16, 32]);
      expect(hashes).toEqual(hashes.map(() => hashes[0]));
    });
  }, 600_000);

  test("builds of a type that asks for the variances measured around it are equal on one thread and on many", async () => {
    await slot(async () => {
      const hashes = await hashBuilds(folderOfVariances, "./entry.ts", [1, 8, 16, 32]);
      expect(hashes).toEqual(hashes.map(() => hashes[0]));
    });
  }, 600_000);

  test("builds of functions called by comparators are equal on one thread and on eight", async () => {
    await slot(async () => {
      const hashes = await hashBuilds(folderOfComparators, "./entry.js", [1, 8]);
      expect(hashes[1]).toBe(hashes[0]);
    });
  }, 600_000);

  test("builds of 600 functions that each copy a record of their own are equal on one thread and on many", async () => {
    await slot(async () => {
      const hashes = await hashBuilds(folderOfCopies, "./entry.mjs", [1, 2, 4, 8]);
      expect(hashes).toEqual(hashes.map(() => hashes[0]));
      const executable = join(folderOfCopies, isWindows ? "copies.exe" : "copies");
      built(
        await spawned(
          [
            bunExe(),
            "build",
            "--compile",
            ...withoutDebugInformation,
            "--aot",
            "--aot-threads=8",
            "./entry.mjs",
            "--outfile",
            executable,
          ],
          folderOfCopies,
          bunEnv,
        ),
      );
      const run = await spawned([executable], folderOfCopies, bunEnv);
      expect({ stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode }).toEqual({
        stdout: "1200 2 hello mixin hello subject\n",
        stderr: "",
        exitCode: 0,
      });
    });
  });

  test("builds of classes that are passed to mixins in other files are equal on one thread and on many", async () => {
    await slot(async () => {
      for (let entry = 0; entry < 3; entry++) {
        const hashes = await hashBuilds(folderOfMixins, `./entry${entry}.ts`, [1, 2, 4, 8]);
        expect(hashes).toEqual(hashes.map(() => hashes[0]));
      }
    });
  }, 600_000);

  test("test files that each pass a class to a mixin in another file run together", async () => {
    await slot(async () => {
      const run = await spawned([bunExe(), "test", "--aot"], folderOfMixins, bunEnv);
      expect(run.stderr).toContain(" 3 pass\n 0 fail\n");
      expect(run.exitCode).toBe(0);
    });
  }, 600_000);

  test("an alias that a package declares is trusted through no value, on any number of threads", async () => {
    await slot(async () => {
      const hashes = await hashBuilds(folderOfUnionFirst, "./entry.ts", [1, 4, 16, 32]);
      expect(hashes).toEqual(hashes.map(() => hashes[0]));
      const [untrusted] = await countBuilds(folderOfUnionLast, [1]);
      const [trusted] = await countBuilds(folderOfOwnAlias, [1]);
      expect(untrusted).not.toBe(trusted);
      expect(await countBuilds(folderOfUnionFirst, [1, 8])).toEqual([untrusted, untrusted]);
      expect(await countBuilds(folderOfUnionLast, [8])).toEqual([untrusted]);
    });
  }, 600_000);
});
