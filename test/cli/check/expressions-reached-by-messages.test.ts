// TypeScript only checks what a misplaced `export default` exports if something resolves it. Here it's a message about a type that
// isn't iterable, which prints the type. `bun check` always checks it, except a name that's found.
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

// The other errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "a heritage clause",
    `function f() {
  [...f];
  export default (class extends 1 {});
}
export {};
`,
    [
      "main.ts(2,7): error TS2488: Type '{ (): void; default: typeof (Anonymous class); }' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "main.ts(3,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(3,33): error TS2507: Type '1' is not a constructor function type.",
    ],
  ],
  [
    "a property and a name",
    `function f() {
  const [a] = f;
  export default ((1).q + missing);
}
export {};
`,
    [
      "main.ts(2,9): error TS2488: Type '{ (): void; default: any; }' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "main.ts(3,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(3,23): error TS2339: Property 'q' does not exist on type '1'.",
      "main.ts(3,27): error TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "the body of an arrow function",
    `function f() {
  [...f];
  export = (x: string) => x.q;
}
export {};
`,
    [
      "main.ts(2,7): error TS2488: Type '{ (): void; \"export=\": (x: string) => any; }' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "main.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(3,29): error TS2339: Property 'q' does not exist on type 'string'.",
    ],
  ],
  [
    "not the members of a class",
    `function f() {
  [...f];
  export default (class { m() { (1).q; } static x = missing; });
}
export {};
`,
    [
      "main.ts(2,7): error TS2488: Type '{ (): void; default: typeof (Anonymous class); }' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "main.ts(3,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(3,37): error TS2339: Property 'q' does not exist on type '1'.",
      "main.ts(3,53): error TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "not an expression that the message doesn't print",
    `function f() {
  const [a] = 1;
  export default ((1).q);
}
export {};
`,
    [
      "main.ts(2,9): error TS2488: Type '1' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "main.ts(3,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(3,23): error TS2339: Property 'q' does not exist on type '1'.",
    ],
  ],
  [
    "no message of its own",
    `function f() {
  [...f];
  export default ([...f]);
}
export {};
`,
    [
      "main.ts(2,7): error TS2488: Type '{ (): void; default: any[]; }' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "main.ts(3,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(3,23): error TS2488: Type '{ (): void; default: any[]; }' must have a '[Symbol.iterator]()' method that returns an iterator.",
    ],
  ],
  [
    "not what a void expression defers",
    `function f() {
  [] = { f };
  {
    export default (void (function* () { yield* 1; }));
  }
}
`,
    [
      "main.ts(2,3): error TS2488: Type '{ f: { (): void; default: undefined; }; }' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "main.ts(4,5): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(4,49): error TS2488: Type '1' must have a '[Symbol.iterator]()' method that returns an iterator.",
    ],
  ],
  [
    "not what an untyped call's void expression defers",
    `declare const o: any;
function f() {
  [] = { f };
  {
    export default (missing(void (async function* () { yield* 1; })));
  }
}
`,
    [
      "main.ts(3,3): error TS2488: Type '{ f: { (): void; default: any; }; }' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "main.ts(5,5): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(5,21): error TS2304: Cannot find name 'missing'.",
      "main.ts(5,63): error TS2504: Type '1' must have a '[Symbol.asyncIterator]()' method that returns an async iterator.",
    ],
  ],
])("%s", async (_, text, errors) => {
  using dir = tempDir("check-expressions-reached-by-messages", {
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
