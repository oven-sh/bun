import { expect, test } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { expectCompiledRaceToPrint, run } from "./schedules";
import { withSharedLoads } from "./shared-modules";

const subclass = "class Bytes extends Uint8Array {}";
const defineLength = (object: string) => `Object.defineProperty(${object}, "length", { value: 2 })`;

// Each read gives 1 before the write and 2 behind it. Each has a program of its own, since what one may do changes how all are compiled.
const reads: Record<string, { setup?: string; holder: string; read: string; write: string; isLocal?: boolean }> = {
  "a name that a string inherits": {
    setup: "String.prototype.extra = 1",
    holder: "String(one)",
    read: "h.extra",
    write: "String.prototype.extra = 2",
  },
  "a name that a string lacks": {
    holder: "String(one)",
    read: "(h.extra === undefined ? 1 : 2)",
    write: "String.prototype.extra = 2",
  },
  "the length of a view": { holder: "new Uint8Array(one)", read: "h.length", write: defineLength("held") },
  "the prototype of a view": {
    holder: "new Uint8Array(one)",
    read: "h.length",
    write: "Object.setPrototypeOf(held, { length: 2 })",
  },
  "the length of a view of a subclass": {
    setup: subclass,
    holder: "new Bytes(one)",
    read: "h.length",
    write: defineLength("held"),
  },
  "the class of a view": {
    setup: subclass,
    holder: "new Bytes(one)",
    read: "h.length",
    write: defineLength("Bytes.prototype"),
  },
  "the class of a view that no other thread has": {
    setup: subclass,
    holder: "new Bytes(one)",
    read: "h.length",
    write: defineLength("Bytes.prototype"),
    isLocal: true,
  },
};

const loops = {
  forOf: "let i = 0; for (const e of list) out[i++] = $ + e;",
  besideCall: "let i = 0; for (const e of list) { const isSet = flag.get(); out[i++] = $ + e === 1 && isSet ? 1 : 2; }",
  counted: "for (let i = 0; i < 2e6; i++) out[i] = $ + list[i];",
  overSharedList: "for (let i = 0; i < 2e6; i++) out[i] = $ + common[i];",
};

test.concurrent.each(Object.entries(reads))(
  "a loop sees a lasting write to %s",
  async (_, { setup, holder, read, write, isLocal }) => {
    const functions = Object.entries(loops).map(
      ([name, loop]) =>
        `function ${name}(list, common, flag, out, given) { const h = ${isLocal ? holder : "given"}; ${loop.replace("$", read)} }`,
    );
    const calls = Object.keys(loops)
      .map(name => `if (process.argv[2] === "${name}") ${name}(list, common, flag, out, held);`)
      .join("\n");
    using dir = tempDir("threads-compiled-lasting-writes", {
      "main.mjs": `
      const word = new Int32Array(new SharedArrayBuffer(8)), out = new Uint8Array(new SharedArrayBuffer(2e6));
      const one = word[0] + 1, list = [], common = [];
      for (let i = 0; i < 2e6; i++) { list.push(word[0]); common.push(word[0]); }
      class Flag { isSet = false; get() { return this.isSet; } }
      ${setup ?? ""};
      const held = ${isLocal ? 0 : holder}, flag = new Flag();
      ${functions.join("\n")}
      // This fills the caches of the reads.
      ${calls}
      out.fill(0);
      const writer = new Thread(() => {
        common[0] = word[0];
        Atomics.store(word, 1, 1);
        while (!Atomics.load(out, 9000));
        ${write};
        Atomics.add(word, 1, 1);
        flag.isSet = true;
        let turn = 0;
        while (turn < 2e6 && Atomics.load(out, turn)) turn += 10000;
        return turn;
      });
      while (!Atomics.load(word, 1));
      ${calls}
      // A burst sees it at its next pause.
      console.log(out.lastIndexOf(1) - writer.join() > 40000 ? "late" : "seen");`,
    });
    const executable = join(String(dir), isWindows ? "main.exe" : "main");
    expect(await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable])).toMatchObject({
      exitCode: 0,
    });
    const results = await Promise.all(
      Object.keys(loops).map(async name => ({ name, ...(await run([executable, name])) })),
    );
    expect(results).toEqual(Object.keys(loops).map(name => ({ name, stdout: "seen\n", stderr: "", exitCode: 0 })));
  },
  120_000,
);

