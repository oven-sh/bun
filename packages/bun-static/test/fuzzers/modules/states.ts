// Modules that read and change each other's state while they load, in an order that only the run knows.
// The build runs some of them ahead of time, or makes their variables when those are first read.

import type { Files, Random, Subject } from "./common";
import { graphs } from "./graphs";

/** How it is made, read and changed. @ is its name, and # a number. */
const KINDS = [
  ["let @ = #;", "@", "@ += #", "@++"],
  ["var @;", "(@ ?? 0)", "@ ??= #", "[@] = [#]"],
  ["const @ = #;", "@"],
  ['const @ = "s" + #;', "+@.slice(1)"],
  [
    "const @ = { n: # };",
    "(@.n ?? 1)",
    "@.n = #",
    "delete @.n",
    "Object.assign(@, { n: # })",
    "Object.freeze(@)",
    'Object.defineProperty(@, "n", { get: () => 5 })',
  ],
  ["const @ = {};", "Object.keys(@).length", '@["k" + #] = 1', "Object.preventExtensions(@)"],
  ["const @ = Object.freeze({ inner: [#] });", "@.inner.at(-1)", "@.inner.push(#)"],
  ["const @ = [#, 2, 1];", "(@.length + ~~@[0])", "@.push(#)", "@.shift()", "@.sort()", "@.length = 1", "@.fill(#)"],
  ["const @ = new Map([[1, #]]);", "(@.size + ~~@.get(1))", "@.set(1, #)", "@.clear()"],
  ["const @ = new Set([#]);", "[...@].length", "@.add(#)"],
  ["const @ = new WeakMap();", "~~@.get(Math)", "@.set(Math, #)"],
  ["const @ = new Uint8Array([#]);", "@[0]", "@[0] = #", "new DataView(@.buffer).setInt8(0, #)"],
  ["const @ = /a/g;", "@.lastIndex", '@.test("aaa")'],
  ["const @ = new Date(#);", "+@", "@.setTime(#)"],
  ["const @ = (n => by => (n += by))(#);", "@(0)", "@(#)"],
  ["const @ = (v => () => (v ??= { n: # }))();", "@().n", "@().n++"],
  ["const @ = (function* (n) { for (;;) yield n++; })(#);", "@.next().value"],
  ["const @ = [#, 1, 2].values();", "~~@.next().value"],
  ["const @ = new Proxy({ n: # }, { get: t => t.n++ });", "@.n"],
  ["const @ = { n: #, get next() { return this.n++; } };", "({ ...@ }).next", "@.next"],
  ["class @ { static n = #; m() { return 1; } }", "(@.n + new @().m())", "@.n = #", "@.prototype.m = () => 2"],
  ["class @ { static count = 0; id = @.count++; }", "new (class extends @ {})().id"],
  ["function @() { return #; }", "(@() + ~~@.n)", "@ = () => 3", "@.n = #"],
  ["var @ = () => #;", "@()", "@ = () => 4"],
  ["const @ = { __proto__: { n: # } };", "@.n", "Object.setPrototypeOf(@, { n: # })", "Object.getPrototypeOf(@).n++"],
  ['const @ = Symbol.for("@");', "~~globalThis[@]", "globalThis[@] = #"],
  ['const @ = "@";', "~~process.env[@]", "process.env[@] = #"],
  ["const @ = { n: 0 }; Promise.resolve(#).then(n => (@.n = n));", "@.n"],
];

