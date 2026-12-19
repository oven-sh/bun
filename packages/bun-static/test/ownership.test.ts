import { expect, test } from "bun:test";
import { join } from "node:path";
import { run, scratch } from "./fuzzers/parts/batch";
import { lender } from "./parts/lender";
import { hasTier } from "./tier";

async function build(source: string, exe: string, ...flags: string[]) {
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--sealed", ...flags];
  const { out, errors, code } = await run(command, {}, 600);
  expect(code, errors).toBe(0);
  return out;
}
async function explain(text: string) {
  using directory = scratch();
  await Bun.write(directory.file("main.mjs"), text);
  return await build(directory.file("main.mjs"), directory.file("exe"), "--explain");
}

test.concurrent.skipIf(!hasTier).each([
  ["objects that are kept in roundabout ways", () => Bun.file(join(import.meta.dir, "parts/borrows.js")).text()],
  ["operands and slow paths of built-ins", () => Bun.file(join(import.meta.dir, "parts/operands.js")).text()],
  ["a random program", async () => lender(1, 20)],
])("%s", async (_, text) => {
  using directory = scratch();
  const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
  await Bun.write(source, await text());
  const { out } = await run([process.execPath, source]);
  for (const flags of [
    ["--record", profile],
    ["--check", "--profile", profile],
    ["--profile", profile],
    ["--check", "--profile", profile, "--with", "records"],
    ["--profile", profile, "--with", "records"],
  ]) {
    await build(source, exe, ...flags);
    const env = { UNSEEN: flags[0] === "--record" ? "" : "1" };
    expect(await run([exe], env)).toMatchObject({ out, errors: "", code: 0 });
  }
});

test.concurrent.skipIf(!hasTier).each(["v.key", "v[3]"])("a store to %s of a primitive keeps nothing", async target => {
  using directory = scratch();
  const [source, exe] = ["main.mjs", "exe"].map(directory.file);
  const cases = ["zero()", "new Map().missing", "typeof n", "n > 3"].map(
    (primitive, k) => `function f${k}(n) {
      const v = ${primitive};
      let refused = 0;
      while (n--) try { ${target} = { n }; } catch (error) { refused += error instanceof TypeError; }
      return refused;
    }
    console.log(f${k}(50 * process.argv.length));`,
  );
  await Bun.write(source, `function zero() { return 0; }\n${cases.join("\n")}`);
  await build(source, exe, "--without", "inference", "--check");
  expect(await run([exe])).toEqual({ out: "100\n".repeat(cases.length), errors: "", code: 0 });
});

test.concurrent.skipIf(!hasTier)("who owns what", async () => {
  const cases = [
    ["n => read({ n })", "owned by the frame"],
    ["n => { const make = () => ({ n }); return make().n; }", "owned by the frame"],
    ["n => { const all = []; while (n--) all.push({ n }); return all.length; }", "owned by the region"],
    [
      "n => { const fill = all => all.push({ n }), all = []; while (n--) fill(all); return all.length; }",
      "owned by the region",
    ],
    ["n => [n, n].map(n => ({ n })).filter(read).length", "owned by the region"],
    ["n => { const o = { n }; o.self = o; return o.self.n; }", "owned by the region"],
    ["n => ({ n, get() { return this.n; } }).get()", "owned by the frame"],
    ["async n => { const o = { n }; await n; read(o); }", "owned by the coroutine"],
    ["n => ({ n })", "traced: goes to an unknown caller"],
    ["n => { for (let last = { n }; n(); ) last = last.rest = n(); }", "owned by the region"],
    ["n => n({ n })", "traced: unknown callee"],
    ["n => { globalThis.kept = { n }; }", "traced: stored in an older object"],
  ];
  const text = await explain(
    cases.map(([code], n) => `globalThis.f${n} = ${code};\n`).join("") + "function read(o) { return o.n; }",
  );
  const verdictAt = (line: number) => RegExp(`:${line}:\\d+: object, (.*?)( \\(| at )`).exec(text)?.[1];
  expect(cases.map(([code], n) => [code, verdictAt(n + 1)])).toEqual(cases);
});

