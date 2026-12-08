import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const asked = [
  { type: "ts", ending: "mjs" },
  { type: "js", ending: "mjs" },
  { type: "tsx", ending: "mjs" },
  { type: "jsx", ending: "mjs" },
  { type: "js", ending: "ts" },
  { type: "ts", ending: "ts" },
  { type: "tsx", ending: "tsx" },
].flatMap(it => [
  { ...it, isImportedPlainly: false },
  { ...it, isImportedPlainly: true },
]);
const modules = asked.map((it, index) => ({ ...it, file: `./m${index}.${it.ending}` }));

const imports = modules.map(
  ({ file, type, isImportedPlainly }, index) =>
    `import * as typed${index} from "${file}" with { type: "${type}" };` +
    (isImportedPlainly ? ` import * as plain${index} from "${file}";` : ""),
);
// An executable takes no name that the build can't read.
const print = (takesUnreadNames: boolean) => {
  const printed = modules.map(
    ({ file, type, isImportedPlainly }, index) => `{
  byComputed: (await import(["${file}"].join(""), { with: { type: "${type}" } })) === typed${index},
  byPicked: (await import(["${file}"][0], { with: { type: "${type}" } })) === typed${index},
  ${takesUnreadNames ? `byUnread: (await import(JSON.parse('"${file}"'), { with: { type: "${type}" } })) === typed${index},` : ""}
  byLiteral: (await import("${file}", { with: { type: "${type}" } })) === typed${index},
  runs: globalThis.runs[${index}],
  isPlain: ${isImportedPlainly ? `typed${index} === plain${index}` : "false"},
}`,
  );
  return `console.log(JSON.stringify([${printed.join(", ")}]));`;
};
const program = `// @ts-nocheck
${imports.join("\n")}
`;
const files: Record<string, string> = {
  "package.json": `{ "name": "project", "type": "module" }`,
  "main.ts": `${program}${print(false)}\n`,
  "main.test.ts": `${program}import { test } from "bun:test";\ntest("prints", async () => {\n${print(true)}\n});\n`,
};
for (const [index, { file }] of modules.entries()) {
  files[file.slice(2)] = `// @ts-nocheck
const runs = (globalThis.runs ??= {});
export const run = (runs[${index}] = (runs[${index}] ?? 0) + 1);
`;
}

const expectedOf = (takesUnreadNames: boolean) =>
  modules.map(({ isImportedPlainly }) => ({
    byComputed: true,
    byPicked: true,
    ...(takesUnreadNames ? { byUnread: true } : {}),
    byLiteral: true,
    runs: isImportedPlainly ? 2 : 1,
    isPlain: false,
  }));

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
  test(`${mode}: import() of code with a type attribute by a computed name gives the module that was compiled`, async () => {
    using dir = tempDir("aot-code-import-with-type", files);
    const directory = String(dir);
    const isTest = commands[0][0] === "test";
    const expected = expectedOf(isTest);
    const withoutAot = isTest ? ["test", "main.test.ts"] : ["main.ts"];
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

const refusal = "this executable can't load a module from a dynamic path";
const builds: Record<string, string[]> = {
  "an executable": [],
  "a program in place": ["--compile-in-place"],
};

for (const [mode, flags] of Object.entries(builds)) {
  test(`${mode}: import() of code with a type attribute by a name that the build can't read says that it refuses`, async () => {
    using dir = tempDir("aot-code-import-with-type-refused", {
      "package.json": `{ "name": "project", "type": "module" }`,
      "x.mjs": `export const run = 1;\n`,
      "main.ts": `// @ts-nocheck
import * as typed from "./x.mjs" with { type: "ts" };
try {
  console.log((await import(JSON.parse('"./x.mjs"'), { with: { type: "ts" } })) === typed);
} catch (error) {
  console.log(error.message);
}
`,
    });
    const directory = String(dir);
    const build = [bunExe(), "build", "--compile", "--aot", ...flags, "main.ts", "--outfile", "program"];
    const built = await run(build, directory, bunEnv);
    expect(built.exitCode).toBe(0);
    const ran = await run([join(directory, "program")], directory, bunEnv);
    expect(ran.stdout).toContain(refusal);
    expect(ran.exitCode).toBe(0);
  }, 180_000);
}

test("bun test --aot: a run that loads a file under a query gives each importer the same code with a type attribute", async () => {
  const typed = `import * as typed from "./x.mjs" with { type: "ts" };`;
  using dir = tempDir("aot-code-import-with-type-beside-query", {
    "package.json": `{ "name": "project", "type": "module" }`,
    "x.mjs": `globalThis.runs = (globalThis.runs ?? 0) + 1;\nexport const run = globalThis.runs;\n`,
    "other.mjs": `export {};\n`,
    "again.ts": `// @ts-nocheck\n${typed}\nexport { typed };\n`,
    "main.test.ts": `// @ts-nocheck
import { test } from "bun:test";
${typed}
import * as again from "./again.ts";
test("prints", async () => {
  await import("./other.mjs?query");
  const later = await import("./again.ts");
  console.log(JSON.stringify([{ same: again.typed === typed, later: later.typed === typed, runs: globalThis.runs }]));
});
`,
  });
  const directory = String(dir);
  for (const flags of [[], ["--aot"]]) {
    const ran = await run([bunExe(), "test", ...flags, "main.test.ts"], directory, bunEnv);
    expect(parsePrinted(ran.stdout)).toEqual([{ same: true, later: true, runs: 1 }]);
    expect(ran.exitCode).toBe(0);
  }
}, 180_000);
