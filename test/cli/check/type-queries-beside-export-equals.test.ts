import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    types: [],
    skipLibCheck: true,
  };
  using dir = tempDir("check-beside-export-equals", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const beside = `declare function f(): void;
export class K { a: 1 }
export enum E { p }
export declare namespace N { const p: 1 }
export = f;
`;

describe.each([1, 8])("at %d threads", threads => {
  test("typeof import", async () => {
    const files = {
      "m.d.ts": beside,
      "u.ts":
        'export let k: typeof import("./m").K;\nexport let e: typeof import("./m").E;\nexport let n: typeof import("./m").N;\n',
    };
    const errors = ["u.ts:1:36 TS2694", "u.ts:2:36 TS2694", "u.ts:3:36 TS2694"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("typeof a name of an import", async () => {
    const files = {
      "m.d.ts": beside,
      "u.ts":
        'import * as m from "./m";\nexport let k: typeof m.K;\nexport let e: typeof m.E;\nexport let n: typeof m.N;\n',
    };
    const errors = ["u.ts:2:24 TS2339", "u.ts:3:24 TS2339", "u.ts:4:24 TS2339"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("the types", async () => {
    const files = {
      "m.d.ts": beside,
      "u.ts": 'import * as m from "./m";\nexport let k: import("./m").K, e: import("./m").E, l: m.K, o: m.E;\n',
    };
    expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
  });

  test("a member of what is exported", async () => {
    const files = {
      "m.d.ts": "declare namespace f { class K { b: 1 } const s: 1 }\nexport enum E { p }\nexport = f;\n",
      "u.ts":
        'export let k: typeof import("./m").K, s: typeof import("./m").s;\nexport let e: typeof import("./m").E;\n',
    };
    expect(await check(files, threads)).toEqual({ errors: ["u.ts:2:36 TS2694"], exitCode: 1 });
  });
});
