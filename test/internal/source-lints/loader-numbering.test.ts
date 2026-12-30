// A loader crosses to a native bundler plugin as one byte: the number of its variant in `bun_ast::Loader`
// (src/ast/loader.rs). The author of a plugin names that byte with a constant of bundler_plugin.h, or of the crate
// bun-native-plugin. A plugin is built on its own and is not rebuilt with Bun, so a constant keeps its name and its
// number.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..", "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const header = "packages/bun-native-bundler-plugin-api/bundler_plugin.h";

// What plugins are built against. A new loader gets a new line. No line changes.
const published: Record<string, number> = {
  JSX: 0,
  JS: 1,
  TS: 2,
  TSX: 3,
  CSS: 4,
  FILE: 5,
  JSON: 6,
  JSONC: 7,
  TOML: 8,
  WASM: 9,
  NAPI: 10,
  BASE64: 11,
  DATAURL: 12,
  TEXT: 13,
  BUNSH: 14,
  SQLITE: 15,
  SQLITE_EMBEDDED: 16,
  HTML: 17,
  YAML: 18,
  JSON5: 19,
  MD: 20,
  XML: 21,
  BINARY: 22,
  EMPTY: 23,
  COPY: 24,
  LOCAL_CSS: 25,
  GLOBAL_CSS: 26,
};

const numbered = (source: string, line: RegExp) =>
  Object.fromEntries(Array.from(source.matchAll(line), ([, name, number]) => [name, Number(number)]));

/** `SqliteEmbedded` is `SQLITE_EMBEDDED`. */
const publicName = (variant: string) => variant.replace(/(?<=[a-z0-9])(?=[A-Z])/g, "_").toUpperCase();

test("every loader of Bun is published under its number", () => {
  // The enum ends at the brace in the first column.
  const body = read("src/ast/loader.rs").match(/^pub enum Loader \{\n([\s\S]*?)^\}$/m)?.[1] ?? "";
  const lines = body
    .split("\n")
    .map(line => line.trim())
    .filter(line => line !== "" && !line.startsWith("//") && !line.startsWith("#["));
  // Write every variant as `Name = 1,`: this test does not read the number of a variant in another form.
  expect(lines.filter(line => !/^[A-Z][A-Za-z0-9]* = \d+,$/.test(line))).toEqual([]);
  const loaders = lines.map(line => line.slice(0, -1).split(" = "));
  // After a change to `Loader`, a difference here means one of:
  // - a new variant: give it a line in `published`, in bundler_plugin.h (and set BUN_LOADER_MAX) and in `BunLoader`
  //   of packages/bun-native-plugin-rs/src/lib.rs, with the number it has in Rust.
  // - another number for a variant: undo that. Plugins that are built already send the old number.
  // - another name for a variant: the public name stays. Make `publicName` give it for the new name.
  expect(Object.fromEntries(loaders.map(([variant, number]) => [publicName(variant), Number(number)]))).toEqual(
    published,
  );
});

test("bundler_plugin.h has the published loaders", () => {
  expect(numbered(read(header), /^ *BUN_LOADER_([A-Z0-9_]+) = (\d+),$/gm)).toEqual(published);
});

test("BUN_LOADER_MAX of bundler_plugin.h is the highest loader", () => {
  const highest = Object.keys(published).reduce((a, b) => (published[a] > published[b] ? a : b));
  expect(read(header).match(/^const BunLoader BUN_LOADER_MAX = (\w+);$/m)?.[1]).toBe("BUN_LOADER_" + highest);
});

test("the crate bun-native-plugin has the published loaders", () => {
  const lib = read("packages/bun-native-plugin-rs/src/lib.rs");
  expect(numbered(lib, /^ *pub const BUN_LOADER_([A-Z0-9_]+): BunLoader = BunLoader\((\d+)\);$/gm)).toEqual(published);
});
