// Each element of a pattern asks for the return type of the function whose call it destructures. Inside that function, each of
// them is circular, not only the first one.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};
const implicitAny = (at: string, name: string) =>
  `a.ts(${at}): error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;
const implicitReturn = (at: string) =>
  `a.ts(${at}): error TS7023: 'find' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "an object",
    `function find() {
  const { id, count } = find();
  return { id: 1, count: 2, before: id, after: count };
}
`,
    [implicitReturn("2,10"), implicitAny("3,11", "id"), implicitAny("3,15", "count")],
  ],
  [
    "an array",
    `function find() {
  const [id, count] = find();
  return [1, id, count] as const;
}
`,
    [implicitReturn("2,10"), implicitAny("3,10", "id"), implicitAny("3,14", "count")],
  ],
  [
    "an awaited object",
    `async function find() {
  const { id, count } = await find();
  return { id: 1, count: 2, before: id, after: count };
}
`,
    [implicitReturn("2,16"), implicitAny("3,11", "id"), implicitAny("3,15", "count")],
  ],
  [
    "the result of a method",
    `class Store {
  find() {
    const { id, count } = this.find();
    return { id: 1, count: 2, before: id, after: count };
  }
}
`,
    [implicitReturn("3,3"), implicitAny("4,13", "id"), implicitAny("4,17", "count")],
  ],
  [
    "the result of a function with a return type",
    `function find(): any {
  const { id, count } = find();
  return { id, count };
}
function load() {
  const { id, count } = find();
  return { id, count };
}
load();
`,
    [],
  ],
])("a pattern that destructures %s", async (_, code, errors) => {
  using dir = tempDir("check-destructured-calls", {
    "a.ts": `export {};\n${code}`,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).match(/^a\.ts\(\d+,\d+\): error .*$/gm) ?? []).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
