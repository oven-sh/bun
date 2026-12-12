// An object literal isn't a subtype of `{}`, so an argument that may be either doesn't match the first overloads of Object.assign in the
// pass that looks for a subtype. The last one returns `any`. The programs have no errors in TypeScript.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test.concurrent.each([
  [
    "a default for {}",
    `export function merge(options?: {}) {
  const merged = Object.assign({}, { options: options ?? { retries: 3 } });
  return merged.options.retries;
}`,
  ],
  [
    "a default for unknown",
    `export function merge(body: unknown) {
  const merged = Object.assign({ id: 1 }, { body: body ?? { text: "" } });
  return merged.body.text;
}`,
  ],
  [
    "a condition",
    `export function merge(empty: {}) {
  const merged = Object.assign({}, { data: Math.random() > 0.5 ? { count: 1 } : empty });
  return merged.data.count;
}`,
  ],
  [
    "an overload of your own",
    `declare function copy<T>(value: T): T;
declare function copy(value: any): any;
export const copied = (empty: {}) => copy([{ data: Math.random() > 0.5 ? { count: 1 } : empty }])[0].data.count;`,
  ],
])("Object.assign with an object literal or {}: %s", async (_, text) => {
  using dir = tempDir("check-object-assign", {
    "a.ts": text + "\n",
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: "esnext",
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["esnext"],
        types: [],
      },
    }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const told = (stdout + stderr).match(/^\S+\(\d+,\d+\): error TS.*$/gm);
  expect({ told, exitCode }).toEqual({ told: null, exitCode: 0 });
});
