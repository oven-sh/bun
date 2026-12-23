import { expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(name: string, text: string) {
  using dir = tempDir("fmt-tree-kinds", { [name]: text });
  const { stdout, stderr, exitCode } = await run([bunExe(), "fmt", "--debug-check", name], String(dir));
  return { stdout: stdout.trim(), stderr, exitCode };
}

// The trees are compared only when formatting changes the text, so no text here is formatted.
test.concurrent.each([
  ["with(a){b}", "a.cjs"],
  ["'use strict';a", "a.js"],
  ["function f(){'use strict';'b'}", "a.js"],
  ['("use strict")', "a.js"],
  ["'a\\\r\nb';c", "a.js"],
  ["x=`a`", "a.js"],
  ["x=f`a${b}c`", "a.js"],
  ["x=/a b/ig", "a.js"],
  ["x=/* @__PURE__ */f()", "a.js"],
  ["x=/* @__PURE__ */(f())", "a.js"],
  ["x=<a>  b   c &amp; d </a>", "a.jsx"],
  ["x=<a>`b`</a>", "a.jsx"],
  [`x=<a b='c'>{" "}d</a>`, "a.jsx"],
  ['import a from "a" with {type:"json"}', "a.js"],
  ['export * from "a" with {type:"json"}', "a.js"],
  ['export {a} from "a" with {type:"json"}', "a.js"],
  ["a?.b.c;(a?.b).c", "a.js"],
  ["class A{#a;m(){return this.#a}}", "a.js"],
])("the check accepts %s", async (text, name) => {
  expect(await check(name, text)).toEqual({ stdout: name, stderr: "", exitCode: 0 });
});

test.concurrent("the check rejects (a<b>)()", async () => {
  const { stderr, exitCode } = await check("a.ts", "(a<b>)();\n");
  expect(stderr).toContain("formatting would change what the code does");
  expect(exitCode).toBe(2);
});

// `--debug-check-pairs` is only compiled into debug and canary builds.
const hasPairs = isDebug || Bun.spawnSync({ cmd: [bunExe(), "--revision"], env: bunEnv }).stdout.includes("canary");

// Babel drops the spaces and tabs at the start and at the end of each line of a JSX text. Bun, esbuild and TypeScript
// drop every character of ECMAScript's WhiteSpace there, and TypeScript also U+0085 and U+200B. The formatter leaves
// such a character where it is, so `--debug-check-pairs` gets the second text of each row in its place.
test.skipIf(!hasPairs)("the check reads the text of an element as each JSX transform does", async () => {
  const rows: [before: string, after: string, verdict: "same" | "different"][] = [
    // A line break after or before the character: only Babel keeps it.
    ["x = <p>{a}\u3000{b}</p>", "x = <p>\n{a}\u3000\n{b}\n</p>", "different"],
    ["x = <p>{a}\u00a0{b}</p>", "x = <p>\n{a}\n\u00a0{b}\n</p>", "different"],
    ["x = <p>{a}\v{b}</p>", "x = <p>\n{a}\v\n{b}\n</p>", "different"],
    ["x = <p>\u3000a</p>", "x = <p>\n\u3000a\n</p>", "different"],
    ["x = <p>a\u3000</p>", "x = <p>\na\u3000\n</p>", "different"],
    ["x = <p>a\u3000 b</p>", "x = <p>\na\u3000\nb\n</p>", "different"],
    ["x = <p>a \u00ab\u00a0{b}\u00a0\u00bb</p>", "x = <p>\na \u00ab\u00a0\n{b}\u00a0\u00bb\n</p>", "different"],
    // No line break where there was one: all but Babel have a child more.
    ["x = <p>\n{a}\n\u3000\n{b}\n</p>", "x = <p>{a}\u3000{b}</p>", "different"],
    ["x = <p>\na\u3000\nb\n</p>", "x = <p>a\u3000 b</p>", "different"],
    // Only TypeScript drops these.
    ["x = <p>{a}\u200b{b}</p>", "x = <p>\n{a}\u200b\n{b}\n</p>", "different"],
    ["x = <p>{a}\u0085{b}</p>", "x = <p>\n{a}\u0085\n{b}\n</p>", "different"],
    // Only Babel has a child here.
    ["x = <p>\n\u3000\n</p>", "x = <p></p>", "different"],
    ["x = <p>a\u2028 \u3000b</p>", "x = <p>a\u2028 b</p>", "different"],
    // The character stays where it is on its line.
    ["x = <p>{a}\u3000{b}</p>", "x = (\n  <p>\n    {a}\u3000{b}\n  </p>\n)", "same"],
    ["x = <p>{a}\u3000\n{b}</p>", "x = (\n  <p>\n    {a}\u3000\n    {b}\n  </p>\n)", "same"],
    ["x = <p>a\u3000b   c</p>", "x = <p>\na\u3000b\nc\n</p>", "same"],
    ["x = <p>a\u3000 \t b</p>", "x = <p>\n  a\u3000 b\n</p>", "same"],
    ["x = <p>\u65e5\u672c \u8a9e</p>", "x = <p>\n\u65e5\u672c\n\u8a9e\n</p>", "same"],
    // Spaces, tabs and `{" "}` as before.
    ["x = <p>a   b\t{c} d</p>", `x = <p>\na\nb{" "}\n{c} d\n</p>`, "same"],
    ["x = <p>a b</p>", "x = <p>a c</p>", "different"],
  ];
  const files = rows.flatMap(([before, after], i) => [
    [`${i}.tsx`, `${before};\n`],
    [`${i}.formatted.tsx`, `${after};\n`],
  ]);
  using dir = tempDir("fmt-tree-pairs", Object.fromEntries(files));
  const names = files.map(([name]) => name);
  const { stdout, stderr, exitCode } = await run([bunExe(), "fmt", "--debug-check-pairs", ...names], String(dir));
  expect(stderr).toBe("");
  expect(stdout.trim().split("\n")).toEqual(rows.map(([, , verdict]) => verdict));
  expect(exitCode).toBe(0);
});