/** Around a cycle, a build in parts has a constant before its turn. */
function program(r: Random, cycles = 0): Files {
  const has = r.features({
    scripts: 0.4,
    cycles,
    input: 0.4,
    changes: 0.7,
    throws: 0.15,
    eager: 0.3,
    lazyRequire: 0.3,
  });
  // A cycle of import and require may end in another order.
  if (has.cycles) has.scripts = has.lazyRequire = false;
  const [kinds, prefix] = [r.times(2, 6, () => r.pick(KINDS)), `v${r.below(1e6)}_`];
  const modules = r.times(2, 5, () => ({
    isScript: has.scripts && r.chance(0.6),
    states: r.times(1, 3, () => r.pick(kinds)),
  }));
  const pathOf = (n: number) => `./m${n}.${modules[n].isScript ? "c" : "m"}js`;
  const files: Files = { "main.mjs": "" };
  modules.forEach(({ isScript, states }, n) => {
    const others = modules
      .keys()
      .filter(k => (k > n || (has.cycles && k < n)) && r.chance(0.6))
      .toArray();
    const lines = others.map(k =>
      isScript ? `const m${k} = require("${pathOf(k)}");` : `import * as m${k} from "${pathOf(k)}";`,
    );
    const known = others.flatMap(k =>
      modules[k].states.map((kind, at) => ({
        kind,
        name: `${has.lazyRequire && r.chance(0.3) ? `require("${pathOf(k)}")` : `m${k}`}.${prefix}${k}${at}`,
      })),
    );
    const fill = (text: string, name: string): string =>
      text.replaceAll("#", () => `(${number()})`).replaceAll("@", name);
    const read = ({ kind, name } = r.pick(known)) => fill(kind[1], name);
    // By the rule of --sealed, a declaration does not depend on a change at run time to an object of another module.
    const readable = () => known.filter(({ kind, name }) => cycles || !name.includes(".") || KINDS.indexOf(kind) < 4);
    const number = () =>
      r.choose(
        [3, () => `${r.below(50)}`],
        [readable().length && 3, () => read(r.pick(readable()))],
        [has.input && 0.5, () => "process.argv.length"],
      );
    function change({ kind, name } = r.pick(known)) {
      const text = r.pick(kind.slice(kind[2] ? 2 : 1));
      return (
        fill(name.includes(".") && /^\[?@[ +\]]/.test(text) ? `${name.replace(/\w+$/, "change")}()` : text, name) + ";"
      );
    }
    const names = states.map((kind, at) => {
      const name = `${prefix}${n}${at}`;
      const alias = r.chance(0.3) && readable().find(other => other.kind === kind && /^c/.test(kind[0]));
      lines.push(alias ? `const ${name} = ${alias.name};` : fill(kind[0], name));
      known.push({ kind, name });
      if (has.changes && r.chance(0.4))
        lines.push(r.pick(["@", "@", "try { @ } catch {}", `if (${number()} & 1) @`]).replace("@", () => change()));
      if (has.throws && r.chance(0.2)) lines.push(`if (${number()} & 1) throw new RangeError();`);
      return name;
    });
    lines.push(
      `function change() { ${r.times(1, 3, () => change()).join(" ")} }`,
      `function read() { return [${known.map(read)}].join(); }`,
    );
    files[pathOf(n).slice(2)] =
      `"use strict"; // kept\n${lines.join("\n")}\n${isScript ? "module.exports =" : "export"} { ${names}, change, read };\n`;
  });
  const load = (n: number) => (r.chance(0.6) ? `require("${pathOf(n)}")` : `(await import("${pathOf(n)}"))`);
  const steps = [
    ...r.times(1, 7, () => `${load(r.below(modules.length))}${r.pick([".change()", ".change()", ".read()", ".none"])}`),
    ...modules.map((_, n) => `${load(n)}.read()`),
  ];
  files["main.mjs"] = `${has.eager ? `import "${pathOf(r.below(modules.length))}";` : ""}
const steps = [${steps.map(step => `async () => ${step}`).join(",\n")}];
(async (out = []) => { for (const step of process.env.TRAINING ? steps.reverse() : steps) out.push(await step().catch(e => "!" + e.name)); console.log(out.join(" ")); })(); export {}; // kept\n`;
  return files;
}

/** Each in a directory of its own. The reference is their bundle. */
export const together = (cases: Files[]): Subject => ({
  cases,
  modes: ["unbundled", "unbundledProfiled"],
  join: cases => ({
    "all.mjs": `const loads = [${cases.map((files, n) => `() => import("./${n}/${Object.keys(files)[0]}")`)}];
      let current, lines;
      globalThis.$print = (n, text) => n === current && lines.push(text);
      for (const name of ["unhandledRejection", "uncaughtException"]) process.on(name, () => {});
      for (current = +process.env.FROM || 0; current < loads.length; current++) {
        lines = [];
        try { await loads[current](); } catch (e) { lines.push("!" + e?.name); }
        for (const turn of [1, 2]) await new Promise(resolve => setTimeout(resolve, 2));
        console.log("#" + current, lines.join().replaceAll("\\n", " "));
      }`,
    ...Object.fromEntries(
      cases.flatMap((files, n) =>
        Object.entries(files).map(([name, text]) => [`${n}/${name}`, text.replaceAll("console.log(", `$print(${n}, `)]),
      ),
    ),
  }),
});

export const states = (r: Random): Subject =>
  r.chance(0.2)
    ? together(r.times(150, 150, () => program(r)))
    : { cases: [program(r, 0.2)], modes: ["closed", "closed", "open", "linked"] };
/** Those of graphs.ts that the bundler takes. */
export const forests = (r: Random): Subject =>
  together(
    r
      .times(120, 120, () => graphs(r, 0).cases[0])
      .filter(files => !/eval\(|argv\[9\]|import\.meta/.test(Object.values(files).join())),
  );
