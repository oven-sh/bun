import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// `slice::sort*` is compiled anew for each type and closure that it is called with, 6 KB each time: 296 sorts were
// 1.9 MB of the executable. The crate bun_sort (src/sort) sorts with functions that are compiled once.
//
// The key is a number, an id, or a few of them (up to 128 bits): `SortByNumber`, which makes no call for a comparison.
//   ids.sort() / ids.sort_unstable()                 → ids.sort_numbers()
//   items.sort_by_key(|it| (it.file, it.start))      → items.sort_by_number(|it| (it.file, it.start))
// An id of your own becomes a key by `bun_sort::id_key! { FileId, |it| it.0, |number| FileId(number); }`.
//
// Anything else: `SharedSort`, which makes a call for each comparison.
//   names.sort() / names.sort_unstable()             → names.shared_sort() / names.shared_sort_unstable()
//   items.sort_by(..) / items.sort_by_key(..)        → items.shared_sort_by(..) / items.shared_sort_by_key(..)
const banned = /\.(?:sort(?:_unstable)?(?:\(\)|_by(?:_key|_cached_key)?\()|select_nth_unstable(?:_by(?:_key)?)?\()/;

// How a line of the file begins, and the reason.
const ownMethod = "it calls a method of ours that is called sort()";
const allowed: Record<string, Record<string, string>> = {
  "src/aot/lower/layouts/object_types.rs": { "described.sort()": ownMethod },
  "src/aot/report/outline.rs": { "outline.sort()": ownMethod },
  "src/lint/tokens/scan.rs": { "list.sort()": ownMethod },
  "src/react_compiler/pipeline.rs": { "v.sort_unstable_by_key(|(_, (ns, _))|": "a release build leaves it out" },
  "src/runtime/image/quantize.rs": {
    "slice.sort_unstable_by_key(|&p| rgba[p as usize * 4 + ch as usize])": "a list of all pixels is sorted in place",
  },
  "src/sema/bind/runtime/declarations.rs": { "self.bound.runtime.sort()": ownMethod },
  "src/sema/bind/runtime/namespace_exports.rs": { "declarations.sort()": ownMethod },
  "src/sema/bind/runtime/references.rs": { "self.references.sort()": ownMethod },
  "src/sema/bind/runtime/storage.rs": { "$($(self.$table.sort();)*)?": ownMethod },
  "src/sourcemap/Mapping.rs": { "mapping.sort()": ownMethod },
};

// Nothing in here is in the executable.
const leftOut =
  /^src\/(?:sort|bun_core_macros|icu_pack|format\/conformance|lint\/conformance|sema\/(?:baselines|standalone)|aot\/standalone)\/|\/source_tests\//;

/** Whether `file` belongs to the build script, the tests or the benchmarks of one of the crates in the folders `crates`. */
const isBesideCrate = (file: string, crates: string[]) =>
  crates.some(it => file.startsWith(it) && /^(?:build\.rs$|tests\/|benches\/)/.test(file.slice(it.length)));

const testModule =
  /#\[cfg\((?:test\)|all\(test\b[^\]]*|any\(test, feature = "test_support"\)\))\]\s*(?:#\[path = "(\w+)\.rs"\]\s*)?(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/g;

/** The modules that `file` declares for tests, as the paths of their files. */
function* testModules(file: string, text: string) {
  const beside = path.posix.dirname(file);
  const below = /\/(?:mod|lib|main)\.rs$/.test(file) ? beside : file.slice(0, -".rs".length);
  for (const [, written, name] of text.matchAll(testModule))
    yield written ? `${beside}/${written}` : `${below}/${name}`;
}

/** The lines of `lines` without those of a `#[cfg(test)] mod tests { .. }`. */
function* withoutTests(lines: string[]) {
  let end: string | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (end !== undefined) {
      // What ends with `};` is a `use` or a `const`.
      if (line === end || line === end + ";") end = undefined;
      continue;
    }
    const indent = /^(\s*)#\[cfg\((?:all\()?test\b/.exec(line)?.[1];
    if (indent === undefined) {
      yield { line, number: index + 1 };
      continue;
    }
    while (/^\s*(?:#\[|\/\/)/.test(lines[index + 1] ?? "")) index++;
    if (lines[++index]?.endsWith("{")) end = indent + "}";
  }
}

test("a sort is one of those that are compiled once", async () => {
  const repoRoot = path.resolve(import.meta.dir, "..", "..", "..");
  const found: string[] = [];
  const unused = new Set(
    Object.entries(allowed).flatMap(([file, starts]) => Object.keys(starts).map(it => file + ": " + it)),
  );
  const scan = async (glob: string) => {
    const files = await Array.fromAsync(new Glob(glob).scan({ cwd: repoRoot }));
    return files.map(it => it.replaceAll("\\", "/"));
  };
  const crates = (await scan("src/**/Cargo.toml")).map(it => it.slice(0, -"Cargo.toml".length));
  const texts = new Map<string, string>();
  for (const file of await scan("src/**/*.rs")) {
    if (leftOut.test(file) || isBesideCrate(file, crates)) continue;
    texts.set(file, readFileSync(path.join(repoRoot, file), "utf8"));
  }
  // Guard against repoRoot resolving wrong, which would make the ban pass vacuously.
  expect(texts.size).toBeGreaterThan(2000);

  // The tests of src/aot have the crate src/aot/builtins for a module.
  const tests = [...texts]
    .flatMap(([file, text]) => [...testModules(file, text)])
    .filter(it => it !== "src/aot/builtins");
  for (const [file, text] of texts) {
    if (tests.some(it => file === it + ".rs" || file.startsWith(it + "/"))) continue;
    for (const { line, number } of withoutTests(text.split("\n"))) {
      if (!banned.test(line) || /^\s*\/\//.test(line)) continue;
      const entry = Object.keys(allowed[file] ?? {}).find(start => line.trim().startsWith(start));
      if (entry === undefined) found.push(`${file}:${number}: ${line.trim()}`);
      else unused.delete(file + ": " + entry);
    }
  }
  expect(found.sort()).toEqual([]);
  expect([...unused]).toEqual([]);
});
