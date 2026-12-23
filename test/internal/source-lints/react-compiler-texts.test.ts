import { expect, test } from "bun:test";
import { readFileSync } from "fs";
import path from "path";

// The React Compiler has only text for a failure, and `bun lint` turns that into enums in finding.rs. A text that a sync
// with upstream changes would quietly become `Upstream`, and lose the wording and the spans of oxlint and ESLint.

const src = path.resolve(import.meta.dir, "..", "..", "..", "src");

/** Without comments, with each literal on one line, and with `{}` for each value. */
const read = (file: string) =>
  readFileSync(path.join(src, file), "utf8")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\\\r?\n\s*/g, "")
    // The compiler puts the backticks around a `variable` before it formats the text.
    .replace(/`\{variable\}`|\{\w*\}/g, "{}");

test("the React Compiler has each text that bun lint knows it by", () => {
  const compiler = Array.from(new Bun.Glob("react_compiler/**/*.rs").scanSync(src), read).join("\n");
  const tables = read("lint/react_compiler/finding.rs").matchAll(/^texts! \{(.*?)\} own \{/gms);
  const known = Array.from(tables, ([, rows]) => rows.split('"').filter((it, i) => i % 2 === 1 && it !== "{}")).flat();
  expect(known.length).toBeGreaterThan(70);

  // A whole literal, or what's between its values.
  const has = (text: string) => new RegExp(String.raw`("|\{\})${RegExp.escape(text)}("|\{\})`).test(compiler);
  expect(known.filter(it => !has(it))).toEqual([]);
});
