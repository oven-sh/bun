// A getter that reads itself through `this` is circular each time it's read, not only the first time.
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
const getter =
  "a.ts(3,7): error TS7023: 'total' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.";
const callback =
  "a.ts(4,46): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.";
const variable = (column: number, name: string) =>
  `a.ts(4,${column}): error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "and in a callback",
    `class Store {
  get total() {
    return { before: this.total, after: call(() => this.total) };
  }
}
`,
    [getter, callback],
  ],
  [
    "and in a callback, in a generic class",
    `class Store<T> {
  get total() {
    return { before: this.total, after: call(() => this.total) };
  }
}
`,
    [getter, callback],
  ],
  [
    "in a pattern",
    `class Store {
  get total() {
    const { count, ...rest } = this.total;
    return { count: 1, before: count, rest };
  }
}
`,
    [getter, variable(13, "count"), variable(23, "rest")],
  ],
  [
    "through another object",
    `class Store {
  get total() {
    return { before: store.total, after: call(() => store.total) };
  }
}
declare const store: Store;
`,
    [getter],
  ],
])("a getter that reads itself %s", async (_, code, errors) => {
  using dir = tempDir("check-getters", {
    "a.ts": `declare function call<T>(callback: () => T): T;\n${code}`,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).match(/^a\.ts\(\d+,\d+\): error .*$/gm)).toEqual(errors);
  expect(exitCode).toBe(1);
});