async function compileAndRun(files: Record<string, string>, ways: string[]) {
  using dir = tempDir("threads-compiled-lasting-writes", files);
  const executable = join(String(dir), isWindows ? "main.exe" : "main");
  const main = Object.keys(files).find(name => name.startsWith("main."))!;
  const compiled = await run([bunExe(), "compile", join(String(dir), main), "--outfile", executable]);
  expect(compiled).toMatchObject({ exitCode: 0 });
  const results = await Promise.all(ways.map(async way => ({ way, ...(await run([executable, way])) })));
  expect(results).toEqual(ways.map(way => ({ way, stdout: "ok\n", stderr: "", exitCode: 0 })));
}

const view = "const held = new Uint8Array(one)";
const storesInConstructor =
  "class Base {} class Point extends Base { constructor() { super(); this.v = 1; } } const held = 0";
const defineAccessor = (object: string) => `Object.defineProperty(${object}, "v", { get: () => 2, set() {} })`;

test.concurrent.each([
  [
    "a field that hides the length of a view",
    "const held = new (class extends Uint8Array { length = 1; })(5)",
    "h.length",
    "held.length = 2",
  ],
  ["a definition on a view", view, "h.length", defineLength("held")],
  ["Reflect.set() with a view as receiver", view, "h.length", `Reflect.set({}, "length", 2, held)`],
  ["the same under a computed key", view, "h.length", `Reflect.set({}, "lengt" + "h".repeat(one), 2, held)`],
  ["a store to super with a view as this", view, "h.length", "({ store() { super.length = 2; } }).store.call(held)"],
  [
    "an accessor for what a constructor stores",
    "class Point { constructor() { this.v = 1; } } const held = 0",
    "new Point().v",
    defineAccessor("Point.prototype"),
  ],
  ["the same in a base class", storesInConstructor, "new Point().v", defineAccessor("Base.prototype")],
  [
    "an accessor for what Object.assign() stores",
    "class Point {} const held = 0",
    "Object.assign(new Point(), { v: 1 }).v",
    defineAccessor("Point.prototype"),
  ],
])(
  "a thread that waits for it sees %s",
  (_, setup, read, write) =>
    compileAndRun(
      {
        "main.mjs": `
      const word = new Int32Array(new SharedArrayBuffer(64)), one = word[9] + 1, common = [word[9], 0];
      ${setup};
      function alone(h, old) { let i = 0; for (; i < 2e9 && ${read} === old; i++) word[i & 1] = i; return i; }
      function behindRead(h, old) { let i = 0; if (${read} === old) for (; i < 2e9 && ${read} === old; i++) word[i & 1] = i; return i; }
      function overSharedList(h, old, list) { let i = 0; for (; i < 2e9 && ${read} + list[i & 1] === old; i++) word[i & 1] = i; return i; }
      function handshake(h, old) {
        if (${read} !== old) return 0;
        Atomics.store(word, 1, 9001);
        while (!Atomics.load(word, 2));
        return ${read} === old ? 2e9 : 9001;
      }
      const way = process.argv[2];
      const wait = old => way === "alone" ? alone(held, old) : way === "behindRead" ? behindRead(held, old) : way === "handshake" ? handshake(held, old) : overSharedList(held, old, common);
      // This fills the caches of the reads.
      for (let i = 0; i < 20; i++) wait(one + 7);
      const writer = new Thread(() => {
        common[0] = word[9];
        Atomics.store(word, 3, 1);
        while (Atomics.load(word, 1) < 9000);
        ${write};
        Atomics.store(word, 2, 1);
      });
      while (!Atomics.load(word, 3));
      const turns = wait(one);
      writer.join();
      console.log(turns > 9000 && turns < 2e9 ? "ok" : turns);`,
      },
      ["alone", "behindRead", "overSharedList", "handshake"],
    ),
  120_000,
);

// `u` is the namespace, which the compiler cannot tell. `x` and `y` are one export.
const readsInOrder = (other: string) =>
  `let older = 0; for (let i = 0, last = 0; i < 24; i++) { const p = ${other} * 1, q = u.x * 1; if (p < last || q < p) older = 1; last = q + list[i]; } return older;`;

