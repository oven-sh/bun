// Programs whose annotations are often false. What the solver proves of them has to survive its doubts,
// and to give the output of a build that proves nothing and so checks everything.
// usage: bun test/fuzzers/annotations.ts <first seed> <seeds>. CASES sets the size of a program.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [first = 1, seeds = 1] = process.argv.slice(2).map(Number);
const CASES = +(process.env.CASES ?? 300);
let state = 0;
const below = (n: number) => Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32) * n);
const pick = <T>(all: T[]) => all[below(all.length)];
const some = <T>(count: number, make: (n: number) => T) => Array.from({ length: count }, (_, n) => make(n));

const VALUES: Record<string, string[]> = {
  int: ["n", "-7", "n | 0", "n / 1", "2 ** 31 - 1", "0.5 * 4"],
  number: ["n / 3", "-0", "NaN", "-n >>> 0", "2 ** 31", "n * -0"],
  string: ['"s"', '"t" + n', '"long ".repeat(90) + n'],
  boolean: ["n > 1", "true", "false"],
  null: ["null"],
  undefined: ["undefined", "[, 1][0]"],
  symbol: ["Symbol.iterator", "Symbol()"],
  bigint: ["0n", "BigInt(n) << 70n"],
  function: [
    "() => n",
    "function () { return this; }",
    "Math.abs",
    "new Proxy(() => 1, {})",
    "x => (b = x)",
    "(() => 2).bind()",
  ],
  object: [
    "[n]",
    "{ p: n }",
    "new Map()",
    "/r/",
    "new Proxy({}, {})",
    "new Date(0)",
    "{ get p() { return a; } }",
    "new Uint8Array(1)",
  ],
};
const KEYS = "p q r p q length value stack toString constructor then lastIndex size name push toJSON".split(" ");
/** A, B and C are variables, K a key, V a value, and N a new instance. */
const STEPS = `
A = N; A = N; A = V; A.K = V; A.K = V; A.K = B; A.K = B; A = B.K; A = B.K; A = B?.K?.K; A.K.K = V; A.K++; A.K += V; A.K ??= V; A = n & 1 ? B : C
A = B.K(C); A = B.get(); A = B.get(); A.set(V); A.set(B); A = B.get.call(C); A = B.first; A.first = V; A.get().K = V; A.get().push(V); A.K.push(B); A = B.K[0]
outside.kept = A; A = outside.kept; A = outside.pass(B); outside.set(A, "K", V); outside.set(outside.kept, "K", V); A = outside.get(B, "K"); outside.call(A, "set", V); A = outside.call(B, "get")
A[outside.pass("K")] = V; A = B[outside.pass("K")]; delete A.K; A = "K" in B; A = { ...B }; A = Object.values(B)[0]; ({ K: A } = B); ({ K: A, ...C } = B); [A.K] = [V]; for (const k in B) A = B[k]
Object.assign(A, B); Object.assign(A, { K: V }); A = Object.create(B); A = new Proxy(B, {}); A = JSON.stringify(B); A = structuredClone(B); A = "" + B; A = Array.from(B.length < 9 ? B : [])
Object.defineProperty(A, "K", { value: V }); Object.defineProperty(A, "K", { get: () => V }); Reflect.set(A, "K", V); Reflect.set({}, "K", V, A); Object.freeze(A); Object.seal(A); Error.captureStackTrace(A), delete A.stack
Object.setPrototypeOf(A, { K: V }); A.get && (Object.getPrototypeOf(A).get = () => V); A.get && outside.set(Object.getPrototypeOf(A), "K", V); A = B.get && new B.constructor(V, V, V, V); A.get = () => V
A = Object.getOwnPropertyDescriptor(B, "K").value; A = B.__lookupGetter__("K").call(C); [].push.call(A, V); A = new Stamp(B); A = Stamp.read(B); A = checked(B); A = checked(V); A = checked(outside.kept).K; A = checked(outside.pass(B)); checked(outside.pass(A)).K = V
see(A.K + 1); see(A.K === V); see(typeof A.K); see(!A.K); see(A.K == null); see(A.K.length); see(Array.isArray(A.K)); see(1 / A.K); see(A.K >>> 0); Bun.gc(false)
`
  .trim()
  .split(/; |\n/);

