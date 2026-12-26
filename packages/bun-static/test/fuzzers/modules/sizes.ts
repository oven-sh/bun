// One construct, very long or very deep, as generated code has them.

import type { Files, Random, Subject } from "./common";

const list = (n: number, make: (k: number) => string, between = "\n") =>
  Array.from({ length: n }, (_, k) => make(k)).join(between);
const nest = (n: number, inner: string, wrap: (inner: string, k: number) => string) =>
  Array.from({ length: n }).reduce<string>((text, _, k) => wrap(text, k), inner);

/** The largest size, and statements that add to "s". "x" is a number from outside. */
const SHAPES: Record<string, [most: number, make: (n: number) => string]> = {
  sum: [5000, n => `s += ${list(n, k => `x * ${k}`, " + ")};`],
  concatenation: [5000, n => `s += (${list(n, k => `"a${k}" + x`, " + ")}).length;`],
  template: [3000, n => `s += \`${list(n, k => `${k}\${x}`)}\`.length;`],
  tagged: [1000, n => `s += ((t, ...v) => t.length + v.length)\`${list(n, k => `${k}\${x}`)}\`;`],
  alternatives: [3000, n => `if (${list(n, k => `x === ${n - k}`, " || ")}) s++;`],
  commas: [5000, n => `${list(n, k => `s += x ^ ${k}`, ", ")};`],
  assignments: [1000, n => `const o = {}; ${list(n, k => `o.p${k} = `, "")}x; s += o.p0;`],
  conditionals: [1000, n => `s += ${list(n, k => `x === ${n - k} ? ${k} :`)} 0;`],
  elseIfs: [1000, n => list(n, k => `if (x === ${n - k}) s += ${k};`, "\nelse ")],
  cases: [10000, n => `switch (x) { ${list(n, k => `case ${n - k}: s += ${k}; ${k % 3 ? "break;" : ""}`)} }`],
  stringCases: [5000, n => `switch ("k" + x) { ${list(n, k => `case "k${n - k}": s += ${k}; break;`)} }`],
  methodChain: [1000, n => `const o = { m(k) { s += k; return this; } }; o${list(n, k => `.m(x + ${k})`)};`],
  optionalChain: [500, n => `const o = { p: null, x }; o.p = x ? o : null; s += o${"?.p".repeat(n)}.x;`],
  calls: [300, n => `const f = k => k + x; s += ${nest(n, "x", e => `f(${e})`)};`],
  arguments: [
    5000,
    n =>
      `function f() { return arguments.length + arguments[x]; } s += f(${list(n, k => `x + ${k}`, ",")}) + Math.max(${list(n, k => `x + ${k}`, ",")});`,
  ],
  parameters: [
    1000,
    n =>
      `function f(${list(n, k => `p${k}`, ",")}) { return ${list(n, k => `p${k}`, "+")}; } s += f(${list(n, k => `x + ${k}`, ",")}) + f.length + f(...Array(${n}).fill(x));`,
  ],
  defaults: [300, n => `function f(p0, ${list(n, k => `p${k + 1} = p${k} + 1`, ",")}) { return p${n}; } s += f(x);`],
  variables: [5000, n => `${list(n, k => `let v${k} = x + ${k};`)} ${list(n, k => `s += v${k};`)}`],
  variablesInLoop: [
    1000,
    n =>
      `${list(n, k => `let v${k} = x + ${k};`)} for (let i = 0; i < x; i++) { ${list(n, k => `if (s++ & 1) v${k} = v${(k + 1) % n};`)} } s += v0;`,
  ],
  objectsInTry: [
    500,
    n =>
      `const f = k => { if (k === ${n}) throw k; return { k }; }; try { ${list(n, k => `const v${k} = f(x + ${k});`)} ${list(n, k => `s += v${k}.k;`)} } catch (e) { s += e; }`,
  ],
  captures: [
    4000,
    n =>
      `${list(n, k => `let v${k} = x + ${k}.5;`)} const all = [() => { ${list(n, k => `s += v${k}${n & 1 ? "++" : ""};`)} }]; all[x >> 8]();`,
  ],
  // See "Known bugs" in README.md for this limit and that of suspendedOperands.
  capturesInHead: [
    1000,
    n =>
      `for (let ${list(n, k => `v${k} = x + ${k}.5`, ",")}; v0 < 4; v0++) [() => { ${list(n, k => `s += v${k};`)} }][x >> 8]();`,
  ],
  suspended: [
    3000,
    n =>
      `function* g() { ${list(n, k => `let v${k} = x + ${k}.5;`)} yield 1; ${list(n, k => `s += v${k};`)} } for (const v of g()) s += v;`,
  ],
  suspendedOperands: [
    900,
    n =>
      `function* g() { s += Math.max(${list(n, k => `x + ${k}.5`, ",")}, (yield 1) ?? 0); } for (const v of g()) s += v;`,
  ],
  yields: [2000, n => `function* g() { ${list(n, k => `yield x + ${k};`)} } for (const v of g()) s += v;`],
  awaits: [
    1000,
    n => `(async () => { ${list(n, k => `const v${k} = await (x + ${k}); s += v${k >> 1};`)} console.log(s); })();`,
  ],
  functions: [
    3000,
    n =>
      `${list(n, k => `function f${k}(a) { return f${k + 1}(a) + ${k}; }`)} function f${n}(a) { return a; } s += f0(x);`,
  ],
  doubling: [
    100,
    n =>
      `${list(n, k => `function f${k}(a) { return a > 50 ? f${k + 1}(a - 1) * 2 : f${k + 1}(a) + 1; }`)} function f${n}(a) { return a; } s += f0(x);`,
  ],
  closures: [3000, n => `for (const f of [${list(n, k => `() => x + ${k}`, ",")}]) s += f();`],
  callbacks: [60, n => nest(n, "s += a0;", (body, k) => `[x].forEach(a${k} => { s += a${k}; ${body} });`)],
  curried: [200, n => `s += (${list(n, k => `a${k} =>`)} ${list(n, k => `a${k}`, "+")})${"(x)".repeat(n)};`],
  elements: [50000, n => `for (const v of [${list(n, k => (k % 50 ? `${k}` : "x"), ",")}]) s += v;`],
  records: [
    5000,
    n => `for (const v of [${list(n, k => `{ id: ${k}, name: "n${k}", tags: [x] }`, ",")}]) s += v.id + v.tags[0];`,
  ],
  shapes: [3000, n => `for (const v of [${list(n, k => `{ p${k}: x, id: ${k} }`, ",")}]) s += v.id;`],
  properties: [
    10000,
    n =>
      `const o = { ${list(n, k => `p${k}: x + ${k}.5`, ",")} }; s += o.p1 + ${n & 1 ? 'o["p" + x] + Object.keys(o).length' : list(Math.min(n, 1500), k => `o.p${k}`, "+")};`,
  ],
  stores: [
    4000,
    n => `function F() { ${list(n, k => `this.p${k} = x + ${k}.5;`)} } s += JSON.stringify(new F()).length;`,
  ],
  spreads: [
    300,
    n =>
      `s += Object.keys({ ${list(n, k => `...(x > ${k % 4} && { p${k}: x })`, ",")} }).length + [${list(n, () => "...[x].slice()", ",")}].length;`,
  ],
  fields: [
    3000,
    n =>
      `class C { ${list(n, k => `${n & 1 ? "#" : ""}p${k} = x + ${k}.5;`)} m() { ${list(n, k => `s += this.${n & 1 ? "#" : ""}p${k};`)} } } [new C()][x >> 8].m();`,
  ],
  methods: [
    3000,
    n => `class C { ${list(n, k => `${k & 1 ? "get " : ""}m${k}() { return ${k}; }`)} } s += new C()["m" + x]();`,
  ],
  heirs: [
    200,
    n =>
      `class C0 { m() { return x; } } ${list(n, k => `class C${k + 1} extends C${k} { p${k} = 1; m() { return super.m() + this.p${k}; } }`)} s += new C${n}().m();`,
  ],
  deepLiteral: [300, n => `s += JSON.stringify(${nest(n, "x", (e, k) => (k & 1 ? `[${e}]` : `{ p: ${e} }`))}).length;`],
  deepPattern: [60, n => `const ${nest(n, "v", e => `[${e} = 0]`)} = ${nest(n, "x", e => `new Set([${e}])`)}; s += v;`],
  widePattern: [
    1500,
    n =>
      `const { ${list(n, k => `p${k} = ${k}`, ",")}, ...rest } = { p1: x, q: 1 }; const [${list(n, k => `v${k}`, ",")}] = [x].values(); s += p1 + p2 + rest.q + v0;`,
  ],
  blocks: [
    500,
    n => nest(n, "s++;", (body, k) => `l${k}: { let v = x + ${k}; if (v < 0) break l${k}; ${body} s += v; }`),
  ],
  loops: [60, n => nest(n, "s++;", (body, k) => `for (let i${k} = 1; i${k} < x; i${k}++) { ${body} if (s) break; }`)],
  iterations: [
    60,
    n =>
      `const set = new Set([x]); out: ${nest(n, "s++;", (body, k) => `for (const v${k} of ${k & 1 ? "set" : "[x]"}) { if (v${k} < 0) break out; ${body} }`)}`,
  ],
  tries: [
    100,
    n => `out: ${nest(n, "s++;", (body, k) => `try { if (x > ${k + 9}) break out; ${body} } finally { s += ${k}; }`)}`,
  ],
  finallies: [
    60,
    n =>
      `const f = k => { if (k > 99) throw k; s += k; }; out: ${nest(n, "s++;", (body, k) => `try { f(x + ${k}); if (x > 9) break out; } finally { ${body} }`)}`,
  ],
  exits: [
    500,
    n =>
      `function* g() { try { ${list(n, k => `if (x === ${n - k}) return ${k}; yield 1;`)} } finally { ${list(n, k => `s += x ^ ${k};`)} } } for (const v of g()) s += v;`,
  ],
  catches: [200, n => nest(n, "s++;", (body, k) => `try { if (x) throw ${k}; } catch (e) { s += e; ${body} }`)],
  usings: [
    200,
    n =>
      `{ const f = k => ({ [Symbol.dispose]() { s = (s * 3 + k) % 9973; } }); ${list(n, k => `using u${k} = f(x + ${k});`)} }`,
  ],
  strings: [
    70000,
    n => `const all = [${list(n, k => `"s${k}"`, ",")}]; s += all[x].length + all.indexOf("s" + (${n} - x));`,
  ],
  longString: [3000000, n => `s += "${(n & 1 ? "a" : "é(").repeat(n)}".charCodeAt(${n} - x);`],
  longName: [
    70000,
    n =>
      `function ${"f".repeat(n)}() { return { ${"p".repeat(n)}: x }; } s += Object.keys(${"f".repeat(n)}())[0].length;`,
  ],
  lines: [100000, n => `${(n & 1 ? "\n" : " ").repeat(n)} s += +new Error().stack.match(/:(\\d+):\\d+/)[1];`],
  patterns: [1000, n => list(n, k => `s += /^a${k}+b?/.test("a" + x);`)],
  symbols: [2000, n => `const o = {}; ${list(n, k => `const y${k} = Symbol(); o[y${k}] = x;`)} s += o[y1];`],
};
const many = (n: number, make: (k: number) => [string, string]) =>
  Object.fromEntries(Array.from({ length: n }, (_, k) => make(k)));