test.concurrent.each([
  [
    "the loop's own store",
    false,
    "let sum = 0; for (let i = 0; i < 24; i++) { sum += u.x * 1 + list[i]; put(i + 1); } return sum - 276;",
  ],
  ["its binding", true, readsInOrder("x")],
  ["its other name", true, readsInOrder("u.y")],
])(
  "an export that is read through an unidentified namespace agrees with %s",
  (_, races, body) =>
    compileAndRun(
      {
        "counter.mjs": "export let x = 0; export { x as y }; export function put(value) { x = value; }",
        "main.mjs": `
      import * as namespace from "./counter.mjs";
      import { x, put } from "./counter.mjs";
      const word = new Int32Array(new SharedArrayBuffer(64)), key = "x".repeat(word[9] + 1), common = [];
      for (let i = 0; i < 24; i++) common.push(word[9]);
      const hide = value => { const box = JSON.parse("{}"); Reflect.set(box, key, value); return word[9] ? JSON.parse(key) : Reflect.get(box, key); };
      function check(u, list) { ${body} }
      const writer = new Thread(() => {
        common[0] = 0;
        Atomics.store(word, 0, 1);
        for (let n = 0; ${races ? "!Atomics.load(word, 1)" : "word[9]"}; ) put(++n);
      });
      while (!Atomics.load(word, 0));
      let wrong = 0;
      for (let i = 0; i < 20000; i++) { ${races ? "" : "put(0);"} wrong += check(hide(namespace), common); }
      Atomics.store(word, 1, 1);
      writer.join();
      console.log(wrong || "ok");`,
      },
      [""],
    ),
  120_000,
);

test.concurrent(
  "a thread that waits for it sees a field of a view that was checked on both ways to the loop",
  () =>
    compileAndRun(
      {
        "main.ts": `
      const word = new Int32Array(new SharedArrayBuffer(64)), one = word[9] + 1, common = [word[9], 0];
      class Bytes extends Uint8Array { length = 1; }
      const held = new Bytes(5), given = word[9] ? JSON.parse("1".repeat(one)) : held;
      function wait(b: any, isFirst: boolean, old: number, list: number[]) {
        if (isFirst) { const v: Bytes = b; word[4] = v[0]; } else { const v: Bytes = b; word[5] = v[1]; }
        let i = 0;
        for (; i < 2e9 && b.length + list[i & 1] === old; i++) word[i & 1] = i;
        return i;
      }
      for (let i = 0; i < 20; i++) wait(given, i > 9, one + 7, common);
      const writer = new Thread(() => {
        common[0] = word[9];
        Atomics.store(word, 3, 1);
        while (Atomics.load(word, 1) < 9000);
        held.length = 2;
      });
      while (!Atomics.load(word, 3));
      const turns = wait(given, !word[9], one, common);
      writer.join();
      console.log(turns > 9000 && turns < 2e9 ? "ok" : turns);
      export {};`,
      },
      [""],
    ),
  120_000,
);

test.concurrent(
  "an export that is stored once is not taken for a constant before that",
  () =>
    compileAndRun(
      {
        "main.mjs": `
      import * as namespace from "./main.mjs";
      const word = new Int32Array(new SharedArrayBuffer(64)), key = "late".repeat(word[9] + 1);
      const read = () => { let last; for (let i = 0; i < 100; i++) last = namespace[key]; return last; };
      function wait(exports) { let i = 0; for (; i < 5e8 && exports.late === undefined; i++) word[i & 1] = i; return i; }
      const waiter = new Thread(() => wait(namespace)), before = read();
      while (Atomics.load(word, 1) < 9000);
      export var late = word[9] + 2;
      const seen = [before, read(), waiter.join() < 5e8].join();
      console.log(seen === ",2,true" ? "ok" : seen);`,
      },
      [""],
    ),
  120_000,
);

test.concurrent(
  "a loop reads a constant of a module that two threads require as fast as a variable",
  () =>
    compileAndRun(
      withSharedLoads({
        "factors.mjs":
          "export const constant = process.argv.length; export let variable = 1; export function bump() { variable++; }",
        "main.mjs": `
      const word = new Int32Array(new SharedArrayBuffer(64)), list = new Float64Array(4096 + word[9]), out = new Float64Array(list.length);
      function overConstant(list, out, ns) { for (let i = 0; i < list.length; i++) out[i] = list[i] * ns.constant; }
      function overVariable(list, out, ns) { for (let i = 0; i < list.length; i++) out[i] = list[i] * ns.variable; }
      const other = new Thread(() => { const ns = shared.require("./factors.mjs"); ns.bump(); return ns.constant; });
      const ns = require("./factors.mjs");
      let ofConstant = Infinity, ofVariable = Infinity;
      for (let round = 0; round < 500; round++) {
        const start = performance.now();
        overConstant(list, out, ns);
        const middle = performance.now();
        overVariable(list, out, ns);
        ofConstant = Math.min(ofConstant, middle - start);
        ofVariable = Math.min(ofVariable, performance.now() - middle);
      }
      other.join();
      // A lookup in every turn takes more than ten times as long.
      console.log(ofConstant < 4 * ofVariable ? "ok" : ofConstant / ofVariable);`,
      }),
      [""],
    ),
  120_000,
);