test.concurrent.skipIf(!hasTier)(
  "a function that waits only keeps an argument that may lead to a weak target",
  async () => {
    const cases = [
      ["1", "owned by the frame"],
      ["plain", "owned by the frame"],
      ["target", "traced: may lead to a weak target"],
      ["key", "traced: may lead to a weak target"],
      ["holder", "traced: may lead to a weak target"],
      ["unknown", "traced: may lead to a weak target"],
    ];
    const line = (value: string, n: number) =>
      `async function g${n}(o) { await !o.n; } globalThis.f${n} = unknown => void g${n}({ n: ${value} });\n`;
    const text = await explain(
      cases.map(([value], n) => line(value, n)).join("") +
        `let plain, target, key, holder;
      globalThis.start = () => {
        (plain = [{}]), (target = {}), (key = {}), (holder = (kept => () => kept)(key));
        globalThis.weak = new WeakRef(target);
        return new WeakSet().add(key).has(holder());
      };`,
    );
    const verdictAt = (line: number) => RegExp(`:${line}:\\d+: object, (.*?)( \\(| at )`).exec(text)?.[1];
    expect(cases.map(([value], n) => [value, verdictAt(n + 1)])).toEqual(cases);
  },
);

test.concurrent.skipIf(!hasTier)("a function that waits keeps a weak target in a record", async () => {
  using directory = scratch();
  const [source, exe, profile] = ["main.mjs", "exe", "profile"].map(directory.file);
  await Bun.write(
    source,
    `const weak = [[], []];
    let gate;
    function target(n) { const o = {}; return weak[n].push(new WeakRef(o)), o; }
    class Box { #x; constructor(x) { this.#x = x; } get() { return this.#x; } }
    const embedded = async ({ box }) => { await gate; };
    async function rows(all) { await gate; }
    function listOf(x) { const all = []; return all.push(x), all; }
    async function first() { await embedded({ box: new Box(target(0)) }); }
    function second() { return rows(listOf({ x: target(1) })); }
    setTimeout(async () => {
      let go;
      gate = new Promise(resolve => (go = resolve));
      for (let n = 0; n < 3000; n++) first(), second();
      for (let n = 0; n < 3; n++) await new Promise(resolve => setTimeout(resolve, 2)), Bun.gc(true);
      console.log(weak.map(all => all.filter(it => it.deref()).length).join());
      go();
    });`,
  );
  for (const flag of ["--record", "--profile"]) {
    await build(source, exe, "--without", "inference", "--with", "records", flag, profile);
    expect(await run([exe])).toMatchObject({ out: "3000,3000\n", errors: "", code: 0 });
  }
});

const repeat = (count: number, line: (n: number) => string) =>
  Array.from({ length: count }, (_, n) => line(n)).join("\n");
const PROGRAMS: Record<string, (size: number) => string> = {
  "one list of everything": size =>
    `globalThis.f = x => { const all = []; ${repeat(size, n => `all.push({ k${n}: x });`)} };`,
  "one variable for everything": size =>
    `globalThis.f = x => { let v; while (x()) { ${repeat(size, n => `if (x()) v = { k${n}: x }; x(v.a);`)} } };`,
  "a chain of calls": size =>
    `${repeat(size, n => `function f${n}(x) { return f${n + 1}(f${n + 1}({ k${n}: x })); }`)} function f${size}(x) { return x; } globalThis.f = f0;`,
  "a web of recursions": size =>
    `${repeat(size, n => `function f${n}(x) { return x.a ? f${(n + 1) % size}(x) : f${(7 * n) % size}(x.b ? x : [1]); }`)} globalThis.f = f0;`,
  "one large callee": size =>
    `function large(o) { return [${repeat(size, n => `o.k${n},`)}].length; } ${repeat(size, n => `globalThis.f${n} = x => large({ k${n}: x });`)}`,
  "many suspensions": size =>
    `globalThis.f = async x => { ${repeat(size, n => `const v${n} = [x]; await x;`)} ${repeat(size, n => `x(v${n}.length);`)} };`,
};
test.concurrent.skipIf(!hasTier).each(Object.keys(PROGRAMS))("the work is linear for %s", async name => {
  const work: number[] = [];
  for (const size of [300, 600, 1200]) work.push(+/after (\d+) steps/.exec(await explain(PROGRAMS[name](size)))![1]);
  // A small function may be quadratic, until its budget is spent.
  expect(work[2] / work[1], `${work}`).toBeLessThan(2.5);
});
