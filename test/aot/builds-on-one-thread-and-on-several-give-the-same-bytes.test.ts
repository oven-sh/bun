// A build with --aot gives the same executable, byte for byte, whatever the number of threads. The flow analysis goes in rounds, on 32 lanes; when this fault stood it had one lane at one thread.
// The library lays accessors in fields, and each waits until its field is asked. Who asked a field of another lane once woke it a round later than who asked a field of its own,
// so calls saw other types on the way, and what they had asked for on the way stood in the tables: two executables of this program.
import { expect } from "bun:test";
import { closeSync, mkdirSync, openSync, readSync, rmSync, statSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { built, slot, slots, spawned } from "./harness/commands";
import { withoutDebugInformation } from "./harness/without-debug-information";
import { describe, test } from "./supported";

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

const written = expect.stringMatching(/^\d+ bytes, sha256 [0-9a-f]{64}$/);

// An executable is as large as Bun, so it is read a part at a time, and every part into these bytes.
const part = Buffer.allocUnsafe(16 * 1024 * 1024);

/** The length of a file and a hash of its bytes. Two files that are missing or empty would compare equal, so such a file has neither. */
function contentOf(path: string) {
  if (!statSync(path, { throwIfNoEntry: false })?.size) return "nothing is written";
  const hasher = new Bun.CryptoHasher("sha256");
  const file = openSync(path, "r");
  try {
    let length = 0;
    for (let read: number; (read = readSync(file, part)) > 0; length += read) hasher.update(part.subarray(0, read));
    return `${length} bytes, sha256 ${hasher.digest("hex")}`;
  } finally {
    closeSync(file);
  }
}

// A fault between the threads of a build shows where they run at the same time, and beside busy neighbours they take turns. Bun 1.5.0 has one (#51275): of 100 builds of
// writeCopiesOfRecords() on eight threads, all stopped on four idle processors and 66 with one of the four busy; on eight processors one busy neighbour changed nothing.
// So a build on several threads holds every slot but one in eight and starts when the one before it has ended. A build on one thread has no such threads: it holds one slot.
const slotsOfSeveralThreads = slots - Math.floor(slots / 8);
const holding = <T>(count: number, work: () => Promise<T>): Promise<T> =>
  count > 1 ? slot(() => holding(count - 1, work)) : slot(work);
let lastOnSeveralThreads: Promise<unknown> = Promise.resolve();
function inTurn<T>(threads: number, work: () => Promise<T>): Promise<T> {
  if (threads === 1) return slot(work);
  const mine = lastOnSeveralThreads.then(() => holding(slotsOfSeveralThreads, work));
  lastOnSeveralThreads = mine.catch(() => {});
  return mine;
}

/**
 * The builds of `entry` in `folder`, one on each number of threads. Besides its executable a build writes the program that its front end hands to the engine.
 * With `--explain=statistics` it says what it counts instead.
 */
const buildsOn = (threadCounts: number[], folder: string, entry: string, counting?: "--explain=statistics") =>
  Promise.all(
    threadCounts.map(threads =>
      inTurn(threads, async () => {
        // An executable holds its own file name, so the builds that are compared write one name, each into a folder of its own beside the program.
        const into = `${folder}-${counting ? "counted" : "written"}-on-${threads}`;
        const [program, executable] = [join(into, "compiled.ir"), join(into, isWindows ? "compiled.exe" : "compiled")];
        mkdirSync(into);
        const build = await spawned(
          [
            bunExe(),
            "build",
            "--compile",
            ...withoutDebugInformation,
            "--aot",
            `--aot-threads=${threads}`,
            counting ?? `--aot-out=${program}`,
            entry,
            "--outfile",
            executable,
          ],
          folder,
          bunEnv,
        );
        const files = { program: contentOf(program), executable: contentOf(executable) };
        // The executable is as large as Bun, and the next build writes another.
        rmSync(into, { recursive: true, force: true });
        const counts = `${build.stdout}\n${build.stderr}`
          .split("\n")
          .filter(line => /^ *(?:Accesses|Values)[A-Za-z]+:? +\d+ *$/.test(line))
          .map(line => line.trim());
        return { threads, build, ...files, counts };
      }),
    ),
  );
type Builds = Awaited<ReturnType<typeof buildsOn>>;

/** Every build ended well and wrote an executable, and each left what the first left: the same bytes and the same counts. */
function expectSame(builds: Builds) {
  for (const { build } of builds) built(build);
  const left = builds.map(({ threads, program, executable, counts }) => ({ threads, program, executable, counts }));
  expect(left[0].executable).toEqual(written);
  expect(left).toEqual(left.map(({ threads }) => ({ ...left[0], threads })));
}

function expectSameBytes(builds: Builds) {
  expectSame(builds);
  expect(builds[0].program).toEqual(written);
}

function expectSameCounts(builds: Builds) {
  expectSame(builds);
  expect(builds[0].counts).not.toBeEmpty();
}

// Every case waits for the builds on several threads of the cases before it, so each has the limit of them all.
describe.concurrent("compile/aot/builds-on-one-thread-and-on-several-give-the-same-bytes", () => {
  test("builds on one, two and eight threads are equal", async () => {
    using dir = tempDir("aot-same-bytes-by-threads", { project: sources });
    expectSameBytes(await buildsOn([1, 2, 8], join(String(dir), "project"), "./entry.mjs"));
  }, 600_000);

  test("builds of methods laid under a list of names are equal on one, two and eight threads", async () => {
    using dir = tempDir("aot-same-bytes-by-threads", { project: sources });
    expectSameBytes(await buildsOn([1, 2, 8], join(String(dir), "project"), "./methods.mjs"));
  }, 600_000);

  test("builds of types that name each other are equal on one thread and on many", async () => {
    using dir = tempDir("aot-same-bytes-by-threads-named-types", { project: sourcesOfNamedTypes });
    expectSameBytes(await buildsOn([1, 4, 16, 32], join(String(dir), "project"), "./entry.ts"));
  }, 600_000);

  test("builds of a type that asks for the variances measured around it are equal on one thread and on many", async () => {
    using dir = tempDir("aot-same-bytes-by-threads-variances", { project: writeRingOfVariances() });
    expectSameBytes(await buildsOn([1, 8, 16, 32], join(String(dir), "project"), "./entry.ts"));
  }, 600_000);

  test("builds of functions called by comparators are equal on one thread and on eight", async () => {
    using dir = tempDir("aot-same-bytes-by-threads-comparators", { project: writeComparators() });
    expectSameBytes(await buildsOn([1, 8], join(String(dir), "project"), "./entry.js"));
  }, 600_000);

  test("builds of 600 functions that each copy a record of their own are equal on one thread and on many", async () => {
    using dir = tempDir("aot-same-bytes-by-threads-copies", { project: writeCopiesOfRecords() });
    const folder = join(String(dir), "project");
    const executable = join(String(dir), isWindows ? "copies.exe" : "copies");
    const [builds, { build, run }] = await Promise.all([
      buildsOn([1, 2, 4, 8], folder, "./entry.mjs"),
      // As a user builds it: nothing but the executable is written, and the executable runs.
      inTurn(8, async () => {
        const build = await spawned(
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
          folder,
          bunEnv,
        );
        return { build, run: build.exitCode === 0 ? await spawned([executable], folder, bunEnv) : undefined };
      }),
    ]);
    expectSameBytes(builds);
    built(build);
    expect({ stdout: run?.stdout, stderr: run?.stderr, exitCode: run?.exitCode }).toEqual({
      stdout: "1200 2 hello mixin hello subject\n",
      stderr: "",
      exitCode: 0,
    });
  }, 600_000);

  test("an alias that a package declares is trusted through no value, on any number of threads", async () => {
    using dir = tempDir("aot-same-bytes-by-threads-union", {
      "union-first": writeSidesOfUnion("union first", "Grams"),
      "union-last": writeSidesOfUnion("union last", "Grams"),
      "own-alias": writeSidesOfUnion("union first", "number"),
    });
    const [unionFirst, unionLast, ownAlias] = ["union-first", "union-last", "own-alias"].map(name =>
      join(String(dir), name),
    );
    const [builds, ofUnionLast, ofOwnAlias, ofUnionFirst] = await Promise.all([
      buildsOn([1, 4, 16, 32], unionFirst, "./entry.ts"),
      buildsOn([1, 8], unionLast, "./entry.ts", "--explain=statistics"),
      buildsOn([1], ownAlias, "./entry.ts", "--explain=statistics"),
      buildsOn([1, 8], unionFirst, "./entry.ts", "--explain=statistics"),
    ]);
    expectSameBytes(builds);
    // On any number of threads: a program counts on eight threads what it counts on one, and writes the same executable.
    for (const counted of [ofUnionLast, ofOwnAlias, ofUnionFirst]) expectSameCounts(counted);
    // Through no value: the counts are not those of the program that declares `Weight` itself, whichever side of the union comes first.
    const [untrusted, trusted] = [ofUnionLast[0].counts, ofOwnAlias[0].counts];
    expect(trusted).not.toEqual(untrusted);
    expect(ofUnionFirst[0].counts).toEqual(untrusted);
  }, 600_000);
});