test.concurrent(
  "an export that is undefined is read as fast as another while its module runs",
  () =>
    compileAndRun(
      {
        "main.mjs": `
      import * as namespace from "./main.mjs";
      const word = new Int32Array(new SharedArrayBuffer(64)), key = "x".repeat(word[9] + 1), box = JSON.parse("{}");
      new Thread(() => {}).join();
      export const unset = box[key], set = word[9] + 1;
      Reflect.set(box, key, namespace);
      const hidden = word[9] ? JSON.parse(key) : Reflect.get(box, key);
      function overUnset(ns) { for (let i = 0; i < 2000; i++) { if (ns.unset) word[0]++; globalThis.unknown?.(); } }
      function overSet(ns) { for (let i = 0; i < 2000; i++) { if (ns.set) word[0]++; globalThis.unknown?.(); } }
      let ofUnset = Infinity, ofSet = Infinity;
      for (let round = 0; round < 200; round++) {
        const start = performance.now();
        overUnset(hidden);
        const middle = performance.now();
        overSet(hidden);
        ofUnset = Math.min(ofUnset, middle - start);
        ofSet = Math.min(ofSet, performance.now() - middle);
      }
      // Without a cache it takes forty times as long.
      console.log(ofUnset < 8 * ofSet ? "ok" : ofUnset / ofSet);`,
      },
      [""],
    ),
  120_000,
);

const legacyDecorators = { "tsconfig.json": `{ "compilerOptions": { "experimentalDecorators": true } }` };

test.concurrent.each([
  ["@replace export class User {}", "User"],
  ["@replace export default class User {}", "default"],
  ["@replace export default class {}", "default"],
  ["export class User { constructor(@replace x: number) {} }", "User"],
])(
  "a namespace gives the class that legacy decorators leave: %s",
  (declaration, name) =>
    compileAndRun(
      {
        ...legacyDecorators,
        "registry.ts": `
      import * as models from "./models.ts";
      export function lookUp(name: string): any { return (models as any)[name]; }
      export const key = () => Object.keys(models)[0];`,
        "models.ts": `
      import { key, lookUp } from "./registry.ts";
      function replace(target: any, ...rest: any[]): any {
        for (let i = 0; i < 100; i++) lookUp(key());
        return class extends target { static isReplaced = true; };
      }
      ${declaration}`,
        "main.ts": `
      import { ${name} as User } from "./models.ts";
      import { key, lookUp } from "./registry.ts";
      new Thread(() => {}).join();
      console.log(lookUp(key()) === User && lookUp(key()).isReplaced ? "ok" : "stale");`,
      },
      [""],
    ),
  120_000,
);

test.concurrent.each([
  ["a module", "", ""],
  ["a function", "function main() {", "} for (let i = 0; i <= word[9]; i++) main();"],
])(
  "a thread that waits for it sees a legacy decorator replace a class of %s",
  (_, open, close) =>
    compileAndRun(
      {
        ...legacyDecorators,
        "main.ts": `
      const word = new Int32Array(new SharedArrayBuffer(64));
      ${open}
      let waiter: any;
      function wait(old: any) { let i = 0; for (; i < 2e9 && User === old; i++) word[i & 1] = i; return i; }
      function replace(target: any): any {
        waiter = new Thread(() => wait(target));
        while (Atomics.load(word, 1) < 9000);
        return class extends target {};
      }
      @replace class User {}
      const turns = waiter.join();
      console.log(turns < 2e9 ? "ok" : turns);
      ${close}
      export {};`,
      },
      [""],
    ),
  120_000,
);

async function statisticOf(name: string, text: string) {
  using dir = tempDir("threads-compiled-lasting-writes", { "main.mjs": text });
  const [main, executable] = ["main.mjs", "main.exe"].map(file => join(String(dir), file));
  const compiled = await run([bunExe(), "compile", main, "--explain=statistics", "--outfile", executable]);
  expect(compiled).toMatchObject({ exitCode: 0 });
  return Number((compiled.stdout + compiled.stderr).match(new RegExp(`^${name} (\\d+)`, "m"))![1]);
}

