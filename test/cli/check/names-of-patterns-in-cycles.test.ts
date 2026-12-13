// `const { a, b } = f()` where the return type of `f` depends on `a` and `b`.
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
const circularReturn = (name: string) =>
  `error TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;
const circularName = (name: string) =>
  `error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;

// The errors are those of TypeScript 7.1. TypeScript 7.0.2 reports the same, and TS7022 for `b` of the array pattern.
test.concurrent.each<[string, string, string[]]>([
  [
    "two names of an object pattern",
    `export const load = async () => ({ user: save() });
export const save = async () => {
  const { id, name } = await load();
  return [id, name];
};
`,
    [
      `a.ts(1,14): ${circularReturn("load")}`,
      `a.ts(2,14): ${circularReturn("save")}`,
      `a.ts(3,11): ${circularName("id")}`,
      `a.ts(3,15): ${circularName("name")}`,
    ],
  ],
  // TypeScript 7.1 checks what `first` returns before it resolves the return type of `first`, so the cycle starts at
  // `second`. `first` gets its return type while `a` is resolved, and `b` finds it. In 7.0.2 the cycle starts at
  // `first`, which is still being resolved when `b` asks for its return type, so `b` has TS7022 too.
  [
    "two names of an array pattern",
    `export function first() {
  return [second()];
}
export function second() {
  const [a, b] = first();
  return { a, b };
}
`,
    [
      `a.ts(1,17): ${circularReturn("first")}`,
      `a.ts(4,17): ${circularReturn("second")}`,
      `a.ts(5,10): ${circularName("a")}`,
    ],
  ],
  [
    "a name that's read after the function has its return type",
    `class Box<T> {
  constructor(public value: T) {}
}
const o = { b: () => b(), c: () => c() };
async function b() {
  let { x = 1, y = 2 } = await new Box(b()).value;
  const [p, q] = c();
  return { p, y, q, r: b() };
}
const c = async () => ({ p: o.b() });
export async function a() {
  const { id } = await o.c();
  return [id, id];
}
`,
    [
      `a.ts(4,13): ${circularReturn("b")}`,
      `a.ts(5,16): ${circularReturn("b")}`,
      `a.ts(6,16): ${circularName("y")}`,
      `a.ts(7,10): ${circularName("p")}`,
      `a.ts(10,7): ${circularReturn("c")}`,
    ],
  ],
  [
    "a parameter whose default leads back to it through a loop",
    `declare function id<T>(x: T): T;
function walk(a: number) {
  let x = null;
  while (a) x = read(a);
  return x;
}
const first = (a: number) => id(walk(a));
const value = (a: number, b: any = first(a)) => b;
export function read(a: number, { p = value(1), q = p } = {}) {
  return p;
}
`,
    [],
  ],
  [
    "a constructor's parameter, through the types of the constructor's parameters",
    `export const list = (from = create() ?? "start") => 1;
export class Page {
  constructor({ size = load(), limit = size } = {}) {}
}
const create = (...args: ConstructorParameters<typeof Page>) => 1;
const load = (first = list(1)) => 1;
`,
    [],
  ],
])("%s", async (_, text, errors) => {
  using dir = tempDir("check-names-of-patterns-in-cycles", {
    "a.ts": text,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^a\.ts\((\d+),(\d+)\): error .*$/gm);
  const sorted = [...told].sort((a, b) => +a[1] - +b[1] || +a[2] - +b[2]);
  expect(sorted.map(([line]) => line)).toEqual(errors);
  expect(exitCode).toBe(errors.length > 0 ? 1 : 0);
});
