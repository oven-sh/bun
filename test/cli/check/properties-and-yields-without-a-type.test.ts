// A property without a type gets the one it has at the end of the constructor, and `yield` the one that the call around its generator expects. If TypeScript needs
// the type before it's known, that's an error. The errors below are those of TypeScript 5.9, 6.0 and 7.0.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  allowJs: true,
  checkJs: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};

test.concurrent.each<[string, string, string, string[]]>([
  [
    "a condition that calls a method of the property",
    "a.ts",
    `export class Cache {
  entries;
  constructor() {
    this.entries = new Map<string, number>();
    if (this.entries.has("a")) this.entries.clear();
  }
}
`,
    [
      "a.ts(2,3): error TS7022: 'entries' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "a loop that calls a method of the private property",
    "a.ts",
    `export class Parser {
  #at;
  constructor(text: string) {
    this.#at = text.length;
    while (this.#at.toFixed()) this.#at--;
  }
}
`,
    [
      "a.ts(2,3): error TS7022: '#at' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "a static block",
    "a.ts",
    `export class Cache {
  static entries;
  static {
    this.entries = new Set<number>();
    if (this.entries.has(1)) this.entries.clear();
  }
}
`,
    [
      "a.ts(2,10): error TS7022: 'entries' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "a property declared in JavaScript",
    "a.js",
    `export class Cache {
  entries;
  constructor() {
    this.entries = new Map();
    if (!this.entries.has("a")) this.entries.set("a", 1);
  }
}
`,
    [
      "a.js(2,3): error TS7022: 'entries' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  ],
  [
    "a property that the constructor declares in JavaScript",
    "a.js",
    `export class Cache {
  constructor() {
    this.entries = new Map();
    if (!this.entries.has("a")) this.entries.set("a", 1);
  }
}
/** @type {string} */
export const size = new Cache().entries.size;
`,
    ["a.js(8,14): error TS2322: Type 'number' is not assignable to type 'string'."],
  ],
  [
    "conditions that call nothing, and calls outside conditions",
    "a.ts",
    `export class Cache {
  entries;
  size;
  constructor() {
    this.entries = new Map<string, number>();
    this.size = 0;
    if (this.entries && this.size > 1) this.entries.clear();
    const isFull = this.entries.has("a");
    if (isFull) this.size++;
    this.entries.set("a", 1);
  }
}
export const size: string = new Cache().size;
`,
    ["a.ts(13,14): error TS2322: Type 'number' is not assignable to type 'string'."],
  ],
  [
    "a yield in the result of its generator",
    "a.ts",
    `declare function run<T>(body: () => T): T;
declare function step<T>(body: () => Generator<unknown, T, string>): T;
run(function* () {
  const value = yield;
  return value;
});
run(function* () {
  const value = yield;
  value;
});
step(function* () {
  const value = yield;
  return value;
});
export {};
`,
    [
      "a.ts(4,17): error TS7057: 'yield' expression implicitly results in an 'any' type because its containing generator lacks a return-type annotation.",
    ],
  ],
])("%s", async (_, file, text, errors) => {
  using dir = tempDir("check-properties-and-yields", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: [file] }),
    [file]: text,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes(": error TS"));
  expect(told).toEqual(errors);
  expect(exitCode).toBe(1);
});