function caseOf(id: number) {
  const names = some(1 + below(3), n => `S${id}_${"xyz"[n]}`);
  function typeOf() {
    const words = new Set(some(1 + below(3), () => pick(Object.keys(VALUES))));
    return !below(6)
      ? []
      : below(3)
        ? [...words]
        : [...words.add("null")].filter(w => w !== "object").concat(pick(names));
  }
  const textOf = (type: string[]) => type.join(" | ") || "any";
  const structs = names.map(name => ({
    name,
    kind: pick(["literal", "literal", "class", "class", "function"]),
    fields: [...new Set(some(1 + below(4), () => pick(KEYS)))].map(key => ({ key, type: typeOf() })),
  }));
  function valueOf(type: string[], depth = 0): string {
    const word = pick(type.length && below(25) ? type : [...Object.keys(VALUES), ...names]);
    return VALUES[word]
      ? `(${pick(VALUES[word])})`
      : depth > 1
        ? "null"
        : instanceOf(structs[names.indexOf(word)], depth + 1);
  }
  const instanceOf = ({ name, kind, fields } = pick(structs), depth = 0) =>
    `${kind === "literal" ? "" : "new "}${name}(${fields.map(f => valueOf(f.type, depth))})`;
  const declarations = structs.map(({ name, kind, fields }) => {
    const isClass = kind === "class";
    const keys = fields.map(({ key }) =>
      isClass && key === "constructor" ? "c" : isClass && !below(6) ? "#" + key : key,
    );
    const marks = (n: number) =>
      (kind !== "literal" && !below(4) ? "private " : "") +
      ((!fields[n].type.length || fields[n].type.includes("undefined")) && below(2) ? "rare " : "") +
      (n && !below(3) ? "readonly " : "");
    const rule = `${name} { ${fields.map((f, n) => `${marks(n)}${keys[n]}: ${textOf(f.type)}`).join(", ")} }`;
    const parameters = keys.map((_, n) => "x" + n);
    if (kind === "literal")
      return `function ${name}(${parameters}) { "use struct ${rule}"; return { ${keys.map((key, n) => `${key}: x${n}`)} }; }`;
    const body = `(${parameters}) { "use class ${rule}"; ${keys.map((key, n) => `this.${key} = x${n};`).join(" ")} }`;
    const [get, set] = [`() { return this.${pick(keys)}; }`, `(v) { this.${keys[0]} = v; }`];
    return isClass
      ? `class ${name} { ${keys.join("; ")}; constructor${body} get${get} set${set} get first${get} set first${set} }`
      : `function ${name}${body} ${name}.prototype.get = function ${get}; ${name}.prototype.set = function ${set};`;
  });
  function stepOf() {
    const [field, variables] = [pick(pick(structs).fields), some(3, () => pick([..."abc"]))];
    const part = (letter: string) =>
      letter === "K"
        ? below(6)
          ? field.key
          : pick(KEYS)
        : letter === "V"
          ? valueOf(below(3) ? field.type : [])
          : letter === "N"
            ? instanceOf()
            : variables["ABC".indexOf(letter)];
    return pick(STEPS).replace(/\b[ABCKVN]\b/g, part);
  }
  const reads = [..."abc"].flatMap(v => [
    `see(${v})`,
    `see(${v}.get())`,
    ...pick(structs).fields.map(f => `see(${v}.${f.key})`),
  ]);
  const steps = [...[..."abc"].map(v => `${v} = ${instanceOf()}`), ...some(1 + below(10), stepOf), ...reads];
  return `${declarations.join("\n")}
run(${id}, n => {
  function checked(v) { "use let v: ${textOf(below(2) ? [pick(names)] : typeOf())}"; return v; }
  let a, b, c;
${steps.map(step => `  try { ${step}; } catch (error) { failed(error); }\n`).join("")}});\n`;
}
const PRELUDE = `
globalThis.outside = { pass: v => v, get: (o, key) => o[key], set: (o, key, v) => (o[key] = v), call: (o, key, v) => o[key](v) };
class Stamp extends class { constructor(o) { return o; } } { #mark = [1]; static read = o => o.#mark; }
let line;
const see = v => void (line += " " + (typeof v === "number" ? 1 / v : typeof v === "boolean" || v === null ? v : typeof v));
const failed = error => void (line += /annotation/.test(error.message) ? " refused" : " error");
function run(id, body) {
  [line, outside.kept] = [id];
  for (let n = 0; n < 14; n++) body(n);
  console.log(line);
}
`;

const directory = mkdtempSync(join(tmpdir(), "bun-static-annotations-"));
async function output(env: object, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: directory, stderr: "pipe", env: { ...process.env, ...env } });
  return (await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).join("");
}
let findings = 0;
for (let seed = first; seed < first + seeds; seed++) {
  state = Bun.hash.crc32(`${seed}`);
  await Bun.write(join(directory, `${seed}.js`), PRELUDE + some(CASES, caseOf).join(""));
  async function linesOf(env: object, ...flags: string[]) {
    const cli = join(import.meta.dir, "../../cli.ts");
    const built = await output(
      { BUN_STATIC_PLAN_ALL: "1", ...env },
      process.execPath,
      cli,
      `${seed}.js`,
      "-o",
      "main",
      "--sealed",
      ...(seed & 1 ? ["--with", "records"] : []),
      ...flags,
    );
    return (built.endsWith("\n0") ? await output(env, "./main") : built).split("\n");
  }
  const report = (text: string) => (findings++, console.log(`${directory}/${seed}.js: ${text.slice(0, 900)}`));
  const expected = await linesOf({}, "--record", `profile${seed}`);
  if (expected.length !== CASES + 1 || expected.at(-1) !== "0") report(expected.slice(-4).join("\n").slice(-800));
  else
    for (const [env, ...flags] of [
      [{ BUN_STATIC_DOUBT: "1" }],
      [{ BUN_STATIC_AUDIT: "1", BUN_STATIC_STRESS: "2000" }, "--check"],
      [{ BUN_STATIC_AUDIT: "1" }, "--profile", `profile${seed}`],
    ] as const) {
      const found = await linesOf(env, ...flags);
      const at = expected.findIndex((line, n) => line !== found[n]);
      if (at >= 0)
        report(
          `${Object.keys(env)} ${flags}\n${expected[at].slice(0, 250)}\n${found[at]?.slice(0, 250)}\n${found.length === expected.length ? "" : found.slice(at + 1).join("\n")}`,
        );
    }
}
if (!findings) rmSync(directory, { recursive: true });
console.log(`${findings} findings in ${CASES * seeds} cases`);