const PROGRAMS: Record<string, [most: number, make: (n: number) => Files]> = {
  imports: [
    1000,
    n =>
      many(n, k => [
        `m${k}.mjs`,
        `${k + 1 < n ? `import { v as w } from "./m${k + 1}.mjs";` : `${n & 1 ? 'import "./m0.mjs";' : ""} const w = process.argv.length;`} export const v = w + 1; ${k ? "" : "console.log(v);"}`,
      ]),
  ],
  requires: [
    500,
    n =>
      many(n, k => [
        `m${k}.cjs`,
        `exports.v = 1 + ${k + 1 < n ? `require("./m${k + 1}.cjs").v` : "process.argv.length"}; ${k ? "" : "console.log(exports.v);"}`,
      ]),
  ],
  diamonds: [
    200,
    n =>
      many(n, k => [
        `m${k}.mjs`,
        `${k + 2 < n ? `import "./m${k + 1}.mjs"; import "./m${k + 2}.mjs";` : n & 1 ? "await 0;" : ""} console.log(${k});`,
      ]),
  ],
  barrels: [
    300,
    n =>
      many(n, k => [
        `m${k}.mjs`,
        k
          ? `${k + 1 < n ? `export * from "./m${k + 1}.mjs";` : ""} export const v${k} = ${k};`
          : 'import * as all from "./m1.mjs"; console.log(Object.keys(all).length);',
      ]),
  ],
  exports: [
    5000,
    n => ({
      "main.mjs": `${n & 1 ? 'const all = await import("./m.mjs");' : 'import * as all from "./m.mjs";'} console.log(all["v" + process.argv.length]);`,
      "m.mjs": list(n, k => `export let v${k} = ${k};`),
    }),
  ],
  data: [
    30000,
    n => ({
      "main.cjs": `${n & 1 ? "console.log(1);" : ""} console.log(require("./d.json")["k" + process.argv.length].a[0]);`,
      "d.json": `{ ${list(n, k => `"k${k}": { "a": [${k}], "b": "t" }`, ",")} }`,
    }),
  ],
};

