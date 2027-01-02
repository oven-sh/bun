// Fields of a closed program that are at an offset until they are deleted: random steps on each sort of object, compared with Bun.
// SEEDS=n runs more of them.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

/** Each defines `make`, whose objects begin with the keys a, b and c. */
const OBJECTS = {
  "a literal": "const make = () => ({ a: value(), b: value(), c: value() });",
  "an instance":
    "class C { constructor() { this.a = value(); this.b = this.a; this.c = value(); this.a = value(); } } const make = () => new C();",
  "an instance with declared fields":
    "class C { a; b = value(); c; d; constructor() { this.c = value(); this.a = value(); } } const make = () => new C();",
  "an instance of a derived class":
    "class B { a = value(); } class C extends B { b = value(); c = value(); } const make = () => new C();",
  "an instance that hides what it inherits":
    "function C() { this.a = value(); this.b = value(); this.c = value(); } C.prototype.b = 'inherited'; const make = () => new C();",
  "an instance that loses a key in its constructor":
    "class C { constructor() { this.a = value(); delete this[key()]; this.b = value(); this.a = value(); this.c = value(); } } const make = () => new C();",
  "an instance that reads a key before it has it":
    "class C { constructor() { this.a = value(); const b = this.b; this.b = value(); this.c = b; } } const make = () => new C();",
  "an instance that shows itself in its constructor":
    "class C { constructor() { this.a = value(); const keys = all(this); this.b = value(); this.c = keys; } } const make = () => new C();",
  "an instance with an inherited setter":
    "class C { set b(v) { this.d = v; } constructor() { this.a = value(); this.b = value(); this.c = value(); } } const make = () => new C();",
  "a literal with a spread and a computed key":
    "const make = () => ({ a: value(), ...(random(2) ? { c: value(), a: value() } : {}), [key()]: value(), b: value() });",
  "an instance with optional keys":
    "class C { constructor() { this.a = value(); if (random(2)) this.b = value(); this.c = value(); } } const make = () => new C();",
  "a literal with an index and a symbol":
    "const s = Symbol(), make = () => ({ a: value(), b: value(), 1: value(), c: value(), [s]: value() });",
  "a wide literal": `const make = () => ({ a: value(), b: value(), ${Array.from({ length: 40 }, (_, n) => `k${n}: value()`)}, c: value() });`,
  "objects of the build":
    "const made = Array.from({ length: 50 }, () => ({ a: value(), b: value(), c: value() })), make = () => made[random(50)];",
  "the only object of its class":
    "class C { a = value(); b = value(); c = value(); } const only = new C(), make = () => only;",
};
const VALUES = {
  integers: "random(100)",
  doubles: "random(100) / 8",
  booleans: "random(2) > 0",
  strings: "'s' + random(100)",
  objects: "[random(100)]",
  anything: "[random(100), 0.5, undefined, null, 's' + random(9), { n: random(9) }][random(6)]",
};
const STEPS = [
  "o[key()] = value()",
  "delete o[key()]",
  "delete o[key()]",
  "o.a = value()",
  "o.b = value()",
  "o.c = value()",
  "o.d = value()",
  "[o.a, o.b, o.c, o.d, o[key()]]",
  "['a' in o, 'b' in o, key() in o, Object.hasOwn(o, 'b'), Object.hasOwn(o, key())]",
  "Object.keys(o)",
  "Object.keys(o).length",
  "Object.keys(o)[0]",
  "first(o)",
  "all(o)",
  "own(o)",
  "[Object.entries(o), Object.values(o), Object.getOwnPropertyNames(o)]",
  "o",
  "({ ...o })",
  "({ b: value(), ...o, a: value() })",
  "rest(o)",
  "assign(o, other)",
  "Object.assign(o, { c: value(), a: value() })",
  "assign(make(), o)",
  "random(20) ? 0 : Bun.gc(true) && 0",
];
const MORE = {
  "": [],
  ", with attributes": [
    "random(20) || Object.freeze(o)",
    "random(20) || Object.seal(o)",
    "random(20) || Object.preventExtensions(o)",
    "Object.defineProperty(o, key(), { value: value(), enumerable: !random(2), writable: true, configurable: true })",
    "Object.getOwnPropertyDescriptor(o, key())",
  ],
  ", with a key that is deleted by name": ["delete o.c"],
  ", in the hands of Bun's own code": [
    "Bun.inspect(o).length",
    "Bun.deepEquals(o, other)",
    "Bun.YAML.stringify(o).replace(/[^a-e:]/g, '')",
    "process.stdin.removeAllListeners.call(emitter(o), key()) && 0",
    "process.stdin.on.call(emitter(o), key(), first) && 0",
  ],
};

const build = (source: string, ...flags: string[]) => buildIn(bunEnv, source, flags);
/** Otherwise, a class only gets such fields if nothing but the engine may delete them. */
const buildRemovable = (source: string, ...flags: string[]) =>
  buildIn({ ...bunEnv, BUN_STATIC_REMOVABLE: "1" }, source, flags);
async function buildIn(env: typeof bunEnv, source: string, flags: string[]) {
  const dir = tempDir("bun-static-removable", { "main.mjs": source });
  const $ = new Bun.$.Shell().cwd(`${dir}`).env(bunEnv);
  const report = await $`${bunExe()} ${join(import.meta.dir, "../cli.ts")} main.mjs -o main ${flags}`.env(env).text();
  expect(report).not.toContain("dynamic");
  return { $, report, [Symbol.dispose]: () => dir[Symbol.dispose]() };
}

