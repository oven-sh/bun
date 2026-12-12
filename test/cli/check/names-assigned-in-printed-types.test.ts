// Printing a type looks up the names that are assigned in the function whose parameter the type captures. Two messages deep, TypeScript 7.0
// discards the errors of those lookups and doesn't look the names up again. They're always reported here.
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

const pattern = "{ [(() => value())]: value }";
const error = (column: number, message: string) => `a.ts(1,${column}): error ${message}`;
const key = (column: number) =>
  error(column, "TS2464: A computed property name must be of type 'string', 'number', 'symbol', or 'any'.");
const index = (column: number) => error(column, "TS2538: Type '() => any' cannot be used as an index type.");
const own = (column: number) =>
  error(
    column,
    "TS7022: 'value' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
  );
const notFound = (column: number, name = "missing") => error(column, `TS2304: Cannot find name '${name}'.`);
const printed = [key(14), index(15), own(33)];

// The other errors are those of TypeScript 7.0.2.
test.concurrent.each([
  [`function f(${pattern}) { missing = 1; }`, [...printed, notFound(44)]],
  [
    `function f(${pattern}) { with (value) { missing = 1; } }`,
    [
      ...printed,
      error(44, "TS1101: 'with' statements are not allowed in strict mode."),
      error(44, "TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'."),
      notFound(59),
    ],
  ],
  [`function f(${pattern}) { function g() { missing = 1; } }`, [...printed, notFound(59)]],
  [`function f(${pattern}) { return; missing++; }`, [...printed, notFound(52)]],
  [`function f(${pattern}) { for (missing of []); }`, [...printed, notFound(49)]],
  [`function f(${pattern}) { missing += 1; missing; }`, [...printed, notFound(44), notFound(58)]],
  [`function f(${pattern}) { missing; missing = 1; }`, [...printed, notFound(44), notFound(53)]],
  [`const f = (${pattern}) => { missing = 1; };`, [...printed, notFound(47)]],
  [`class C { m(${pattern}) { missing = 1; } }`, [key(15), index(16), own(34), notFound(45)]],
  ["function f({ [(() => [value()])]: value }) { missing = 1; }", [key(14), index(15), own(35), notFound(46)]],
  [
    `function g(value: number) { (() => value)(); other = 1; } function f(${pattern}) { missing = 1; }`,
    [notFound(46, "other"), key(72), index(73), own(91), notFound(102)],
  ],
  [
    "function f({ [(() => value)]: value }) { missing = 1; }",
    [
      key(14),
      index(15),
      error(
        16,
        "TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      ),
      own(31),
      notFound(42),
    ],
  ],
  [
    "function f(p, { [(() => p(value))]: value }) { missing = 1; }",
    [error(12, "TS7006: Parameter 'p' implicitly has an 'any' type."), key(17), index(18), own(37), notFound(48)],
  ],
  [
    `function f() { let ${pattern} = 0 as any; missing = 1; }`,
    [key(22), error(30, "TS2448: Block-scoped variable 'value' used before its declaration."), notFound(61)],
  ],
])("%s", async (source, expected) => {
  using dir = tempDir("check-names-assigned-in-printed-types", {
    "a.ts": source + "\n",
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = [...(stdout + stderr).matchAll(/^a\.ts\(\d+,(\d+)\): error .*$/gm)];
  const sorted = told.sort((x, y) => +x[1] - +y[1] || (x[0] < y[0] ? -1 : 1));
  expect(sorted.map(([line]) => line)).toEqual(expected);
  expect(exitCode).toBe(1);
});
