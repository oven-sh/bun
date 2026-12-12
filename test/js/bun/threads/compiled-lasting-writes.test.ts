import { expect, test } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./schedules";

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
  const compiled = await run([bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable]);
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