describe.concurrent.skipIf(!hasTier)("deleted keys come back at the end", () => {
  const values = Object.entries(VALUES);
  for (const [n, [name, make]] of Object.entries(OBJECTS).entries())
    for (const [k, [suffix, more]] of Object.entries(MORE).entries()) {
      const [kind, value] =
        values[(n + k * (1 + +(process.env.SHIFT ?? 0)) + +(process.env.SHIFT ?? 0)) % values.length];
      // Those programs are not closed.
      if (name.includes("inherit") && suffix.includes("Bun")) continue;
      const steps = [...STEPS, ...more];
      test(`${name} with ${kind}${suffix}`, async () => {
        using program = await buildRemovable(
          `let seed = 1;
          const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 12) % n;
          const key = () => "abcabcde1"[random(9)], value = () => ${value};
          ${make}
          function first(o) { for (const k in o) return k; }
          function all(o) { let text = ""; for (const k in o) text += k; return text; }
          function own(o) { let text = ""; for (const k of Object.keys(o)) text += k; return text; }
          // A closed program does not copy the indices first, which shows if the target refuses one.
          const assign = (to, from) => (Object.isExtensible(to) || !(1 in from)) && Object.assign(to, from);
          const emitter = _events => ({ _events, _eventsCount: 9, _readableState: {} });
          const rest = ({ b, ...others }) => others;
          function step(o, other) { switch (random(${steps.length})) { ${steps.map((step, n) => `case ${n}: return ${step};`).join("\n")} } }
          seed = +process.argv[2] | 0;
          for (let n = 0, other = make(); n < 300; n++) {
            const o = make();
            let line = "";
            for (let k = 0; k < 40; k++)
              try { line += JSON.stringify(step(o, other)) + " "; } catch (error) { line += error.name + " "; }
            (console.log(line), (other = o));
          }`,
          "--check",
          "--without=parts",
        );
        for (let seed = 0; seed < +(process.env.SEEDS ?? 2); seed++) {
          const lines = await program.$`./main ${seed}`
            .env({ ...bunEnv, ...(seed % 2 && { BUN_STATIC_STRESS: "50" }) })
            .text();
          expect(lines.split("\n")).toEqual((await program.$`${bunExe()} main.mjs ${seed}`.text()).split("\n"));
        }
      }, 600_000);
    }
});

test.skipIf(!hasTier)(
  "values with one owner are freed once",
  async () => {
    using program = await buildRemovable(
      `const make = n => ({ a: [n], b: [n + 1], c: [n + 2] }), ring = [];
      let sum = 0;
      for (let n = process.argv.length; n < 20000; n++) {
        const at = n % 13;
        if (n % 11 === 0 || !ring[at]) ring[at] = make(n);
        if (n % 2) delete ring[at]["abcde"[n % 5]];
        if (n % 3) ring[at].a = [n];
        if (n % 7 === 0) ring[at]["abc"[n % 3]] = [-n];
        const b = ring[at].b;
        if (n % 17 === 0) delete ring[at]["bc"[n % 2]];
        sum += (ring[at].a?.[0] ?? 0) + (b?.[0] ?? 0) + (ring[at].c?.[0] ?? 0);
        for (const key of Object.keys(ring[at])) sum = (3 * sum + key.charCodeAt(0)) | 0;
      }
      console.log(sum);`,
      "--check",
    );
    expect(await program.$`./main`.text()).toBe(await program.$`${bunExe()} main.mjs`.text());
  },
  600_000,
);

const withSocket = (body: string) => `const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: {
    open(socket) { ${body} process.exit(0); },
    data() {},
  } });
  Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { data() {} } });`;

describe.concurrent.skipIf(!hasTier)("the data of a socket", () => {
  test("may be changed by Bun's own code, which has only been given the socket", async () => {
    using program = await build(
      withSocket(`socket.data = [];
        const emitter = { _events: socket, _eventsCount: 0, _readableState: {}, listenerCount: () => 0, resume() {} };
        process.stdin.on.call(emitter, "data", () => {});
        console.log(socket.data.length);`),
      "--without=parts",
    );
    expect(await program.$`./main`.text()).toBe("1\n");
  }, 600_000);

  test("has side tables where those are quicker", async () => {
    const literal = (name: string, length: number) =>
      `const ${name} = { ${Array.from({ length }, (_, n) => `${name}${n}: 1`)} };`;
    const source = withSocket(`${["wide", "counted"].map(name => literal(name, 26)).join("")}
      ${["narrow", "deleted", "hidden"].map(name => literal(name, 3)).join("")}
      socket.data = [wide, counted, narrow, deleted];
      for (const key of process.argv) (delete deleted[key], delete hidden[key]);
      console.log(Object.keys(narrow).length, Object.keys(counted).length, Object.keys(hidden).join());`);
    const inTables = (report: string) =>
      report.match(/(?<=\.)(wide|counted|narrow|deleted|hidden)(?=0 \[side table\])/g)?.sort();
    using usual = await build(source, "--without=parts", "--explain");
    expect(inTables(usual.report)).toEqual(["counted", "deleted", "hidden"]);
    using tested = await buildRemovable(source, "--without=parts", "--explain");
    expect(inTables(tested.report)).toBeUndefined();
  }, 600_000);

  test.skipIf(isASAN)(
    "needs no side tables",
    async () => {
      using program = await build(
        withSocket(`const before = process.memoryUsage().rss, rows = [];
        for (let id = 0; id < 1e6; id++) rows.push({ id, tag: id & 7 });
        socket.data = { rows };
        console.log((process.memoryUsage().rss - before) / socket.data.rows.length);`),
        "--without=parts",
      );
      expect(await program.$`./main`.json()).toBeLessThan(70);
    },
    600_000,
  );
});
