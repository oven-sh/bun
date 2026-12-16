// A missing name makes the checker resolve `export default slice.reducer`, while the type of `slice` is being inferred.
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

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "a type in an assertion",
    "const slice = createSlice({ initialState: { todos: [] as Todo[] } });",
    ["a.ts(2,58): error TS2304: Cannot find name 'Todo'."],
  ],
  [
    "a type argument",
    "const slice = createSlice<State>({ initialState: { todos: [] } });",
    ["a.ts(2,27): error TS2304: Cannot find name 'State'."],
  ],
  [
    "a namespace",
    "const slice = createSlice({ initialState: {} as Todos.State });",
    ["a.ts(2,49): error TS2503: Cannot find namespace 'Todos'."],
  ],
  [
    "a type that an object satisfies",
    "const slice = createSlice({ initialState: { todos: [] } satisfies State });",
    ["a.ts(2,67): error TS2304: Cannot find name 'State'."],
  ],
  [
    "a type whose error is ignored",
    "// @ts-ignore\nconst slice = createSlice({ initialState: { todos: [] as Todo[] } });",
    [],
  ],
])("%s", async (_, slice, errors) => {
  using dir = tempDir("check-missing-types", {
    "a.ts": `declare function createSlice<S>(options: { initialState: S }): { reducer: (state: S) => S };
${slice}
export default slice.reducer;
`,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).match(/^a\.ts\(\d+,\d+\): error .*$/gm) ?? []).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
