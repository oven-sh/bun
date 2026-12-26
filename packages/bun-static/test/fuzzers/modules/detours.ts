// Code that only runs at run time changes an object of the build by some detours, and a later declaration reads it.
// All of them are among those that README.md says a sealed build finds.

import type { Files, Random, Subject } from "./common";
import { together } from "./states";

/** A statement, and the declarations that it needs. It gets from the object @ to "x#", and goes on with %. */
export const DETOURS: [statement: string, declarations?: string][] = [
  ["const x# = @; %"],
  ["let x#; x# = @; %"],
  ["const x# = process.argv.length ? @ : {}; %"],
  ["const x# = process.argv[9] ?? @; %"],
  ["const { key: x# } = { key: @ }; %"],
  ["const [x#] = [@]; %"],
  ["for (const x# of [@]) { % }"],
  ["for (const [, x#] of Object.entries({ key: @ })) { % }"],
  ["Object.values({ ...{ key: @ } }).forEach(x# => { % });"],
  ["const x# = [@].find(Boolean); %"],
  ["((x#) => { % })(@);"],
  ["function local#(x#) { % } local#(@);"],
  ["named#(0, @);", "function named#(_, x# = {}) { % }"],
  ["named#.call(@);", "function named#() { const x# = this; % }"],
  ["new Class#(@);", "class Class# { constructor(x#) { % } }"],
  ["tools#.method#(@);", "const tools# = { method#(x#) { % } };"],
  ["new Class#().open#(@);", "class Class# { open#(x) { this.~hidden(x); } ~hidden(x#) { % } }"],
];
/** The declarations of an object, the way to it, and how it is read. Without a way, the last is what changes it. */
export const OWNERS: [declarations: string, way: string, read: string, change?: string][] = [
  ["export const o = { n: 1 };", "o", "o.n"],
  ["export const p = { n: 1 }, o = { inner: p };", "o.inner", "p.n"],
  ["export const p = { n: 1 }, o = [p];", "o[0]", "p.n"],
  ["export const p = { n: 1 }, o = new Map([[0, p]]);", "o.get(0)", "p.n"],
  ["export const p = { n: 1 }, q = { p }, o = () => q;", "o().p", "p.n"],
  ["export const p = { n: 1 }, o = process.argv.length ? p : {};", "o", "p.n"],
  ["export const o = { n: 1, update(n) { this.n = n; } };", "", "o.n", "o.update(2)"],
  [
    "class C { ~n = 1; read() { return this.~n; } update(n) { this.~n = n; } } export const o = new C();",
    "",
    "o.read()",
    "o.update(2)",
  ],
  [
    "class C { all = []; put(n) { this.keep(n); } keep(n) { this.all.push(n); } } export const o = new C();",
    "",
    "o.all.length",
    "o.put(2)",
  ],
  ["class C { n = 1; update = n => { this.n = n; }; } export const o = new C();", "", "o.n", "o.update(2)"],
  ["export class o { static n = 1; static update(n) { this.n = n; } }", "", "o.n", "o.update(2)"],
  ["const make = n => [() => n, to => { n = to; }]; export const [p, o] = make(1);", "", "p()", "o(2)"],
  [
    "const make = all => ({ size: () => all.length, grow: n => all.push(n) }); export const o = make([]);",
    "",
    "o.size()",
    "o.grow(2)",
  ],
  ["const make = state => ({ get: () => state }); export const o = make({ n: 1 });", "o.get()", "o.get().n"],
  // What has one holder may be laid out inside of that.
  ["export const o = [{ n: 1 }];", "o[0]", "o[0].n"],
  ["export const o = [{ inner: { n: 1 } }];", "o[0].inner", "o[0].inner.n"],
  ["export const p = Object({ n: 1 }), o = [{ size: 0, inner: p }];", "o[0].inner", "p.n"],
  ["export const o = { rows: [[{ n: 1 }]] };", "o.rows[0][0]", "o.rows[0][0].n"],
  ["export const o = { inner: { n: 1 } };", "o.inner", "o.inner.n"],
  ["export const o = new Map().set(0, { n: 1 });", "o.get(0)", "o.get(0).n"],
  ["class C { inner = { n: 1 }; } export const o = new C();", "o.inner", "o.inner.n"],
  [
    "class C { all = [{ n: 1 }]; update(n) { this.all[0].n = n; } } export const o = new C();",
    "",
    "o.all[0].n",
    "o.update(2)",
  ],
  [
    "const make = () => { const s = { n: 1 }; return [() => s.n, n => { s.n = n; }]; }; export const [p, o] = make();",
    "",
    "p()",
    "o(2)",
  ],
  ["export const o = [{ n: 1 }];", "o[0]", "o.pop().n"],
  ["export const o = new Map([[0, { inner: { n: 1 } }]]);", "o.get(0).inner", "o.get(0).inner.n"],
  ["export const o = new Map([[0, { n: 1 }]]), p = o.get(0);", "o.get(0)", "p.n"],
  ["export const o = new Set([{ inner: { n: 1 } }]);", "[...o][0].inner", "o.values().next().value.inner.n"],
  // Paths that cannot be followed to their ends.
  [
    "class C { all = { rows: [{ inner: { n: 1 } }] }; get(k) { return this.all.rows[k]; } } export const o = new C();",
    "",
    "o.get(0).inner.n",
    "o.get(0).inner.n = 2",
  ],
  [
    "export const o = { a: { b: { c: { d: { e: { f: { g: { n: 1 } } } } } } } }, p = o.a.b.c.d.e.f.g;",
    "",
    "p.n",
    "const x = o.a.b.c.d.e.f; x.g.n = 2",
  ],
  [
    "export const o = { last: { n: 1 } }, p = o.last;",
    "",
    "p.n",
    `const x = o; ${Array.from({ length: 130 }, (_, n) => `x.k${n}?.push(0);`).join(" ")} x.last.n = 2`,
  ],
  ["export const o = [];", "", "o.length", "[].push.apply(o, [2])"],
  ["export const p = { n: 1 }; export class o { id = p.n++; }", "", "p.n", "new o()"],
  ["export const p = { n: 1 }, o = (kept => n => { kept.n = n; })(p);", "", "p.n", "o(2)"],
];
/** What runs the statement %. */
export const CALLERS = [
  "function run() { % } export const done = process.argv.length && run();",
  "export const done = process.argv.length && (() => { % })();",
  "const task = { run() { % } }; export const done = process.argv.length && task.run();",
  "function run() { % } const tasks = [run]; export const done = process.argv.length && tasks[0]();",
  "const later = () => () => { % }, run = later(); export const done = process.argv.length && run();",
  "export const done = process.argv.length && [0].reduce(() => { % }, 0);",
];
export const PLACES = ["alone", "own", "imported", "job", "required", "awaited", "then", "commonjs"];

