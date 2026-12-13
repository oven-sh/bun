// In a cycle, a call returns `any`, and so do the elements of a pattern that destructures it. They're checked only once. Errors were reported about the
// type that the function has after the cycle, such as TS2339 for a property that it doesn't have.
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
const circularReturn = (name: string) =>
  `error TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;
const circular = (name: string) =>
  `error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;
const nonexistent = "error TS2339: Property 'id' does not exist on type '{ v: any; }'.";

// `list` returns `any` while `find` is resolved, and then `{ v: any }`.
const functions = (
  declaration: string,
  returned = "id, n, lists: [c].map(x => x)",
) => `export function find(n: number) { const c = list(n); if (c) { const ${declaration}; return { ${returned} }; } }
function list(n: number) { return { v: find(n) }; }
`;
const inCycle = (column: number, name = "id") => [
  `a.ts(1,17): ${circularReturn("find")}`,
  `a.ts(1,${column}): ${circular(name)}`,
  `a.ts(2,10): ${circularReturn("list")}`,
];

// The program, what TypeScript reports for it, and the options that differ.
const programs: Record<string, { program: string; errors: string[]; noImplicitAny?: boolean }> = {
  "a property": { program: functions("{ id } = list(n)"), errors: inCycle(71) },
  "a property without noImplicitAny": { program: functions("{ id } = list(n)"), errors: [], noImplicitAny: false },
  "a renamed property": { program: functions("{ a: id } = list(n)"), errors: inCycle(74) },
  "a property with a default": { program: functions("{ id = 1 } = list(n)"), errors: inCycle(71) },
  "a property before the rest": { program: functions("{ id, ...rest } = list(n)"), errors: inCycle(71) },
  "an element of an array": { program: functions("[id] = list(n)"), errors: inCycle(70) },
  "an element of an array without noImplicitAny": {
    program: functions("[id] = list(n)"),
    errors: [],
    noImplicitAny: false,
  },
  "two properties": {
    program: functions("{ id, v } = list(n)", "id, v, n, lists: [c].map(x => x)"),
    errors: [
      `a.ts(1,17): ${circularReturn("find")}`,
      `a.ts(1,71): ${circular("id")}`,
      `a.ts(1,75): ${circular("v")}`,
      `a.ts(2,10): ${circularReturn("list")}`,
    ],
  },
  // `list` has its type when `id` is checked: TypeScript 7.1 checks the object that it returns before its return type,
  // and `if (c)` looks in it for a type predicate to narrow `this`. In 7.0.2 `list` is in the cycle, with TS7023.
  "static methods": {
    program: `export class C {
  static list(n: number) { return { v: this.find(n) }; }
  static find(n: number) { const c = this.list(n); if (c) { const { id } = this.list(n); return { id, n, lists: [c].map(x => x) }; } }
}
`,
    errors: [`a.ts(3,10): ${circularReturn("find")}`, `a.ts(3,69): ${nonexistent}`, `a.ts(3,69): ${circular("id")}`],
  },
  // `list` has its type when `id` is checked.
  "a property that's returned last": {
    program: functions("{ id } = list(n)", "n, lists: [c].map(x => x), id"),
    errors: [`a.ts(1,17): ${circularReturn("find")}`, `a.ts(1,71): ${nonexistent}`],
  },
  // The object isn't `any` in the cycle.
  "a property of an object": {
    program: functions("{ id } = { v: list(n) }"),
    errors: [
      `a.ts(1,17): ${circularReturn("find")}`,
      `a.ts(1,71): ${nonexistent}`,
      `a.ts(1,71): ${circular("id")}`,
      "a.ts(1,80): error TS2353: Object literal may only specify known properties, and 'v' does not exist in type '{ id: any; }'.",
      `a.ts(2,10): ${circularReturn("list")}`,
    ],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { program, errors, noImplicitAny = true } = programs[name];
  using dir = tempDir("check-elements-of-patterns-in-cycles", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, noImplicitAny }, files: ["a.ts"] }),
    "a.ts": program,
  });
  for (const threads of [1, 2, 4, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout.split("\n").filter(line => line.includes("error TS"));
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
