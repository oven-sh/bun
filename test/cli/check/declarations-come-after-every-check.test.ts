import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    declaration: true,
    target: "esnext",
    module: "preserve",
    types: [],
    lib: ["esnext"],
  },
});

async function check(files: Record<string, string>, threads: number) {
  using dir = tempDir("check-declarations", { "tsconfig.json": tsconfig, ...files });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),\d+\): error (TS\d+)/g),
    m => `${m[1]} ${m[2]} ${m[3]}`,
  );
  return { errors: errors.sort(), exitCode };
}

// The declaration file of registry.ts prints what `total` returns, and alerts.ts is checked after registry.ts.
const registry = {
  "files.ts": `export const files = { load: async (): Promise<{ id: number }> => ({ id: 1 }) };
`,
  "alerts.ts": `import { invoke } from "./registry";
export const alerts = {
  first: async (): Promise<{ id: number }> => {
    const { id } = await invoke("load");
    return { id };
  },
  total: async () => {
    const { id } = await invoke("load");
    return { id };
  },
};
`,
  "registry.ts": `import { alerts } from "./alerts";
import { files } from "./files";
const handlers = { ...files, ...alerts };
export type Handlers = typeof handlers;
export declare function invoke<K extends keyof Handlers>(name: K): Promise<Awaited<ReturnType<Handlers[K]>>>;
`,
};

test.each([1, 8])("a declaration that prints a type of a file checked later, at %d threads", async threads => {
  expect(await check(registry, threads)).toEqual({ errors: [], exitCode: 0 });
});

test.each([1, 8])("errors of declarations beside errors of types, at %d threads", async threads => {
  const files = {
    ...registry,
    "a.ts": `export const wrong: string = 1;
export const hidden = class {
  private x = 1;
};
`,
    "b.ts": `import { hidden } from "./a";
export const made = new hidden();
`,
  };
  // TypeScript 7.0.2 prints TS4094 for `hidden` and for `made` beside the error of types. Under `noEmit`, TypeScript
  // 7.1 prints the errors of declarations once there are no other errors.
  expect(await check(files, threads)).toEqual({
    errors: ["a.ts 1 TS2322"],
    exitCode: 1,
  });
});

test.each([1, 8])(
  "a declaration that reaches a suppressed error in a file checked later, at %d threads",
  async threads => {
    const files = {
      "a.ts": `import { root } from "./b";
interface Hidden { a: 1 }
declare const copied: Hidden[];
export const f = { m() { return new Map(copied.map(it => [it, root])); } };
`,
      "b.ts": `import "./c";
declare const o: {};
// @ts-ignore
export const root = o.dir;
`,
      "c.ts": `import { f } from "./a";
export const x = [f];
`,
    };
    expect(await check(files, threads)).toEqual({ errors: ["c.ts 2 TS4023"], exitCode: 1 });
  },
);
