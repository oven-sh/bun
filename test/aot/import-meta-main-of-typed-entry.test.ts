import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const copies = (file: string) => `// @ts-nocheck
import * as copy from "./${file}" with { type: "tsx" };
const seen = (globalThis.seen ??= []);
seen.push({ main: import.meta.main, isPathOfMain: import.meta.path === Bun.main });
export const count = seen.length;
globalThis.copy = copy;
`;

const files = {
  "package.json": `{ "name": "project", "type": "module" }`,
  "main.ts": `${copies("main.ts")}
globalThis.print ??= setTimeout(() => console.log(JSON.stringify(seen)), 1);
`,
  "main.test.ts": `${copies("main.test.ts")}
import { test } from "bun:test";
test("prints", () => console.log(JSON.stringify(seen)));
`,
};

// The last command is the program that prints.
const modes: Record<string, string[][]> = {
  "bun test --aot": [["test", "--aot", "main.test.ts"]],
  "bun run --aot": [["run", "--aot", "main.ts"]],
  "a program in place": [
    ["build", "--compile", "--aot", "--compile-in-place", "main.ts", "--outfile", "program"],
    ["./program"],
  ],
  "an executable": [["build", "--compile", "--aot", "main.ts", "--outfile", "program"], ["./program"]],
};

const parsePrinted = (stdout: string) => JSON.parse(stdout.split("\n").find(it => it.startsWith("[{")) ?? "null");

for (const [mode, commands] of Object.entries(modes)) {
  test(`${mode}: import.meta.main of the main module imported with a type attribute`, async () => {
    using dir = tempDir("aot-import-meta-main-of-typed-entry", files);
    const directory = String(dir);
    const withoutAot = commands[0][0] === "test" ? ["test", "main.test.ts"] : ["main.ts"];
    const plain = await run([bunExe(), ...withoutAot], directory, bunEnv);
    const expected = parsePrinted(plain.stdout);
    expect(expected).toEqual([
      { main: true, isPathOfMain: true },
      { main: true, isPathOfMain: true },
    ]);
    let ran = plain;
    for (const [first, ...rest] of commands) {
      const command = first === "./program" ? [join(directory, "program")] : [bunExe(), first, ...rest];
      ran = await run(command, directory, bunEnv);
      expect(ran.exitCode).toBe(0);
    }
    expect(parsePrinted(ran.stdout)).toEqual(expected);
  }, 180_000);
}
