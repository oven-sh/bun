import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// A string of StringImpl::createWithoutCopying() or StringView::toStringWithoutCopying() becomes the atom of its text
// as it is, and a registered symbol keeps it as its key. Both tables are the process's: another thread can find the
// name there and hold it for as long as it likes. So such a string must not get to Identifier::fromString(),
// AtomString() or SymbolRegistry::symbolForKey(), not even for a lookup, unless its characters are never freed.
//
// For characters that are freed or reused, pass a StringView, or use ExternalStringImpl::createStatic() as
// Zig::toString() does: the atom and the symbol of an external string have a copy of its characters.
//
// The lint reads text. A call that is safe is listed here, with the reason.
const safeCalls = {
  // The characters are never freed.
  "src/codegen/bundle-functions.ts createWithoutCopying": 1,
  "src/jsc/bindings/InternalModuleRegistry.cpp createWithoutCopying": 1,
  "src/jsc/bindings/LintNodes.cpp createWithoutCopying": 1,
  "src/jsc/bindings/ObjectBindings.cpp toStringWithoutCopying": 1,
  // tryMakeAtomString() copies its arguments.
  "src/jsc/bindings/BunString.cpp createWithoutCopying": 2,
  // The string is only read: the source for code coverage, and a text that is packed into a slot.
  "src/jsc/bindings/InternalModuleRegistry.cpp toStringWithoutCopying": 1,
  "src/jsc/bindings/ZigSourceProvider.cpp toStringWithoutCopying": 2,
  "src/jsc/bindings/ZigSourceProvider.cpp createWithoutCopying": 1,
};

test("no string that borrows its characters can become an atom", async () => {
  const root = path.resolve(import.meta.dir, "..", "..", "..");
  const calls: Record<string, number> = {};
  // The codegen templates too: what they emit is compiled.
  for (const glob of [new Glob("src/**/*.{h,cpp}"), new Glob("src/codegen/**/*.ts")]) {
    for await (const file of glob.scan({ cwd: root })) {
      const source = readFileSync(path.join(root, file), "utf8");
      if (!source.includes("WithoutCopying")) continue;
      const code = source.replace(/^\s*\/\/.*$/gm, "");
      for (const [, name] of code.matchAll(/\b((?:create|toString)WithoutCopying)\s*\(/g)) {
        const key = file.replaceAll("\\", "/") + " " + name;
        calls[key] = (calls[key] ?? 0) + 1;
      }
    }
  }
  expect(calls).toEqual(safeCalls);
});
