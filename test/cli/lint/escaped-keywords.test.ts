// A keyword with a `\u` escape is an error where a parser moves past it as that keyword. The error doesn't depend on
// whether the parser goes back and reads the keyword a second time.
import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, normalizeBunSnapshot, tempDir } from "harness";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

const env = { ...bunEnv, AGENT: "0", CLAUDECODE: undefined, GITHUB_ACTIONS: undefined };

async function lint(files: Record<string, string>, ...flags: string[]) {
  using dir = tempDir("bun-lint-escaped-keywords", files);
  await using proc = spawn({
    cmd: [bunExe(), "lint", "-f", "unix", ...flags],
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
  const found = lines.flatMap(line => line.match(/^(?:<dir>\/)?(\w+\.\w+:\d+:\d+: .*)/)?.[1] ?? []);
  return { found: found.toSorted(), exitCode };
}

const sources = {
  // The parser gives up on the constraint at the `?` and reads the `extends` again.
  "infer.ts": String.raw`export type A<T> = T extends (infer U \u0065xtends (string) ? 1 : 2) ? 3 : 4;
`,
  // The word after the closing tag is scanned as a token of an expression first, then as text.
  "text.tsx": String.raw`export const e = <x><b></c>\u0076ar rest</x>;
`,
  // The statement is parsed again for its `await`.
  "again.ts": String.raw`\u0076ar f = async (await) => {};
export {};
`,
};

// The rows are what ESLint 10.12.0 prints with @typescript-eslint/parser 8.71.1.
test.concurrent("with an ESLint config, the errors are those of TypeScript's parser", async () => {
  const config = `export default [
  { files: ["**/*.ts", "**/*.tsx"], languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } } },
];
`;
  const escapedKeyword = "Parsing error: Keywords cannot contain escape characters. [Error]";
  expect(await lint({ "eslint.config.js": config, ...sources })).toEqual({
    found: [
      `again.ts:1:0: ${escapedKeyword}`,
      `infer.ts:1:38: ${escapedKeyword}`,
      "text.tsx:1:25: Parsing error: Expected corresponding JSX closing tag for 'b'. [Error]",
    ],
    exitCode: 1,
  });
});

// The rows are what oxlint 1.87.0 prints.
test.concurrent("with an oxlint config, the errors are those of oxc's parser", async () => {
  const files = {
    ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" } }),
    ...sources,
    // oxc reads the keyword after the `.` and the `this` of a parameter.
    "member.tsx": String.raw`declare const a: any;
export const x = <a.\u0074ype />;
`,
    "this.ts": String.raw`export function f(\u0074his: number) {}
`,
    // oxc reads `await` as a name first. If the file turns out to be a module, it reads the statement again with
    // `await` as the operator, and gives up at its first error.
    "first.js": String.raw`var a = f(await), b = n\u0065w X; export {};
`,
    "second.js": String.raw`var a = n\u0065w X, b = f(await); export {};
`,
    "operator.js": String.raw`\u{61}wait /k/g; import.meta;
`,
    // The escape doesn't say how the `await` is read, so the error behind it is still reported.
    "inner.ts": String.raw`if (a) { \u0076ar v; await (x); function f(o?, r) {} } export {};
`,
    "outer.ts": String.raw`\u0069f (a) { await (x); function f(o?, r) {} } export {};
`,
    // An `await` with an escape is the operator only where it has to be one. As a name it has no error.
    "awaitfirst.ts": String.raw`aw\u0061it (x); \u0076ar v;
export {};
`,
    "awaitname.js": String.raw`awai\u{74} (x); function f(o?, r) {}
export {};
`,
    "awaittwice.ts": String.raw`\u0061wait (x); await (x); export {};
`,
    "awaitsecond.ts": String.raw`await (x); \u0061wait (x); export {};
`,
    "awaitthird.ts": String.raw`f(await); \u0061wait (x); export {};
`,
    // To oxc the first word behind `implements` is a name, and so is the word behind the `.` of a tag name here.
    "implements.ts": String.raw`class A implements \u0063lass() {}
`,
    "tagname.tsx": String.raw`declare const a: any;
export const x = <a.\u0062ar />;
`,
  };
  const escapedKeyword = "Keywords cannot contain escape characters [Error]";
  const optional = "A required parameter cannot follow an optional parameter. [Error/TS(1016)]";
  expect(await lint(files)).toEqual({
    found: [
      `again.ts:1:1: ${escapedKeyword}`,
      "again.ts:1:21: Cannot use `await` as an identifier in an async context [Error]",
      `awaitfirst.ts:1:1: ${escapedKeyword}`,
      "awaitname.js:1:29: Expected `,` or `)` but found `?` [Error]",
      `awaitsecond.ts:1:12: ${escapedKeyword}`,
      `awaitthird.ts:1:11: ${escapedKeyword}`,
      "first.js:1:16: Unexpected token [Error]",
      "implements.ts:1:30: Expected `{` but found `(` [Error]",
      `infer.ts:1:39: ${escapedKeyword}`,
      `inner.ts:1:10: ${escapedKeyword}`,
      `inner.ts:1:48: ${optional}`,
      `member.tsx:2:21: ${escapedKeyword}`,
      `operator.js:1:1: ${escapedKeyword}`,
      `outer.ts:1:1: ${escapedKeyword}`,
      `outer.ts:1:41: ${optional}`,
      "second.js:1:32: Unexpected token [Error]",
      `second.js:1:9: ${escapedKeyword}`,
      "text.tsx:1:26: Expected corresponding JSX closing tag for 'b'. [Error]",
      `this.ts:1:19: ${escapedKeyword}`,
    ],
    exitCode: 1,
  });
});

// The parser that recovers reads this file, because of the JSDoc comment. On main it lost the error there, so the file
// had no error with types and this one without. ESLint 10.12.0 prints `Escape sequence in keyword var` at the place.
test.concurrent("an escaped keyword behind a statement with a JSDoc comment is an error with types too", async () => {
  const text = String.raw`/** @type {number} */
export const a = 1;
\u0076ar c = "";
console.log(a, c);
`;
  const typed = {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, allowJs: true }, include: ["*.js"] }),
    "bunfig.toml": `[lint.rules]\n"typescript/no-floating-promises" = "error"\n`,
  };
  // `lint` writes a `/` for the `\` of the word.
  const expected = { found: ["a.js:3:1: Parsing error: Unexpected token /u0076ar [Error]"], exitCode: 1 };
  const [withTypes, without] = await Promise.all([
    lint({ ...typed, "a.js": text }, "--type-aware"),
    lint({ "a.js": text }),
  ]);
  expect({ withTypes, without }).toEqual({ withTypes: expected, without: expected });
});

