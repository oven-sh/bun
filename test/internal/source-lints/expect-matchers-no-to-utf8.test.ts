import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// A matcher of `expect()` answers a question about JS strings as `String.prototype` does, on UTF-16 code units.
// `JSValue::to_utf8` cannot be what it asks: UTF-8 has U+FFFD for every lone surrogate, and one sequence for a
// surrogate pair, so "a\ud800b" would contain "\ufffd" and "\ud800\udc00" would not contain "\ud800" (#50312).
//
// Take both values with `to_bun_string` and compare their `code_units()` with the functions at the top of
// src/runtime/test_runner/expect/text.rs.
test("the matchers of expect() do not compare the UTF-8 of JS strings", async () => {
  const repoRoot = path.resolve(import.meta.dir, "..", "..", "..");
  const matchers = "src/runtime/test_runner/expect";
  // `value.to_utf8(global)`. A `String::to_utf8()` that takes no argument is how a message is printed.
  const banned = /\.to_utf8\(\s*[A-Za-z_]/;

  // A use that only prints the string, with its count.
  const onlyPrinted = new Map<string, number>([]);

  const found = new Map<string, number>();
  let scanned = 0;
  for await (const rel of new Glob("**/*.rs").scan({ cwd: path.join(repoRoot, matchers) })) {
    const file = path.posix.join(matchers, rel.replaceAll("\\", "/"));
    scanned++;
    const lines = readFileSync(path.join(repoRoot, file), "utf8").split("\n");
    const count = lines.filter(line => !/^\s*\/\//.test(line) && banned.test(line)).length;
    if (count > 0) found.set(file, count);
  }
  // Guard against the directory resolving wrong, which would make the ban pass vacuously.
  expect(scanned).toBeGreaterThan(10);
  expect(Object.fromEntries([...found].sort())).toEqual(Object.fromEntries([...onlyPrinted].sort()));
});
