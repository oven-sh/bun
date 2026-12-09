// The type of a getter in a cycle is `any`. While a call in the getter's body is resolved, the getter's type may be computed again, and TypeScript keeps the
// type that is found first. The outer computation replaced it, so errors were reported where `any` is right.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};
const returned = (name?: string) =>
  `error ${name ? `TS7023: '${name}'` : "TS7024: Function"} implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;
const variable = (name: string) =>
  `error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; options?: object; errors?: string[] }> = {
  "a property of the getter's type": {
    files: {
      "a.ts": 'import { o } from "./b";\nexport const v = o.s.missing;\n',
      "b.ts": 'export const o = { get s() { return import("./b").then(m => [m.o].filter(x => x)); } };\n',
    },
    errors: [`b.ts(1,24): ${returned("s")}`],
  },
  "a correct program without noImplicitAny": {
    files: {
      "a.ts": 'import { o } from "./d";\nexport const v = [].reduce(o.s.missing);\n',
      "b.ts": 'import { f } from "./c";\nexport const list = [f].filter(x => x);\n',
      "c.ts": 'export async function f() { const { o } = await import("./d"); return o; }\n',
      "d.ts": 'export const o = { get s() { return import("./b").then(m => m.list); } };\n',
    },
    options: { noImplicitAny: false },
  },
  "a getter and a setter": {
    files: {
      "a.ts": `export const list = [f].map(x => x);
export function f() { return o; }
export const o = { get s() { return Promise.resolve(1).then(() => list); }, set s(x) {} };
export const t: never = o.s;
o.s = 1;
`,
    },
    errors: [
      `a.ts(1,14): ${variable("list")}`,
      `a.ts(3,24): ${returned("s")}`,
      `a.ts(3,61): ${returned()}`,
      "a.ts(4,14): error TS2322: Type 'any' is not assignable to type 'never'.",
    ],
  },
  "an operator whose type doesn't depend on its operand": {
    files: {
      "a.ts": `export function read() { o.s.missing; }
const o = { get s() { return !m; } };
const m = new Map(o.s);
`,
    },
    options: { noImplicitAny: false },
  },
  "a method": {
    files: {
      "a.ts": `export const list = [f].map(x => x);
export function f() { return o; }
export const o = { s() { return Promise.resolve(1).then(() => list); } };
export const t: never = o.s();
`,
    },
    errors: [
      `a.ts(1,14): ${variable("list")}`,
      `a.ts(3,20): ${returned("s")}`,
      `a.ts(3,57): ${returned()}`,
      "a.ts(4,14): error TS2322: Type 'any' is not assignable to type 'never'.",
    ],
  },
  // The setter's parameter has the type that the getter returns.
  "a getter and a setter of a class in JavaScript": {
    files: { "a.js": "class C {\n  get a() { return this.b; }\n  set a(x) { this.b = x; }\n}\n" },
    options: { allowJs: true, checkJs: true },
    errors: [`a.js(2,7): ${returned("a")}`, `a.js(3,14): ${variable("b")}`],
  },
  "a getter with a type": {
    files: {
      "a.ts": `export const list = [f].map(x => x);
export function f() { return o; }
export const o = { get s(): Promise<unknown> { return Promise.resolve(1).then(() => list); } };
export const t: Promise<unknown> = o.s;
`,
    },
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, options, errors = [] } = programs[name];
  using dir = tempDir("check-accessors-that-a-nested-check-assigns", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options }, files: Object.keys(files) }),
    ...files,
  });
  for (const threads of [1, 2, 4, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout
      .split("\n")
      .filter(line => line.includes("error TS"))
      .sort();
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
