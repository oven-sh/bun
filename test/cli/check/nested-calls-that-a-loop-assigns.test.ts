import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] },
});

const declarations = `declare function again(): boolean;
declare function id<T>(value: T): T;
declare function make<T>(): T;
declare function same<T>(first: T, second: T): T;
declare function limited<T extends string | number>(callback: (value: T) => T, value: T): T;
declare function parse(value: string): number;
declare function parse(value: number): string;
declare function parse<T>(value: T, other?: T): T;
declare function run<T>(callback: (index: number) => unknown, value: T): T;
`;

async function check(program: string, threads: number) {
  using dir = tempDir("check-nested-calls-in-loops", { "tsconfig.json": tsconfig, "main.ts": program });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from((stdout + stderr).matchAll(/main\.ts\(\d+,\d+\): error (TS\d+: .*)/g), m => m[1].trim());
  return { errors: errors.sort(), exitCode };
}

const nested = (depth: number, innermost: string) =>
  Buffer.alloc(3 * depth, "id(").toString() + innermost + Buffer.alloc(depth, ")").toString();

// Each level took four times as long as the one inside it: ten levels took 5 seconds, and twelve over a minute.
test.each([1, 8])("calls that are 14 deep in an assignment in a loop, at %d threads", async threads => {
  const list = `export function list() {
  let x: any[] | undefined = undefined;
  for (;;) {
    if (again()) break;
    x = [x, ${nested(14, "1")}];
  }
  return run(() => x, 1);
}
`;
  expect(await check(declarations + list, threads)).toEqual({ errors: [], exitCode: 0 });
  const wrong = `export function wrong() {
  let x: any[] | undefined = undefined;
  for (;;) {
    if (again()) break;
    x = [x, id<number>(${nested(14, `"a"`)})];
  }
  return x;
}
`;
  expect(await check(declarations + wrong, threads)).toEqual({
    errors: ["TS2345: Argument of type 'string' is not assignable to parameter of type 'number'."],
    exitCode: 1,
  });
});

test.each([1, 8])("each check of an argument in a loop reports, at %d threads", async threads => {
  const program = `export function assigned() {
  let first = null;
  let second;
  do {
    second = parse(first);
    first = limited(value => value, same(make(), same(first, second)));
  } while (again());
  return first;
}
`;
  expect(await check(declarations + program, threads)).toEqual({
    errors: [
      "TS2345: Argument of type 'string | number | null' is not assignable to parameter of type 'string | number'.",
      "TS2345: Argument of type 'unknown' is not assignable to parameter of type 'string | number'.",
    ],
    exitCode: 1,
  });
});

// The check of the statement, after the loop, resolves each call itself. An argument had the type that the loop's own
// check found for it last: the error was missing in the first program, and reported twice in the second.
test.each([1, 8])("the check after a loop resolves the calls in an argument itself, at %d threads", async threads => {
  const unread = `export function unread() {
  let first = null;
  while (again()) {
    id(first);
    first = limited(value => value, make());
  }
  return first;
}
`;
  const read = `export function read() {
  let first = null;
  let second;
  do {
    second = first;
    first = limited(value => value, second ?? same(make(), make()));
  } while (again());
  return first;
}
`;
  for (const program of [unread, read]) {
    expect(await check(declarations + program, threads)).toEqual({
      errors: ["TS2345: Argument of type 'unknown' is not assignable to parameter of type 'string | number'."],
      exitCode: 1,
    });
  }
});
