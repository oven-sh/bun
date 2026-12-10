// Callbacks of a generic call, with parameters whose annotations name the variable that the call initializes.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
};
const createSlice = `declare function createSlice<State, Reducers extends Record<string, (state: State, action: { payload: any }) => State | void>>(
  options: { initial: State; reducers: Reducers },
): { actions: Reducers };
`;

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, boolean, string, string[]]>([
  [
    "a reducer that returns its state",
    false,
    `export const slice = createSlice({
  initial: { count: 1 },
  reducers: {
    set: (state, action: { payload: typeof slice.actions }) => state,
  },
});
`,
    [],
  ],
  [
    "a reducer that reads its state",
    false,
    `export const slice = createSlice({
  initial: { count: 1 },
  reducers: {
    set: (state, action: { payload: typeof slice }) => {
      state.count.toFixed();
    },
  },
});
`,
    [],
  ],
  [
    "a method",
    false,
    `export const slice = createSlice({
  initial: { count: 1 },
  reducers: {
    set(state, action: { payload: typeof slice.actions }) {
      return { count: state.count + 1 };
    },
  },
});
`,
    [],
  ],
  [
    "a reducer that reads a missing property of its state",
    false,
    `export const slice = createSlice({
  initial: { count: 1 },
  reducers: {
    set: (state, action: { payload: typeof slice.actions }) => {
      state.missing;
    },
  },
});
`,
    ["main.ts(8,13): error TS2339: Property 'missing' does not exist on type '{ count: number; }'."],
  ],
  [
    "a reducer that returns its state, under strict",
    true,
    `export const slice = createSlice({
  initial: { count: 1 },
  reducers: {
    set: (state, action: { payload: typeof slice.actions }) => state,
  },
});
`,
    [
      "main.ts(4,14): error TS7022: 'slice' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "main.ts(7,28): error TS2502: 'payload' is referenced directly or indirectly in its own type annotation.",
    ],
  ],
])("%s", async (_, strict, text, errors) => {
  using dir = tempDir("check-callbacks-that-name-the-result", {
    "main.ts": createSlice + text,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, strict } }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts\(\d+,\d+\): error .*$/gm);
  expect(Array.from(told, ([line]) => line)).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
