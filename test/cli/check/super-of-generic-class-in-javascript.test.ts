// A JavaScript class can extend a generic class without type arguments. No constructor takes that many, so TypeScript doesn't check the arguments of `super`.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const declarations = `export declare class Cache<K, V> {
  constructor(options: { max: number; sizeOf?: (value: V, key: K) => number });
}
`;

const source = `import { Cache } from "./cache";
export class WithoutTypes extends Cache {
  constructor(config = {}) {
    super({ max: config.max, sizeOf: value => value.length });
  }
}
/** @extends {Cache<string, string>} */
export class WithTypes extends Cache {
  constructor(config = {}) {
    super({ max: config.max, sizeOf: value => value.length });
  }
}
export class NotANumber extends Cache {
  constructor(max = 1) {
    super({ max: max.limit });
  }
}
`;

test.each([
  {
    strict: true,
    errors: [
      "a.js(2,35): error TS8026: Expected Cache<K, V> type arguments; provide these with an '@extends' tag.",
      "a.js(10,25): error TS2339: Property 'max' does not exist on type '{}'.",
      "a.js(13,33): error TS8026: Expected Cache<K, V> type arguments; provide these with an '@extends' tag.",
    ],
  },
  { strict: false, errors: [] },
])("super of a generic class without type arguments in JavaScript, strict: $strict", async ({ strict, errors }) => {
  using dir = tempDir("check-super-of-generic-class", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict,
        allowJs: true,
        checkJs: true,
        noEmit: true,
        module: "esnext",
        moduleResolution: "bundler",
        target: "es2022",
        lib: ["esnext"],
        types: [],
      },
    }),
    "cache.d.ts": declarations,
    "a.js": source,
  });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual(errors);
  }
});
