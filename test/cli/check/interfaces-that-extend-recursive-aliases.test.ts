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

// The type arguments of each alias lead back to it, or to a longer one each time.
test.concurrent.each([
  [
    "an alias in a method that is its own type argument",
    `class C {
  m() {
    type A = Promise<A>;
    interface B extends A { x: 1 }
  }
}
export {};
`,
    [],
  ],
  [
    "an alias in a function that is its own type argument",
    `function f<U>() {
  type A = Promise<A>;
  interface B extends A { x: U }
  return (b: B) => b.x;
}
export const x: (b: never) => string = f<string>();
`,
    [],
  ],
  [
    "an alias that is an array of itself",
    `class C<U> {
  m() {
    type A = A[];
    interface B extends A { x: U }
    return null! as B;
  }
}
export const x: string = new C<string>().m()[0][0].x;
`,
    ["a.ts(8,52): error TS2339: Property 'x' does not exist on type 'A'."],
  ],
  [
    "aliases that are each other's type arguments",
    `type A<T> = Promise<B<T>>;
type B<T> = Set<A<T>>;
interface C<T> extends A<T> { x: T }
export const x = (c: C<string>): number => c.x;
`,
    ["a.ts(4,44): error TS2322: Type 'string' is not assignable to type 'number'."],
  ],
  [
    "an alias whose type argument is longer each time",
    `type A<T> = Promise<A<T[]>>;
interface B<T> extends A<T> { x: T }
export const x = (b: B<string>): number => b.x;
`,
    ["a.ts(3,44): error TS2322: Type 'string' is not assignable to type 'number'."],
  ],
  [
    "an alias in a method whose type argument is longer each time",
    `class C<U> {
  m() {
    type A<T> = Promise<A<T[]>>;
    interface B extends A<U> { x: U }
    return null! as B;
  }
}
export const x: number = new C<string>().m().x;
`,
    ["a.ts(8,14): error TS2322: Type 'string' is not assignable to type 'number'."],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-interfaces-that-extend-recursive-aliases", {
    "tsconfig.json": JSON.stringify({ compilerOptions, include: ["a.ts"] }),
    "a.ts": program,
  });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
    expect({ told, exitCode }).toEqual({ told: errors, exitCode: errors.length ? 1 : 0 });
  }
});
