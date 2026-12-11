// While the return type of a method is resolved, a comparison of the method takes it as `any`. The result stands until the
// comparison that asked for the return type goes on. Other comparisons don't ask again, which would be a cycle.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const declarations = `
declare class Store { first(): First; second(): Second; third(): Third }
declare class First { static create(store: Store): Store }
declare class Second { static create(store: Store): Second }
declare class Third {}
declare class Other { static create(store: Store): Other }
`;
const start = "start() { Other.create(this); }";
const first = "first() { return First.create(this); }";
const second = "second() { return Second.create(this); }";
const third = "third() { return this.first(); }";
const cycle = ["first", "second", "third"];

// The errors are those of TypeScript 7.0.2, all of them TS7023.
test.concurrent.each([
  ["first, second, third", `class Own {\n${[first, second, third].join("\n")}\n}`, []],
  ["first, third, second", `class Own {\n${[first, third, second].join("\n")}\n}`, []],
  ["third, first, second", `class Own {\n${[third, first, second].join("\n")}\n}`, []],
  ["third, second, first", `class Own {\n${[third, second, first].join("\n")}\n}`, []],
  ["second, first, third", `class Own {\n${[second, first, third].join("\n")}\n}`, cycle],
  ["second, third, first", `class Own {\n${[second, third, first].join("\n")}\n}`, cycle],
  ["start, second, third, first", `class Own {\n${[start, second, third, first].join("\n")}\n}`, []],
  ["second, start, third, first", `class Own {\n${[second, start, third, first].join("\n")}\n}`, cycle],
  ["of an object", `const own = {\n${[start, second, third, first].join(",\n")}\n};`, []],
] as [string, string, string[]][])("methods that pass `this` to a function: %s", async (_, statement, expected) => {
  using dir = tempDir("check-return-types-in-resolution", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "main.ts": `${declarations}export ${statement}\n`,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = (stdout + stderr).matchAll(/error TS(?:7023: '(\w+)'|\d+)/g);
  expect([[...errors].map(([all, name]) => name ?? all).sort(), exitCode]).toEqual([expected, expected.length ? 1 : 0]);
});

// The results that follow from such a comparison don't outlast it either. Otherwise the argument would be accepted
// under the rules of TypeScript 7.0.2, which reports the first call only. The errors are those of TypeScript 7.1. It
// reports every call: it doesn't compare `T` with its constraint where a call is resolved again inside its resolution.
test.concurrent("an object that is passed to functions by its own methods", async () => {
  using dir = tempDir("check-return-types-in-resolution", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "main.ts": `
interface Store { first(): First; second: () => Second; third(): Third }
declare class First {}
declare class Second { text: string }
declare class Third { constructor(store: Store); size: number }
declare function toFirst<T extends Store>(store: T): number;
declare function toSecond<T extends Store>(store: T): Second;
declare function make<T>(members: T): T;
export const own = make({
  first() { return toFirst(own); },
  second: () => Math.random() ? toSecond(own) : own.first(),
  third() { return new Third(own); },
});
`,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
  expect([[...errors].map(([, at, code]) => `${at} ${code}`), exitCode]).toEqual([
    ["10,28 TS2345", "11,42 TS2345", "12,30 TS2345"],
    1,
  ]);
});