export function programOf(
  [declarations, way, read, change]: (typeof OWNERS)[0],
  detours: typeof DETOURS,
  caller: string,
  place: string,
): Files {
  const helpers: string[] = [];
  function from(object: string, n: number): string {
    if (n === detours.length) return `${object}.n = 2;`;
    const rest = from("x" + n, n + 1);
    const [statement, helper] = detours[n].map(text =>
      text!.replaceAll("#", `${n}`).replace("@", object).replace("%", rest),
    );
    return (helpers.push(helper ?? ""), statement);
  }
  const changing = way ? from(way, 0) : change + ";";
  const [head, seen] = [`import { o } from "./a.mjs";`, `export const seen = [${read}].join();`];
  const shown = 'import("./c.mjs").then(c => console.log(c.seen))';
  const [tools, calling] = [helpers.join(" "), caller.replace("%", changing)];
  const files: Files = {
    "main.mjs": "",
    "a.mjs": declarations,
    "c.mjs": `import { ${read[0]} } from "./a.mjs"; ${seen}`,
    ...(
      {
        alone: { "main.mjs": `${declarations} ${tools} ${calling} ${seen} console.log(seen);` },
        own: { "main.mjs": shown, "c.mjs": `${declarations} ${tools} ${calling} ${seen}` },
        imported: { "main.mjs": `${head} ${tools} ${calling} ${shown}` },
        job: { "main.mjs": `${head} ${tools} Promise.resolve().then(() => { ${changing} }).then(() => ${shown});` },
        required: { "main.mjs": `const { o } = require("./a.mjs"); ${tools} ${calling} ${shown}` },
        awaited: {
          "main.mjs": `${tools} (async () => { const { o } = await import("./a.mjs"); ${changing} ${shown} })();`,
        },
        then: { "main.mjs": `${tools} import("./a.mjs").then(({ o }) => { ${changing} ${shown} });` },
        commonjs: {
          "main.mjs": `import "./b.cjs"; ${shown}`,
          "b.cjs": `const { o } = require("./a.mjs"); ${tools} ${changing}`,
        },
      } as Record<string, Files>
    )[place],
  };
  return Object.fromEntries(Object.entries(files).map(([name, text]) => [name, `${text}`.replaceAll("~", "#")]));
}

const program = (r: Random) =>
  programOf(
    r.pick(OWNERS),
    r.times(0, 3, () => r.pick(DETOURS)),
    r.pick(CALLERS),
    r.pick(PLACES),
  );
export const detours = (r: Random): Subject =>
  r.chance(0.5)
    ? { ...together(r.times(100, 100, () => program(r))), isIrreducible: true }
    : { cases: [program(r)], modes: ["sealed"], isIrreducible: true };
