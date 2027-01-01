import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const tsconfig = JSON.stringify({
    compilerOptions: {
      strict: true,
      noImplicitAny: false,
      noEmit: true,
      target: "esnext",
      module: "preserve",
      types: [],
    },
    files: Object.keys(files),
  });
  using dir = tempDir("check-conditional-types-in-a-cycle", { "tsconfig.json": tsconfig, ...files });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from((stdout + stderr).matchAll(/(\w+\.ts\(\d+,\d+\): error TS\d+)/g), m => m[1]);
  return { errors, exitCode };
}

const program = (clone: string, result: string) => ({
  "a.ts": `import { create } from "./b";
export const service = {
  load(): ReturnType<typeof create>["value"] {
    return create().value;
  },
};
`,
  "b.ts": `import { service } from "./a";
export function create() {
  service;
  ${clone}
  const value = service.load();
  return ${result};
}
`,
});

// The annotation of `load` leads to `create`, and `clone` evaluates `ReturnType<typeof create>` again meanwhile, which caches it.
// So when `service.load()` requests the annotation, it gets that type.
test.each([1, 8])("an annotation gets the conditional type that was evaluated again, at %d threads", async threads => {
  const files = program("const clone = (): ReturnType<typeof create> => null!;", "{ clone, value }");
  expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
});

test.each([1, 8])("an annotation that leads to itself is circular, at %d threads", async threads => {
  const files = program("", "{ value }");
  expect(await check(files, threads)).toEqual({ errors: ["a.ts(3,11): error TS2577"], exitCode: 1 });
});
