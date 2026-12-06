import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

const compilerOptions = {
  strict: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  noEmit: true,
  skipLibCheck: true,
  lib: ["esnext"],
  types: [],
};

async function expectErrors(files: Record<string, string>, errors: string[]) {
  using dir = tempDir("bun-check-limits-in-parameters", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["main.ts"] }),
    ...files,
  });
  const check = async (threads: number) => {
    await using proc = spawn({
      cmd: [bunExe(), "check", "--threads", String(threads)],
      cwd: String(dir),
      env: { ...bunEnv, AGENT: "0", GITHUB_ACTIONS: undefined, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const found = (stdout + stderr).match(/^\w+\.ts\(\d+,\d+\): error TS\d+/gm);
    return { threads, errors: found?.sort(), exitCode };
  };
  for (const threads of [1, 2, 8, 32]) {
    for (const result of await Promise.all([check(threads), check(threads), check(threads)])) {
      expect(result).toEqual({ threads, errors: errors.toSorted(), exitCode: 1 });
    }
  }
}

const ring = (member: string) => `import "./value";
export interface Ant<T> { of: IsBee<Ant<Bee<string, number>>>; }
export interface Bee<T, U> { self: IsBee<this>; ${member} }
export type IsBee<X> = X extends Bee<string | number, any> ? { yes: 1 } : { no: 2 };
`;
const value = `import type { Ant, Bee, IsBee } from "./ring";
export type Found = Bee<{ a: 1; b: 2 }, "a"> extends Bee<infer W, any> ? W : 0;
export const value: Found = 1;
`;
const one = "call: (x: IsBee<Ant<string>>) => IsBee<Ant<T>>;";
const none = "export const none: () => void = (null! as Ant<string>).none;\n";
const limit = ["value.ts(3,14): error TS2322", "value.ts(3,21): error TS2589"];

describe("a limit in the type of a parameter that is compared is reported once", () => {
  test.each([
    ["no other error", { "ring.ts": ring(one), "value.ts": value, "main.ts": `import "./ring";\n` }, limit],
    [
      "errors after the limit",
      {
        "ring.ts": ring(one),
        "value.ts": `${value}export const again: Found = 2;\nexport const text: string = 1;\n`,
        "main.ts": `import "./ring";\n`,
      },
      [...limit, "value.ts(4,14): error TS2322", "value.ts(5,14): error TS2322"],
    ],
  ])("%s", (_, files, errors) => expectErrors(files, errors), longLimit);

  test.each([
    one,
    "call: (x: IsBee<Ant<string>>, y: number) => T;",
    "call: (y: number, x: IsBee<Ant<string>>) => T;",
    "call: (x: IsBee<Ant<string>>, y: IsBee<Ant<number>>) => T;",
    "call: (a: string, b: T, x: IsBee<Ant<string>>) => void;",
    "call: (...x: IsBee<Ant<string>>[]) => T;",
    "call: (a: string, x?: IsBee<Ant<string>>) => T;",
    "call: (this: Bee<T, U>, x: IsBee<Ant<string>>) => T;",
    "call: <V>(x: IsBee<Ant<string>>, v: V) => T;",
    "call(x: IsBee<Ant<string>>, y: string): T;",
    "call: new (x: IsBee<Ant<string>>, y: string) => T;",
    "(a: string, x: IsBee<Ant<string>>): T;",
  ])(
    "%s",
    member =>
      expectErrors(
        {
          "ring.ts": ring(member) + none,
          "value.ts": value,
          "main.ts": `import type { Ant } from "./ring";\n`,
        },
        [...limit, "ring.ts(5,56): error TS2339"],
      ),
    longLimit,
  );
});
