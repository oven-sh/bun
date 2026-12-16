import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// How much memory these crates ask for is up to a file or a caller, so a refusal is an error there and not the end of
// the process, which is what the calls named below make of it. Ask with `try_reserve()` or `try_reserve_exact()`.
//
// What fills a `Vec` (`push()`, `extend()`, `resize()`) is invisible to this lint. It aborts in the same way once it
// leaves the room that was reserved.
const crates = ["archive/extract", "archive/zip", "brotli", "deflate", "icu", "jpeg", "png", "webp", "zip", "zlib"];

// A list of plain integers is sorted in place. Of anything else, `sort_numbers()` sorts a copy.
const listsOfIntegers = [
  "src/archive/zip/read.rs: self.0.sort_numbers();",
  "src/archive/zip/read.rs: hashes.sort_numbers();",
  "src/brotli/encoder/cluster.rs: order.sort_numbers();",
  "src/brotli/encoder/huffman.rs: sorted.sort_numbers();",
  "src/webp/lossless/encoder/huffman.rs: self.by_count.sort_numbers();",
];

test.each(crates)("src/%s does not ask for memory in a way that aborts on a refusal", async name => {
  const crate = path.resolve(import.meta.dir, "..", "..", "..", "src", name);
  // What is `Clone` in bun_icu shares its memory or has none. The rest is `TryClone`.
  const functions = `
    with_capacity reserve reserve_exact shrink_to shrink_to_fit into_boxed_slice to_vec to_owned into_owned to_string
    ${name === "icu" ? "" : "clone cloned"} clone_from collect from_iter concat split_off sort sort_by sort_by_key sort_by_cached_key
    sort_numbers sort_by_number sort_by_number_then_by sort_short_by_number sort_by_u32 sort_by_u64 shared_sort\\w*
    unwrap_or_oom handle_oom out_of_memory
  `;
  const aborts = new RegExp(
    [
      String.raw`(?:\.|::)(?:${functions.trim().split(/\s+/).join("|")})\b`,
      String.raw`\b(?:vec|format)!`,
      String.raw`\b(?:Box|Rc|Arc)::(?:<.*?>::)?(?:new\w*|from)\b`,
      String.raw`\b(?:Vec|String)::(?:<.*?>::)?from\b`,
      String.raw`\bbun_collections\b(?!::(?:index_sort::try_|hashbrown|DynamicBitSet))`,
    ].join("|"),
  );
  expect("out.shrink_to_fit();").toMatch(aborts);
  expect("use bun_collections::index_sort::sort_slice;").toMatch(aborts);

  const found: string[] = [];
  let scanned = 0;
  for await (const file of new Glob("**/*.rs").scan({ cwd: crate })) {
    if (file.startsWith("tests" + path.sep)) continue;
    // It works off a list that the caller has in memory.
    if (name === "archive/zip" && file === "write.rs") continue;
    scanned++;
    const source = `src/${name}/${file.replaceAll(path.sep, "/")}`;
    readFileSync(path.join(crate, file), "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (!aborts.test(line.replace(/\/\/.*/, ""))) return;
        if (!listsOfIntegers.includes(`${source}: ${line.trim()}`)) found.push(`${source}:${i + 1}: ${line.trim()}`);
      });
  }
  expect(scanned).toBeGreaterThan(0);
  expect(found.sort()).toEqual([]);
});

test.each([
  ["brotli", "memory.rs"],
  ["zstd", path.join("decoder", "array.rs")],
])("src/%s uses resize() from %s, because Vec::resize() is slow in hardened builds", async (name, home) => {
  const crate = path.resolve(import.meta.dir, "..", "..", "..", "src", name);
  const all = await Array.fromAsync(new Glob("**/*.rs").scan({ cwd: crate }));
  const files = all.filter(file => !file.split(path.sep).includes("tests"));
  expect(files).toContain(home);
  expect(files.filter(file => readFileSync(path.join(crate, file), "utf8").includes(".resize("))).toEqual([]);
});
