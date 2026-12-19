// Programs that are ordinary but for one dimension, as generated code and tables from the build are.

import { Random } from "./programs";

const each = (count: number, form: (n: number) => string, separator = "") =>
  Array.from({ length: count }, (_, n) => form(n)).join(separator);
const locals = (count: number) => each(count, n => `let v${n} = "s" + Z;`);
const uses = (count: number) => each(count, n => `v${n}`, ",");
const walk = (step: string) => `(() => { let n = 0; for (let p = c; p; p = p${step}) n++; return n; })()`;

/** The greatest size, and for a size what the build runs and what is printed. */
const SHAPES: [number, (size: number) => [string, string]][] = [
  [1e5, size => [`let c = null; for (let n = 0; n < ${size}; n++) c = { next: c, n };`, walk(".next")]],
  [1e3, size => [`let c = []; for (let n = 0; n < ${size}; n++) c = [c];`, walk("[0]")]],
  [
    1e5,
    size => [
      `class N { constructor(n) { this.n = n; } } let c = null; for (let n = 0; n < ${size}; n++) c = new N(c);`,
      walk(".n"),
    ],
  ],
  [3e3, size => [`let c = () => 0; for (let n = 0; n < ${size}; n++) { const p = c; c = () => p() + 1; }`, "c()"]],
  [
    1e3,
    size => [`let c = { a: 1 }; for (let n = 0; n < ${size}; n++) c = Object.create(c);`, 'c.a + c["xa".slice(Z + 1)]'],
  ],
  [2e3, size => ["", each(size, n => `Z + ${n}`, "+")]],
  [
    1e3,
    size => [
      `function f(x) { ${each(size, n => `if (x === ${n}) return ${3 * n}; else `)} return 0; }`,
      `f(Z + ${size - 1})`,
    ],
  ],
  [
    300,
    size => [
      `function f(${uses(size)}) { return Z < 0 ? f() : [${uses(size)}].join(); }`,
      `f(${each(size, n => (n % 2 ? "Z + 0.5" : "'s' + Z"), ",")})`,
    ],
  ],
  [900, size => [`function f() { ${locals(size)} return () => [${uses(size)}]; }`, "[f(), f()][Z]().join()"]],
  [900, size => [`function* f() { ${locals(size)} yield 1; yield [${uses(size)}]; }`, "[...f()].join()"]],
  [3e3, size => [`const f = () => ({ ${each(size, n => `k${n}: Z + 0.5`, ",")} });`, "JSON.stringify([f(), f()])"]],
  [3e3, size => [each(size, n => `function f${n}(x) { return ${n + 1 < size ? `f${n + 1}(x)` : "x"} + 1; }`), "f0(Z)"]],
  [300, size => ["", `JSON.stringify(${"{ a: [".repeat(size)}Z${"] }".repeat(size)})`]],
  [
    40,
    size => [
      `function f(s) { ${each(size, n => `for (let i${n} = 0; i${n} < 1 + Z; i${n}++)`)} s++; return s; }`,
      "f(0)",
    ],
  ],
  [
    200,
    size => [
      "class C0 {}" + each(size, n => `class C${n + 1} extends C${n} { a${n} = Z; }`),
      `Object.keys(new C${size}()).join()`,
    ],
  ],
  [
    2500,
    size => [`const l = [${each(size, n => `() => ({ k${n}: Z })`, ",")}];`, `JSON.stringify(l[Z + ${size - 1}]())`],
  ],
  [1e3, size => ["const o = { f() { return this; } };", `typeof o${".f()".repeat(size)}`]],
  [
    24,
    size => [
      "const a = { v: 1 }, f = x => x;",
      each(size, () => "f.call(null, ") + "a.v + Z" + ", ...[Z])".repeat(size),
    ],
  ],
  [
    24,
    size => [
      "const o = { floor: x => x };",
      each(size, n => `${n % 2 ? "o" : "Math"}.floor(`) + "1e9 + Z" + " / 2)".repeat(size),
    ],
  ],
  [24, size => [`function f(${"[".repeat(size)}x${" = []]".repeat(size)}) { return x.length; }`, "f([])"]],
  [
    16,
    size => [
      `function f(s) { ${each(size, n => `for (const x${n} of new Set([Z])) { if (x${n}) return; `)} s++; ${"}".repeat(size)} return s; }`,
      "f(0)",
    ],
  ],
];

export function sized(seed: number) {
  const [most, shape] = SHAPES[seed % SHAPES.length];
  const [early, printed] = shape(Math.ceil(most / (seed < SHAPES.length ? 1 : 1 + new Random(seed).below(12))));
  return `let Z = 0;\n${early}\nZ = process.argv.length - 2;\nconsole.log(${printed});`;
}