// A read of it in front of the loop is a fault, after which the loop is built only as it is written.
test.concurrent.each([
  ["a variable", "held", "held[i & 1] * 2 > 2", "i", "[1, 1], Uint8Array.of(2, 2)"],
  ["a field", "scanner.text", `this.text[i & 1] === "b"`, "i * weights[i & 1]", `"aa", ["b", "b"]`],
])(
  "a loop that indexes %s keeps its typed copy and sees another thread store another kind there",
  async (_, place, isNew, progress, values) => {
    const program = (beforeWrite: string) => `
      const word = new Int32Array(new SharedArrayBuffer(8)), unknown = value => JSON.parse("0", () => value);
      const values = unknown([${values}]);
      let held;
      class Scanner {
        text = unknown(0);
        wait(weights) {
          for (let i = 0; i < 2e9; i++) {
            if (${isNew}) return "seen";
            word[i & 1] = ${progress};
          }
        }
      }
      const scanner = new Scanner();
      ${place} = values[0];
      const writer = new Thread(() => {
        ${beforeWrite}
        ${place} = values[1];
      });
      console.log(scanner.wait(unknown([1, 1])));
      writer.join();`;
    await expectCompiledRaceToPrint({ "main.mjs": program("while (Atomics.load(word, 1) < 9000);") }, "seen\n");
    expect(await statisticOf("WalkLoopsVersioned", program(""))).toBeGreaterThan(0);
  },
  120_000,
);

test.concurrent(
  "Atomics under an index that may be a string are not taken to define the length of a view",
  async () => {
    const checksRemovedBeside = (operation: string) =>
      statisticOf(
        "RangeChecksRemoved",
        `const counts = new Int32Array(new SharedArrayBuffer(64)), slot = counts[9] ? "x".repeat(counts[9]) : 1;
        const a = new Int32Array(4096 + counts[9]), b = new Int32Array(a.length);
        function copy(a, b) { for (let i = 0; i < a.length; i++) { b[i] = a[i] + 1; if (a[i] < 0) Atomics.load(counts, slot); } }
        const thread = new Thread(() => { copy(a, b); Atomics.add(counts, slot, 1); ${operation}; });
        copy(a, b);
        thread.join();`,
      );
    const [alone, besideDefinition] = await Promise.all(["", defineLength("counts")].map(checksRemovedBeside));
    expect(alone).toBeGreaterThan(besideDefinition);
  },
  120_000,
);

test.concurrent.each(["{ x: a[i], y: 1.5 }", "new Point(a[i], 1.5)"])(
  "a shared read of %s leaves the guards of other classes in front of the loop",
  async temporary => {
    const loops = await statisticOf(
      "LoopsInVectors",
      `const a = new Float64Array(4096 + process.argv.length), b = new Float64Array(a.length);
      class Point { constructor(x, y) { this.x = x; this.y = y; } }
      class Weight { constructor() { this.v = 2; } get() { return this.v; } }
      if (a[0]) Weight.prototype.get = function () { return 3; };
      const length = p => p.x * p.x + p.y * p.y, i = 0, common = ${temporary};
      function weigh(a, b, w) { for (let i = 0; i < a.length; i++) b[i] = length(${temporary}) * w.get(); }
      const thread = new Thread(() => { common.x = common.y = 2.5; });
      weigh(a, b, new Weight());
      console.log(length(common), b[0], thread.join());`,
    );
    expect(loops).toBe(1);
  },
  120_000,
);

test.concurrent.each([
  ["a Float64Array", "new Float64Array(4)"],
  ["a list", "[0.5, 0.5, zero]"],
])(
  "a loop that updates one element of %s sees what another thread stores there",
  (_, holder) =>
    expectCompiledRaceToPrint(
      {
        "main.mjs": `
      const word = new Int32Array(new SharedArrayBuffer(8)), zero = word[0], held = ${holder};
      function inNoTurn(h, k) {
        for (let i = 0; i < 2e9; i++) { const v = h[k & 1]; if (v >= 5) return true; if (v < 0) h[k & 1] = v + 1; }
        return false;
      }
      // A loop that went on storing could overwrite each store of the other thread, between its own load and store.
      function inFirstTurns(h, k) {
        for (let i = 0; i < 2e9; i++) { const v = h[k & 1]; if (v >= 5) return true; if (i < 1000) h[k & 1] = 1 - v; }
        return false;
      }
      function beside(wait) {
        held[zero & 1] = word[0] = 0;
        const thread = new Thread(() => {
          Atomics.store(word, 0, 1);
          const hasSeen = wait();
          Atomics.store(word, 0, 2);
          return hasSeen;
        });
        while (!Atomics.load(word, 0));
        // The loop cannot tell that it has begun, since a store to a view would make it load the element anyway.
        for (let i = 0; i < 1e6; i++) Atomics.add(word, 1, 1);
        while (Atomics.load(word, 0) !== 2) held[zero & 1] = 9;
        return thread.join();
      }
      console.log(beside(() => inNoTurn(held, zero)), beside(() => inFirstTurns(held, zero)));`,
      },
      "true true\n",
    ),
  120_000,
);
