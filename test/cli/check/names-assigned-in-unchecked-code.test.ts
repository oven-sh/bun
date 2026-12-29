// Names that are assigned in nodes that are never checked. The assignments of a variable are looked for there, too.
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
  skipLibCheck: true,
};

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "in a with statement, beside a variable without an initializer",
    `declare const o: any;
let v: number;
v;
with (o) {
  missing++;
  [other] = [1];
  read;
}
export {};
`,
    [
      "main.ts(3,1): error TS2454: Variable 'v' is used before being assigned.",
      "main.ts(4,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "main.ts(5,3): error TS2304: Cannot find name 'missing'.",
      "main.ts(6,4): error TS2304: Cannot find name 'other'.",
    ],
  ],
  [
    "in a pattern and a loop in a with statement",
    `declare const o: any;
let v: number;
v;
with (o) {
  ({ missing } = o);
  for (other of o);
}
export {};
`,
    [
      "main.ts(3,1): error TS2454: Variable 'v' is used before being assigned.",
      "main.ts(4,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "main.ts(5,6): error TS18004: No value exists in scope for the shorthand property 'missing'. Either declare one or provide an initializer.",
      "main.ts(6,8): error TS2304: Cannot find name 'other'.",
    ],
  ],
  [
    "in a with statement, beside a captured parameter",
    `declare const o: any;
function f(parameter: number) {
  const g = () => parameter;
  with (o) {
    missing = 1;
  }
}
export {};
`,
    [
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "main.ts(5,5): error TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "in a misplaced default export",
    `let v: number;
v;
function f() {
  export default (missing++);
}
export {};
`,
    [
      "main.ts(2,1): error TS2454: Variable 'v' is used before being assigned.",
      "main.ts(4,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(4,19): error TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "not in the function that declares the variable",
    `declare const o: any;
function f() {
  let v: number;
  v;
}
with (o) {
  missing = 1;
}
export {};
`,
    [
      "main.ts(4,3): error TS2454: Variable 'v' is used before being assigned.",
      "main.ts(6,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(6,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "not if another function has marked the variable's assignments",
    `declare const o: any;
function f() {
  let c: number;
  c;
  v = 1;
  with (o) {
    first = 1;
  }
}
let v = 1;
const g = () => v;
with (o) {
  second = 1;
}
export {};
`,
    [
      "main.ts(4,3): error TS2454: Variable 'c' is used before being assigned.",
      "main.ts(6,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(6,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "main.ts(7,5): error TS2304: Cannot find name 'first'.",
      "main.ts(12,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(12,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "not if an earlier call infers a return type that marks them",
    `declare const o: any;
let v: number;
let x = k();
v;
function k() {
  let c: number;
  v = 1;
  return c;
}
with (o) {
  missing = 1;
}
export {};
`,
    [
      "main.ts(4,1): error TS2454: Variable 'v' is used before being assigned.",
      "main.ts(8,10): error TS2454: Variable 'c' is used before being assigned.",
      "main.ts(10,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(10,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "not if a function that is deferred earlier marks them",
    `declare const o: any;
let v = 1;
let x = k();
const h = () => v;
function k() {
  let c = 1;
  v = 1;
  const g = () => {
    c;
  };
  return g;
}
with (o) {
  missing = 1;
}
export {};
`,
    [
      "main.ts(13,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(13,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
])("%s", async (_, text, errors) => {
  using dir = tempDir("check-names-assigned-in-unchecked-code", {
    "main.ts": text,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts\((\d+),(\d+)\): error .*$/gm);
  const sorted = [...told].sort((a, b) => +a[1] - +b[1] || +a[2] - +b[2] || (a[0] < b[0] ? -1 : 1));
  expect(sorted.map(([line]) => line)).toEqual(errors);
  expect(exitCode).toBe(1);
});
