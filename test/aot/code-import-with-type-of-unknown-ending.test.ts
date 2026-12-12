import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const types = ["ts", "tsx", "js"];

const program = (takesUnreadNames: boolean) => {
  const asked = types.map((type, index) => {
    const file = `./m${index}.foo`;
    const attributes = `{ with: { type: "${type}" } }`;
    const unread = takesUnreadNames
      ? `byUnread: (await import(JSON.parse('"${file}"'), ${attributes})) === typed${index},`
      : "";
    return `{
  byComputed: (await import(["${file}"].join(""), ${attributes})) === typed${index},
  byPicked: (await import(["${file}"][0], ${attributes})) === typed${index},
  ${unread}
  runs: globalThis.runs[${index}],
}`;
  });
  return `console.log(JSON.stringify([${asked.join(", ")}]));`;
};

const imports = types.map(
  (type, index) => `import * as typed${index} from "./m${index}.foo" with { type: "${type}" };`,
);
const start = `// @ts-nocheck
${imports.join("\n")}
`;
const files: Record<string, string> = {
  "package.json": `{ "name": "project", "type": "module" }`,
  "main.ts": `${start}${program(false)}\n`,
  "main.test.ts": `${start}import { test } from "bun:test";\ntest("prints", async () => {\n${program(true)}\n});\n`,
};
for (const index of types.keys()) {
  files[`m${index}.foo`] = `
const runs = (globalThis.runs ??= {});
export const run = (runs[${index}] = (runs[${index}] ?? 0) + 1);
`;
}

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
  test(`${mode}: import() of code with a type attribute from a file whose ending has no loader`, async () => {
    using dir = tempDir("aot-code-import-with-type-of-unknown-ending", files);
    const directory = String(dir);
    const isTest = commands[0][0] === "test";
    const expected = types.map(() => ({
      byComputed: true,
      byPicked: true,
      ...(isTest ? { byUnread: true } : {}),
      runs: 1,
    }));
    const withoutAot = isTest ? ["test", "main.test.ts"] : ["main.ts"];
    const plain = await run([bunExe(), ...withoutAot], directory, bunEnv);
    expect(parsePrinted(plain.stdout)).toEqual(expected);
    let ran = plain;
    for (const [first, ...rest] of commands) {
      const command = first === "./program" ? [join(directory, "program")] : [bunExe(), first, ...rest];
      ran = await run(command, directory, bunEnv);
      expect(ran.exitCode).toBe(0);
    }
    expect(parsePrinted(ran.stdout)).toEqual(expected);
  }, 180_000);
}
