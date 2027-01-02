import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { owners } from "./parts/owners";
import { hasTier } from "./tier";

async function build(source: string, exe: string, ...flags: string[]) {
  const command = [
    process.execPath,
    join(import.meta.dir, "../cli.ts"),
    source,
    "-o",
    exe,
    "--sealed",
    "--with=records",
    ...flags,
  ];
  const { out, errors, code } = await run(command, { BUN_STATIC_AUDIT: "1" }, 600);
  expect(code, errors).toBe(0);
  return out;
}

test.concurrent.skipIf(!hasTier).each([
  ["what a record could give away", () => Bun.file(join(import.meta.dir, "parts/records.js")).text()],
  ["a random program", async () => owners(1, 150)],
  [
    "private fields that Bun.deepMatch reads",
    async () => `class A { #p; constructor(x) { this.#p = { x }; } }
      console.log(Bun.deepMatch(new A(1), new A(1)), Bun.deepMatch(new A(1), new A(2)));`,
  ],
  [
    "an element that an array inherits",
    // The seal refuses these stores (breaches.test.ts). Whatever it lets through, the reads have to see.
    async () => `try { Array.prototype.NaN = { a: 2 }; } catch {}
      try { Array.prototype["-1"] = { b: 0, a: 3 }; } catch {}
      const inherited = key => Object.getOwnPropertyDescriptor(Array.prototype, key)?.value.a;
      globalThis.f = n => [{ a: 1 }][n / n - 1]?.a;
      globalThis.g = n => [{ a: 1 }][n - 1]?.a;
      console.log(f(1), f(0) === inherited("NaN"), g(1), g(0) === inherited("-1"));`,
  ],
  [
    "a member that a class inherits",
    async () => `Function.prototype.exposed = function () { return new this(1); };
      class A { constructor(a) { this.a = a; } }
      console.log(new A(2).a, A.exposed());`,
  ],
  [
    "members of a Map that are added to a WeakMap",
    async () => `WeakMap.prototype.forEach = f => f(JSON.parse("1.2345678912345"));
      WeakMap.prototype.clear = function () { this.set(Math, { b: 2, a: "other" }); };
      WeakMap.prototype.values = () => [{ b: 2, a: "value" }];
      WeakMap.prototype.size = "fill";
      globalThis.all = [
        a => new WeakMap().set(Math, { a, b: 1 }).forEach(o => console.log(o.a, o.b)),
        a => (a ? new WeakMap() : new Map()).set(Math, { a, b: 1 }).forEach(o => console.log(o.a, o.b)),
        a => { const w = new WeakMap().set(Math, { a, b: 1 }); w.clear(); return w.get(Math).a; },
        a => { for (const o of new WeakMap().set(Math, { a, b: 1 }).values()) return o.a; },
        a => [{ length: 7, name: a }][new WeakMap().size].name,
      ];
      for (const f of all) console.log(f(process.argv.length));`,
  ],
  [
    "a store into what a later field has",
    async () => `function store(o, x) { o.second.v = x; return o.first; }
      function make(n) { const c = { v: 0, toString: 0 }; store({ first: 1, second: c }, [n]); return c.v; }
      let sum = 0;
      for (let n = 0; n < 3000; n++) { const list = make(n); make(-1); sum += list[0]; }
      console.log(sum);`,
  ],
  [
    "what another part names",
    async () => `const shared = { a: { b: 1 } }; function make() { return { c: shared.a.b }; } make().c;
      ${Array.from({ length: 9 }, (_, n) => `function filler${n}() { return "${"x".repeat(4e4)}"; } globalThis.kept = filler${n};`).join("\n")}
      function show() { console.log(shared, make()); } show();`,
  ],
  [
    "a store that the build does not run",
    async () => `const config = { a: 0, inner: { b: 0, list: [1] } };
      config.inner.list.push(process.argv.length);
      const copy = [config.inner.list.length];
      const other = { inner: { n: 1 } };
      function change() { other.inner.n = process.argv.length; }
      change();
      const twice = [2 * other.inner.n];
      console.log(copy, twice);`,
  ],
])("%s", async (_, text) => {
  using directory = scratch();
  const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
  await Bun.write(source, await text());
  const { out } = await run([process.execPath, source]);
  for (const flags of [["--record", profile], ["--check"], ["--profile", profile]]) {
    await build(source, exe, ...flags);
    expect(await run([exe], {}, 600)).toMatchObject({ out, errors: "", code: 0 });
  }
});

