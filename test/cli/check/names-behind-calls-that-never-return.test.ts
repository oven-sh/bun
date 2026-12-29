// A name of type any or unknown that is declared behind a call that never returns. Behind a loop it has the type never.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "in a loop, before a loop",
    `declare function fail(): never;
declare function print(...values: any[]): void;
export function run(text: string) {
  fail();
  for (const letter of text) {
    const rest: any = letter;
    for (let i = 0; i < 3; i++) text;
    print(...rest);
    rest.b;
  }
}
`,
    ["(8,14) TS2488", "(9,10) TS2339"],
  ],
  [
    "between two loops",
    `declare function fail(): never;
declare function print(...values: any[]): void;
export function run(text: string) {
  fail();
  const rest: any = text;
  while (text) text;
  const value: unknown = rest;
  while (text) { if (text) break; }
  value.length;
}
`,
    [],
  ],
  [
    "before the call and a loop",
    `declare function fail(): never;
declare function print(...values: any[]): void;
export function run(text: string) {
  const rest: any = text;
  fail();
  while (text) text;
  print(...rest);
  rest.b;
}
`,
    ["(7,12) TS2488", "(8,8) TS2339"],
  ],
  [
    "before a loop",
    `declare function fail(): never;
declare function print(...values: any[]): void;
export function run(text: string) {
  fail();
  const rest: any = text;
  while (text) text;
  print(...rest);
  rest.b;
}
`,
    ["(7,12) TS2488", "(8,8) TS2339"],
  ],
  [
    "no loop",
    `declare function fail(): never;
declare function print(...values: any[]): void;
export function run(text: string) {
  fail();
  const rest: any = text;
  print(...rest);
  rest.b;
}
`,
    [],
  ],
  [
    "behind a loop",
    `declare function fail(): never;
declare function print(...values: any[]): void;
export function run(text: string) {
  fail();
  while (text) text;
  const rest: any = text;
  print(...rest);
  rest.b;
  const value: unknown = rest;
  value.length;
}
`,
    ["(10,3) TS18046"],
  ],
  [
    "unknown, behind a loop",
    `declare function fail(): never;
declare function print(...values: any[]): void;
export function run(text: string) {
  fail();
  const rest: any = text;
  while (text) text;
  const value: unknown = rest;
  value.length;
}
`,
    ["(8,3) TS18046"],
  ],
  [
    "behind a return, read in a method",
    `declare const other: any;
export function run() {
  return;
  let value = 1;
  class Reader {
    read() {
      other.call();
      value;
    }
  }
}
`,
    [],
  ],
  [
    "behind a return, read in a field",
    `declare const other: any;
export function run() {
  return;
  let value = 1;
  class Reader {
    field = (other.call(), value);
  }
}
`,
    [],
  ],
  [
    "behind a return, read in a static field",
    `declare const other: any;
export function run() {
  return;
  let value = 1;
  class Reader {
    static field = (other.call(), value);
  }
}
`,
    [],
  ],
  [
    "behind a return, read in a method of an object",
    `declare const other: any;
export function run() {
  return;
  let value = 1;
  return {
    read() {
      other.call();
      return value;
    },
  };
}
`,
    [],
  ],
  [
    "behind a return, read in a getter of an object",
    `declare const other: any;
export function run() {
  return;
  const value: any = 1;
  const reader = {
    get read() {
      other.call();
      return value;
    },
  };
}
`,
    [],
  ],
  [
    "behind a throw, read in a method",
    `declare const other: any;
export function run() {
  throw new Error();
  const value: any = 1;
  class Reader {
    read() {
      other.call();
      value;
    }
  }
}
`,
    [],
  ],
  [
    "behind an endless loop, read in a method",
    `declare const other: any;
export function run() {
  while (true);
  const value: any = 1;
  class Reader {
    read() {
      other.call();
      value;
    }
  }
}
`,
    [],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-names-behind-calls-that-never-return", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`), exitCode }).toEqual({
    told: errors,
    exitCode: errors.length > 0 ? 1 : 0,
  });
});
