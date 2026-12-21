// An argument that doesn't fit ends the check of a call's arguments. The functions behind it that depend on their context were only looked at without it, and so a pattern that
// is a parameter of one has the contextual type when the body asks for its elements, and not the type that the pattern implies: errors in the pattern were lost.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const map = "declare function it<T, U>(a: T[], f: (v: T) => U): U[];";
const optional = " declare const k: undefined | (() => 1);";
const last = "declare function it<T, U>(f: (v: T) => U, a: T[]): U[];";
const inObject = "declare function it<T>(a: T[], f: { m(v: T): void }): void;";
const inArray = "declare function it<T>(a: T[], f: ((v: T) => void)[]): void;";
const construct = "declare class It<T> { constructor(a: T[], f: (v: T) => void); }";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  [map, "it(5, ([x]) => x);", ["2,4 TS2345", "2,8 TS2488"]],
  [map, "it(5, ([x]) => { x; });", ["2,4 TS2345", "2,8 TS2488"]],
  [map, "it(5, ({ x }) => x);", ["2,4 TS2345", "2,10 TS2339"]],
  [map, "it(5, async ([x]) => { await x; return x; });", ["2,4 TS2345", "2,14 TS2488"]],
  [map, "it(5, function ([x]) { return x; });", ["2,4 TS2345", "2,17 TS2488"]],
  [map, "it(5, Math.random() ? ([x]) => x : ([y]) => y);", ["2,4 TS2345", "2,24 TS2488", "2,37 TS2488"]],
  [map + optional, "it(5, k || (([x]) => x));", ["2,4 TS2345", "2,14 TS2488"]],
  [map + optional, "it(5, k ?? (([x]) => x));", ["2,4 TS2345", "2,14 TS2488"]],
  [inObject, "it(5, { m: ([x]) => x });", ["2,4 TS2345", "2,13 TS2488"]],
  [inObject, "it(5, { m([x]) { return x; } });", ["2,4 TS2345", "2,11 TS2488"]],
  [inArray, "it(5, [([x]) => x]);", ["2,4 TS2345", "2,9 TS2488"]],
  [construct, "new It(5, ([x]) => x);", ["2,8 TS2345", "2,12 TS2488"]],
  // Nothing asks for an element.
  [map, "it(5, ([x]) => {});", ["2,4 TS2345"]],
  [map, "it(5, ([x]: any) => x);", ["2,4 TS2345"]],
  [map, "it(5, v => v);", ["2,4 TS2345"]],
  // The function is checked when it's returned.
  [map, "it(5, ([x]) => ([y]: any) => [x, y]);", ["2,4 TS2345"]],
  [map, "it(it(5, ([x]) => ([y]: any) => [x, y]), v => v);", ["2,7 TS2345"]],
  // The function comes first.
  [last, "it(([x]) => x, [[1]]);", []],
  [map, "it([[1]], ([x]) => x);", []],
] as const)("%s %s", async (declaration, call, expected) => {
  using dir = tempDir("check-patterns-in-arguments", {
    "main.ts": `${declaration}\n${call}\n`,
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, target: "esnext", module: "preserve", noEmit: true, lib: ["esnext"], types: [] },
      files: ["main.ts"],
    }),
  });
  const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect(
    [...stdout.matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm)].map(([, at, code]) => `${at} ${code}`),
  ).toEqual([...expected]);
  expect(exitCode).toBe(expected.length ? 1 : 0);
});
