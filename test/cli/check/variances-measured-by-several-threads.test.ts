import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  strictPropertyInitialization: false,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["es5"],
  types: [],
};

// The variances of generic types that refer to each other depend on which of them is compared first. That's the one in the first file that compares any
// of them, whichever thread gets there first.
test.concurrent.each(
  [
    [
      "a type whose measurement compares another one's marker types",
      {
        "a.ts": `import { Sink } from "./c";
declare const source: Sink<"">;
const target: Sink<string> = source;
`,
        "b.ts": `import { Source } from "./d";
export interface Watch<T> { (x: { source: Source<(x: T) => void> }): any }
`,
        "c.ts": `import { Source } from "./d";
import { Watch } from "./b";
declare const source: Watch<"">;
const target: Watch<never> = source;
export class Sink<T> { value: T; pipe(x: () => T): () => Source<(x: T) => void> { return null!; } }
`,
        "d.ts": `import { Sink } from "./c";
export interface Source<T> { set: (x: T) => void; sink: () => Sink<T> }
`,
      },
      ["c.ts(4,7): error TS2322: Type 'Watch<\"\">' is not assignable to type 'Watch<never>'."],
    ],
    [
      "a type that only some measurements reach",
      {
        "a.ts": `import { Node } from "./b";
export class Lazy<T> { node: Node<() => T> | null }
export class Later<T> { node: Promise<Node<T>> }
`,
        "b.ts": `import { Later, Lazy } from "./a";
declare const source: Node<never>;
const target: Node<number> = source;
export class Node<T> { next: Later<Lazy<(x: T) => void>>; value: T }
`,
        "c.ts": `import { Later } from "./a";
declare const source: Later<unknown>;
const target: Later<string> = source;
`,
        "d.ts": `import { Lazy } from "./a";
export function f(source: Lazy<number>): Lazy<never> { return source; }
`,
      },
      ["c.ts(3,7): error TS2322: Type 'Later<unknown>' is not assignable to type 'Later<string>'."],
    ],
  ].flatMap(([name, files, errors]) => [1, 2, 8, 64].map(threads => [name, threads, files, errors] as const)),
)("%s, on %d threads", async (_, threads, files, errors) => {
  using dir = tempDir("check-variances-measured-by-several-threads", {
    "tsconfig.json": JSON.stringify({ compilerOptions, include: ["*.ts"] }),
    ...(files as Record<string, string>),
  });
  const { stdout } = await run([bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual(errors as string[]);
});
