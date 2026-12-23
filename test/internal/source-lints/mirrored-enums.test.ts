import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// These enums pass from C++ to Rust as numbers, and no compiler sees both lists.
function variants(file: string, name: string) {
  const source = readFileSync(path.resolve(import.meta.dir, "..", "..", "..", "src", file), "utf8");
  const [body] = new RegExp(`\\benum (class )?${name} .*?^}`, "ms").exec(source)!;
  return [...body.match(/^    \w[^,\n]*/gm)!];
}

test.each([
  ["Attempt", "jsc/bindings/BunAOTRuntime.cpp", "runtime/cli/run_compiled.rs"],
  ["SourceRun", "jsc/bindings/BunCompiledModules.h", "runtime/cli/run_compiled.rs"],
  ["RepeatedRun", "jsc/bindings/BunCompiledModules.h", "runtime/cli/run_compiled.rs"],
])("%s has the same variants in %s and %s", (name, cpp, rust) => {
  expect(variants(cpp, name)).toEqual(variants(rust, name));
});
