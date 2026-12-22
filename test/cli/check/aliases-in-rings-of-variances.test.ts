// Two generic types whose members ask for each other through conditional type aliases. Measuring the variances of one measures the other, and then starts again at the type
// that is declared first. What an alias got inside, where a type that is being measured has no variances yet, was kept, although the outer evaluation gets another type
// and TypeScript keeps that one. And the variances that such a start measured were measured again. Both gave errors that TypeScript doesn't report.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const declarations = [
  "export type IsShelf<X> = X extends Shelf<number> ? { shelf: 1 } : { notShelf: 1 };",
  "export interface Shelf<T> { put: (x: T) => void; kind: IsBook<Book<string>>; }",
  "export type IsBook<X> = X extends Book<number> ? { book: 1 } : { notBook: 1 };",
  "export interface Book<T> { read: (x: T) => void; kind: IsShelf<Shelf<string>>; on: Shelf<T>; }",
];
const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, target: "esnext", module: "preserve", noEmit: true, lib: ["esnext"], types: [] },
  files: ["main.ts"],
});

const orders = declarations.flatMap((first, i) => {
  const others = declarations.filter((_, at) => at !== i);
  return others.flatMap(second => {
    const [third, fourth] = others.filter(it => it !== second);
    return [
      [first, second, third, fourth],
      [first, second, fourth, third],
    ];
  });
});

// Whether `kind` is also told to reference itself (TS2502) depends on the version of TypeScript. The TS2322 errors are those of TypeScript 7.0.2.
const assignmentErrors = async (lines: string[]) => {
  using dir = tempDir("check-aliases-in-rings", { "main.ts": lines.join("\n") + "\n", "tsconfig.json": tsconfig });
  const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect(exitCode).toBe(stdout.includes("error TS") ? 1 : 0);
  return [...stdout.matchAll(/^main\.ts\(\d+,\d+\): error TS2322: (.*)$/gm)].map(([, message]) => message);
};

test.concurrent.each(orders.map((order, i) => [i, order] as const))("order %d", async (_, order) => {
  const wide = "export function wideBook(wide: Book<string | number>): Book<string> { return wide; }";
  expect(await assignmentErrors([...order, wide])).toEqual([]);
  const value = "export const m: never = null! as IsShelf<Shelf<string>>;";
  expect(await assignmentErrors([...order, value])).toEqual([
    "Type '{ notShelf: 1; }' is not assignable to type 'never'.",
  ]);
});