// A known difference, the same as before: TypeScript's parser makes a name of these two words. ESLint 10.12.0 with
// @typescript-eslint/parser 8.71.1 prints nothing for both files, and oxlint 1.87.0 prints only the error of this.ts.
// The linter finds `this` and `const` by their spelling, so for it an escape in them stays an error, with and without
// types. TS1390 has the keyword without the escape, as in ESLint's message.
test.todo("an escape in a `this` parameter and in the `const` of an assertion is accepted as ESLint accepts it");
test.concurrent("an escape in a `this` parameter and in the `const` of an assertion is still an error", async () => {
  const files = {
    "this.ts": String.raw`export function f(\u0074his: number) {}
`,
    "const.ts": String.raw`export const a = [1] as c\u006fnst;
`,
    "parameters.ts": String.raw`function f(\u0063lass) {}
`,
    // The rule that needs types shows that the files are linted with types.
    "plain.ts": "Promise.resolve(1);\n",
  };
  const typed = {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true } }),
    "bunfig.toml": `[lint.rules]\n"typescript/no-floating-promises" = "error"\n`,
  };
  const parser = `{ meta: { name: "typescript-eslint/parser" } }`;
  const eslintConfig = `export default [{ files: ["**/*.ts"], languageOptions: { parser: ${parser} } }];\n`;
  const [eslint, oxlint, withTypes] = await Promise.all([
    lint({ "eslint.config.js": eslintConfig, ...files }),
    lint({ ".oxlintrc.json": JSON.stringify({ categories: { correctness: "off" } }), ...files }),
    lint({ ...typed, ...files }, "--type-aware"),
  ]);
  const escapedKeyword = "Parsing error: Keywords cannot contain escape characters. [Error]";
  const parameterName = "'class' is not allowed as a parameter name.";
  expect(eslint.found).toEqual([
    `const.ts:1:24: ${escapedKeyword}`,
    `parameters.ts:1:11: Parsing error: ${parameterName} [Error]`,
    `this.ts:1:18: ${escapedKeyword}`,
  ]);
  expect(oxlint.found).toEqual([
    "const.ts:1:25: Keywords cannot contain escape characters [Error]",
    `parameters.ts:1:12: ${parameterName} [Error]`,
    "this.ts:1:19: Keywords cannot contain escape characters [Error]",
  ]);
  expect(withTypes.found).toEqual([
    `const.ts:1:24: ${escapedKeyword}`,
    `parameters.ts:1:11: Parsing error: ${parameterName} [Error]`,
    "plain.ts:1:1: Promises must be awaited, end with a call to .catch, end with a call to .then with a rejection handler or be explicitly marked as ignored with the `void` operator. [Error/@typescript-eslint/no-floating-promises]",
    `this.ts:1:18: ${escapedKeyword}`,
  ]);
});