export function sizes(r: Random): Subject {
  const name = r.pick(process.env.SHAPES?.split(",") ?? [...Object.keys(SHAPES), ...Object.keys(PROGRAMS)]);
  const [most] = SHAPES[name] ?? PROGRAMS[name];
  const edge = 2 ** Math.floor(Math.log2(most) - r.below(3)) + r.below(4) - 2;
  const n = r.pick([edge, edge, most - r.below(2), 4 + r.below(most)]);
  const body = SHAPES[name]?.[1](n);
  const forms = {
    top: `let s = 0; const x = process.argv.length; ${body}\nconsole.log(s);`,
    early: `let s = 0, x = 2; ${body}\nconsole.log(s + process.argv.length);`,
    inner: `function run(x) { let s = 0; ${body}\nreturn s; }\nif (process.env.TRAINING) for (let i = 0; i < 300; i++) run(2);\nconsole.log(run(process.argv.length));`,
    text: `console.log(Function("x" + " ".repeat(process.argv.length), ${JSON.stringify(`let s = 0; ${body}\nreturn s;`)})(2));`,
  };
  const form = r.word(name === "lines" ? "top inner" : "top early inner inner inner text") as "top";
  return {
    cases: [body ? { [r.word("main.mjs main.cjs")]: forms[form] } : PROGRAMS[name][1](n)],
    isIrreducible: true,
    modes: "closed closed closed open linked parts profiled".split(" "),
    note: `${name} ${n} ${form}`,
  };
}
