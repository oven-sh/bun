// Only a namespaced name (`a:b`) ends a JSX tag name before a `.`. After a name with a `-`, the `.` continues the name.
// The rows with an ESLint config are what ESLint 10.12.0 prints, with @typescript-eslint/parser 8.71.1 where the
// config sets that parser.
import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, normalizeBunSnapshot, tempDir } from "harness";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

const env = { ...bunEnv, AGENT: "0", CLAUDECODE: undefined, GITHUB_ACTIONS: undefined };

// Returns the `name:line:column: message` lines of `bun lint -f unix`.
async function lint(files: Record<string, string>, names: string[], ...flags: string[]) {
  using dir = tempDir("bun-lint-jsx-tag-names-with-a-dash", files);
  await using proc = spawn({
    cmd: [bunExe(), "lint", "-f", "unix", ...flags, ...names],
    env,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // If a run fails or crashes, the assertion that fails is about something else, so print the real cause.
  if (exitCode !== 0 && exitCode !== 1) console.error(`bun lint ${flags.join(" ")}: exit code ${exitCode}\n${stderr}`);
  // With an oxlint config the paths are relative.
  const lines = normalizeBunSnapshot(stdout, String(dir)).split("\n");
  return lines.flatMap(line => line.match(/^(?:<dir>\/)?(\w+\.\w+:\d+:\d+: .*)/)?.[1] ?? []).sort();
}

const rules = JSON.stringify({ "no-undef": "error", "no-debugger": "error" });
const typescriptParser = `{ meta: { name: "typescript-eslint/parser" } }`;
const undefinedName = "'a-b' is not defined. [Error/no-undef]";
const debuggerStatement = "Unexpected 'debugger' statement. [Error/no-debugger]";

test.concurrent("the name before the `.` is a reference to a variable", async () => {
  const files = {
    "a.jsx": "<a-b.c></a-b.c>;\n",
    "b.tsx": "<a-b.c></a-b.c>;\n",
    "c.jsx": '<a-b.c.d e="1" />;\n',
    "d.tsx": '<a-b.c.d e="1" />;\n',
    // These names are intrinsic.
    "e.jsx": "<a-b></a-b>;\ndebugger;\n",
    "f.tsx": "<a-b></a-b>;\ndebugger;\n",
    // A namespaced name ends the tag name.
    "g.jsx": "<a:b.c />;\n",
    "h.tsx": "<a:b.c />;\n",
  };
  // espree reads the .jsx files, and typescript-estree the .tsx files.
  const config = `export default [
  { files: ["**/*.jsx"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } }, rules: ${rules} },
  { files: ["**/*.tsx"], languageOptions: { parser: ${typescriptParser} }, rules: ${rules} },
];\n`;
  expect(await lint({ "eslint.config.js": config, ...files }, Object.keys(files))).toEqual([
    `a.jsx:1:2: ${undefinedName}`,
    `b.tsx:1:10: ${undefinedName}`,
    `b.tsx:1:2: ${undefinedName}`,
    `c.jsx:1:2: ${undefinedName}`,
    `d.tsx:1:2: ${undefinedName}`,
    `e.jsx:2:1: ${debuggerStatement}`,
    `f.tsx:2:1: ${debuggerStatement}`,
    "g.jsx:1:5: Parsing error: Unexpected token . [Error]",
    "h.tsx:1:4: Parsing error: Identifier expected. [Error]",
  ]);
});

// typescript-eslint's shared configs set its parser for every file.
test.concurrent("typescript-estree reads the name the same way in a JavaScript file", async () => {
  const files = {
    "a.jsx": "<a-b.c></a-b.c>;\n",
    "c.jsx": '<a-b.c.d e="1" />;\n',
    "e.jsx": "<a-b></a-b>;\ndebugger;\n",
    "g.jsx": "<a:b.c />;\n",
    "i.js": "<a-b.c />;\n",
  };
  const options = `{ parser: ${typescriptParser}, parserOptions: { ecmaFeatures: { jsx: true } } }`;
  const config = `export default [{ files: ["**/*.jsx", "**/*.js"], languageOptions: ${options}, rules: ${rules} }];\n`;
  expect(await lint({ "eslint.config.js": config, ...files }, Object.keys(files))).toEqual([
    `a.jsx:1:10: ${undefinedName}`,
    `a.jsx:1:2: ${undefinedName}`,
    `c.jsx:1:2: ${undefinedName}`,
    `e.jsx:2:1: ${debuggerStatement}`,
    "g.jsx:1:4: Parsing error: Identifier expected. [Error]",
    `i.js:1:2: ${undefinedName}`,
  ]);
});

// With types, a .tsx file is linted in the tree that `bun check` parses.
test.concurrent("the name is the same reference with and without types", async () => {
  const files = {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, jsx: "preserve" } }),
    "bunfig.toml": `[lint.rules]\n"typescript/no-floating-promises" = "error"\n"no-undef" = "error"\n`,
    "a.tsx": "<a-b.c />;\nPromise.resolve(1);\n",
  };
  const [without, withTypes] = await Promise.all([
    lint(files, ["a.tsx"], "--no-type-aware"),
    lint(files, ["a.tsx"], "--type-aware"),
  ]);
  const floating =
    "Promises must be awaited, end with a call to .catch, end with a call to .then with a rejection handler or be explicitly marked as ignored with the `void` operator. [Error/@typescript-eslint/no-floating-promises]";
  expect(without).toEqual([`a.tsx:1:2: ${undefinedName}`]);
  // The rule that needs types shows that the file was linted with types.
  expect(withTypes).toEqual([`a.tsx:1:2: ${undefinedName}`, `a.tsx:2:1: ${floating}`]);
});