test.concurrent.skipIf(!hasTier).each([
  ["nothing", "", "delete filter find flatMap get has length map pop push reduce set size some"],
  ["a prototype", "BigInt.prototype.toJSON = () => 0;", ""],
])("the built-ins that get records, in a program that adds to %s", async (_, addition, allowed) => {
  const containers = [
    [Array, "[o]"],
    [Map, "new Map().set(0, o)"],
  ] as const;
  const cases = containers.flatMap(([{ prototype }, made]) =>
    Object.entries(Object.getOwnPropertyDescriptors(prototype)).flatMap(([key, { value }]) =>
      (typeof value === "function" ? ["()", "(0)", "(0, o)", "(() => 0)", "(() => 0, 0)"] : [""]).map(call => [
        key,
        `${made}.${key}${call}`,
      ]),
    ),
  );
  using directory = scratch();
  const lines = cases.map(
    ([key, code], n) => `globalThis.f${n} = n => { const o = { in_${key}: n }; ${code}; return o.in_${key}; };`,
  );
  await Bun.write(directory.file("main.mjs"), [addition, ...lines].join("\n"));
  const explained = await build(directory.file("main.mjs"), directory.file("exe"), "--explain");
  expect([...new Set(explained.match(/(?<=record \{ in_)\w+/g))].sort().join(" ")).toBe(allowed);
});

test.concurrent.skipIf(!hasTier)("the declarations that the build runs know that a record may change", async () => {
  const values = [
    ["{ n: 1 }", "@.n"],
    ["[1, 2]", "@[0]"],
    ["new (class { n = 1; })()", "@.n"],
    ["{ inner: { n: 1 } }", "@.inner.n"],
    ["{ list: Array.of(1) }", "@.list[0]"],
    ["[{ n: 1 }]", "@[0].n"],
    ["new Map().set(0, { n: 1 })", "@.get(0).n"],
  ];
  // What the owner of the value has besides, and what a module does that is loaded later.
  const changes = [
    ["", "export const x = [0].map(() => (PLACE = 2));"],
    ["", "const holder = { it: v }; export const x = [0].map(() => (ALIAS = 2));"],
    ["", "if (process.argv.length) PLACE = 2;"],
    ["", "function change() { PLACE = process.argv.length; } export const x = change();"],
    ["", "[0].forEach(() => PLACE++);"],
    ["function change(v) { PLACE = process.argv.length; } globalThis.x = change(v);", ""],
  ];
  const cases = values.flatMap(value => changes.map(change => [...value, ...change]));
  using directory = scratch();
  for (const [n, [value, place, own, later]] of cases.entries()) {
    const head = `import { v } from "./owner${n}.mjs";`;
    const texts = {
      owner: `export const v = ${value}; ${own}`,
      early: `${head} export const read = () => PLACE;`,
      writer: head + later,
      late: `${head} import "./writer${n}.mjs"; const seen = String(PLACE); export const read = () => [seen, PLACE];`,
    };
    for (const [name, text] of Object.entries(texts))
      await Bun.write(
        directory.file(`${name}${n}.mjs`),
        text.replace(/PLACE|ALIAS/g, word => place.replace("@", word === "PLACE" ? "v" : "holder.it")),
      );
  }
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  const lines = cases.map(
    (_, n) => `console.log(${n}, require("./early${n}.mjs").read(), require("./late${n}.mjs").read());`,
  );
  await Bun.write(source, `setTimeout(() => { ${lines.join("\n")} }); export {};`);
  const explained = await build(source, exe, "--without", "linker", "--explain");
  expect(explained.match(/ record \{/g)!.length).toBeGreaterThanOrEqual(cases.length);
  expect(await run([exe])).toMatchObject({ out: (await run([process.execPath, source])).out, errors: "", code: 0 });
});

test.concurrent.skipIf(!hasTier)("the vectors of the benchmark are inside their particles", async () => {
  using directory = scratch();
  const explained = await build(
    join(import.meta.dir, "../bench/programs/particles.ts"),
    directory.file("exe"),
    "--explain",
  );
  expect(explained).toContain("embedded in the field velocity");
});

test.concurrent.skipIf(!hasTier)("what is embedded where", async () => {
  const cases = [
    ["class { #p = { x: 1 }; m() { return this.#p.x++; } }", "embedded in the field #p"],
    [
      "class { #p; constructor(x) { this.#p = { x }; } m(f) { const p = this.#p; this.#p = { x: f() }; return p.x; } }",
      "embedded in the field #p",
    ],
    [
      "class { #p = { x: 1 }; m(f) { const p = this.#p; f(); p.x++; this.#p = { x: 2 }; } }",
      "may be replaced while it is in use",
    ],
    ["class { #p = { x: 1 }; m() { const p = this.#p; return () => p.x; } }", "is kept or compared"],
    ["class { #p = null; m() { this.#p = { x: 1 }; } }", "may be missing"],
    ["() => { const state = { x: 1 }; return () => state.x++; }", "embedded in the closure"],
    ["() => { const state = { x: 1 }; return [() => state.x++, () => state.x]; }", "may be shared"],
    [
      "() => { let last = { x: 1 }; return [x => void (last = { x }), () => last.x]; }",
      "embedded in the captured variable",
    ],
    ["n => { const all = []; while (n--) all.push({ n, m: n }); return i => all[+i].m++; }", "embedded in the array"],
    [
      "(() => { class V { x = 1; add(v) { this.x += v.x; } } class P { a = new V(); b = new V(); } return () => { const p = new P(); p.a.add(p.b); }; })()",
      "embedded in the field a, embedded in the field b",
    ],
    ["async n => (await (async () => ({ late: n }))()).late", "no record"],
    ["n => new WeakMap().set(Math, { n }).get(Math).n", "no record"],
    ["n => { const f = () => [{ n }, n]; const [o, m] = f(); return o.n + m; }", "embedded in the field 0"],
    ["async n => { const { p } = { p: { n }, list: [n] }; await n; return p.n++; }", "may outlive its owner"],
    ["function* (n) { const p = [{ n }][+n]; yield; return p.n; }", "may outlive its owner"],
    ["async n => { const { p } = { p: { n }, list: [n] }; await n; return p.n; }", "embedded in the field p"],
    ["async n => { const o = { p: { n } }, p = o.p; await n; return p.n++ + o.p.n; }", "embedded in the field p"],
    ["async n => { for (const p of [{ n }]) p.n = await n; }", "embedded in the array"],
    ["n => { const o = { n }; return () => o.a ?? o.b ?? o.c ?? o.n; }", "record { n }"],
    ["n => { const o = { n }; return () => (o.a = o.b = o.n); }", "others with more keys"],
    [
      "(() => { class A { n = 1; m() { this.a = this.b = this.c = 1; } } return n => [new A()][+n].m(); })()",
      "others with more keys",
    ],
    ['n => "a" in (n ? { a: 1 } : { b: 2 })', "has a"],
    ["n => { let list = null; while (n--) list = { next: list }; return !list.next; }", "recursive"],
  ];
  using directory = scratch();
  await Bun.write(directory.file("main.mjs"), cases.map(([code], n) => `globalThis.f${n} = ${code};`).join("\n"));
  const lines = (await build(directory.file("main.mjs"), directory.file("exe"), "--explain")).split("\n");
  cases.forEach(([code, verdict], n) =>
    expect(lines.filter(line => line.includes(`main.mjs:${n + 1}:`)).join("\n"), code).toContain(verdict),
  );
});
