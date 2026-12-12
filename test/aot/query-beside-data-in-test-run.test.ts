import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const programs: Record<string, { imports: string; printed: string; expected: object }> = {
  "a query alone": {
    imports: `import * as query from "./x.mjs?text";`,
    printed: `{ run: query.run, end: endOf(query) }`,
    expected: { run: 1, end: "/x.mjs?text" },
  },
  "data alone": {
    imports: `import text from "./x.mjs" with { type: "text" };`,
    printed: `{ text: typeof text, later: (await later("./x.mjs", "text")) === text }`,
    expected: { text: "string", later: true },
  },
  "a query, then data": {
    imports: `import * as query from "./x.mjs?text"; import text from "./x.mjs" with { type: "text" };`,
    printed: `{ run: query.run, end: endOf(query), text: typeof text, later: (await later("./x.mjs", "text")) === text }`,
    expected: { run: 1, end: "/x.mjs?text", text: "string", later: true },
  },
  "data, then a query": {
    imports: `import text from "./x.mjs" with { type: "text" }; import * as query from "./x.mjs?text";`,
    printed: `{ run: query.run, end: endOf(query), text: typeof text }`,
    expected: { run: 1, end: "/x.mjs?text", text: "string" },
  },
  "another query and data": {
    imports: `import * as query from "./x.mjs?other"; import text from "./x.mjs" with { type: "text" };`,
    printed: `{ run: query.run, end: endOf(query), text: typeof text }`,
    expected: { run: 1, end: "/x.mjs?other", text: "string" },
  },
  "a query and code with a type": {
    imports: `import * as query from "./x.mjs?ts"; import * as typed from "./x.mjs" with { type: "ts" };`,
    printed: `{ runs: [query.run, typed.run], same: query === typed }`,
    expected: { runs: [1, 2], same: false },
  },
  "a query and a list": {
    imports: `import * as query from "./list.mjs?json"; import list from "./list.mjs" with { type: "json" };`,
    printed: `{ keys: Object.keys(query), list }`,
    expected: { keys: [], list: [1] },
  },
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

const parsePrinted = (stdout: string) => JSON.parse(stdout.split("\n").find(it => it.startsWith("{")) ?? "null");

for (const [name, { imports, printed, expected }] of Object.entries(programs)) {
  const print = `console.log(JSON.stringify(${printed}));`;
  const start = `// @ts-nocheck
${imports}
const endOf = module => module.url.slice(module.url.lastIndexOf("/"));
const later = async (path, type) => (await import(path, { with: { type } })).default;
`;
  const files = {
    "package.json": `{ "name": "project", "type": "module" }`,
    "x.mjs": `
globalThis.runs = (globalThis.runs ?? 0) + 1;
export const run = globalThis.runs;
export const url = import.meta.url;
export default "code";
`,
    "list.mjs": `[1]`,
    "main.ts": `${start}${print}\nexport {};\n`,
    "main.test.ts": `${start}import { test } from "bun:test";\ntest("prints", async () => {\n${print}\n});\n`,
  };
  for (const [mode, commands] of Object.entries(modes)) {
    test(`${mode}: import one file under a query and as data: ${name}`, async () => {
      using dir = tempDir("aot-query-beside-data", files);
      const directory = String(dir);
      const withoutAot = commands[0][0] === "test" ? ["test", "main.test.ts"] : ["main.ts"];
      const plain = await run([bunExe(), ...withoutAot], directory, bunEnv);
      expect(parsePrinted(plain.stdout)).toEqual(expected);
      let ran = plain;
      for (const [first, ...rest] of commands) {
        const command = first === "./program" ? [join(directory, "program")] : [bunExe(), first, ...rest];
        ran = await run(command, directory, bunEnv);
        expect(ran.stderr).not.toContain("internal compiler error");
        expect(ran.exitCode).toBe(0);
      }
      expect(parsePrinted(ran.stdout)).toEqual(expected);
    }, 180_000);
  }
}
