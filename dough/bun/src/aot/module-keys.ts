"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes } from "../../rust/buf.ts";
import { type Bytes, bytesOf, endsWith, endsWithText, isText, startsWithText } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { pinned, searchBy } from "../../rust/vec.ts";
import { ch, int, letters } from "dough";
import { FromFrom, Loader, loaderFromString } from "../ast/loader.ts";
import { immutableLastIndexOfChar } from "../bun-core/string/immutable.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { PathName } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { normalizeSlashes } from "../sema/resolve.ts";
import { repeat } from "../model/alloc/slice.ts";

export const DEFAULT_LOADERS: Lasting<[Bytes, Loader][]> = [
  [letters(".cjs"), Loader.Js],
  [letters(".css"), Loader.Css],
  [letters(".cts"), Loader.Ts],
  [letters(".html"), Loader.Html],
  [letters(".js"), Loader.Jsx],
  [letters(".json"), Loader.Json],
  [letters(".json5"), Loader.Json5],
  [letters(".jsonc"), Loader.Jsonc],
  [letters(".jsx"), Loader.Jsx],
  [letters(".mjs"), Loader.Js],
  [letters(".mts"), Loader.Ts],
  [letters(".node"), Loader.Napi],
  [letters(".text"), Loader.Text],
  [letters(".toml"), Loader.Toml],
  [letters(".ts"), Loader.Ts],
  [letters(".tsx"), Loader.Tsx],
  [letters(".txt"), Loader.Text],
  [letters(".wasm"), Loader.Wasm],
  [letters(".yaml"), Loader.Yaml],
  [letters(".yml"), Loader.Yaml],
];

export function loaderByName(path: Bytes): Loader {
  return loaderByPathOr(DEFAULT_LOADERS, path, Loader.File);
}

/** Each ending that `table` reads with another loader than `DEFAULT_LOADERS` do, a zero byte, the type attribute of that loader, a zero byte. */
export function encodeLoadersGivenToBuild(table: Lasting<[Pinned<Buf>, Loader][]>): Buf {
  const encoded = pinned(new Buf());
  for (const [ending, loader] of table) {
    if (loaderNamedByPath(DEFAULT_LOADERS, ending.bytes()) !== loader) {
      const all = typeAttributeOf(loader);
      const buf = pinned(new Buf());
      const bytess: Lasting<Bytes[]> = [ending.bytes(), letters("\u0000"), bytesOf(all), letters("\u0000")];
      for (const item of bytess) buf.add(item);
      encoded.add(buf.bytes());
    }
  }
  return encoded.moved();
}

/**
 * For a form whose path has `TYPE_PREFIX` in it: the path it would have without, a zero byte, its path, a zero byte. Behind
 * the loaders, whose endings have no slash. `query` is that of the module itself: what the path ends with if it's no form.
 */
export function encodePrefixedForm(publicPath: Bytes, query: Bytes): Pinned<Buf> | null {
  const file = pathWithoutForm(publicPath);
  if (file === null) return null;
  const suffix: Bytes = publicPath.subarray(file.length);
  const rest = stripPrefixBytes(suffix.subarray(1), TYPE_PREFIX);
  if (rest === null) return null;
  let word: Bytes = rest;
  for (;;) {
    const rest = stripPrefixBytes(word, TYPE_PREFIX);
    if (rest === null) break;
    word = rest as Bytes;
  }
  const isForm = endsWith(file, query);
  return isForm ? concat(file, letters("?"), word, letters("\u0000"), publicPath, letters("\u0000")) : null;
}

function loaderByPathOr(table: Lasting<[Bytes, Loader][]>, path: Bytes, unnamed: Loader): Loader {
  const loader = loaderNamedByPath(table, path);
  if (loader !== null) return loader;
  if (loader === null && extensionOf(path).length === 0) return Loader.Tsx;
  return unnamed;
}

export function loaderByPathOr_VecU8(table: Lasting<[Pinned<Buf>, Loader][]>, path: Bytes, unnamed: Loader): Loader {
  const loader = loaderNamedByPath_VecU8(table, path);
  if (loader !== null) return loader;
  if (loader === null && extensionOf(path).length === 0) return Loader.Tsx;
  return unnamed;
}

/** For code that a type attribute asked for, the same: `fileName` and `query` are those of the module. */
export function encodeCodeForm(publicPath: Bytes, fileName: Bytes, query: Bytes, loader: Loader): Buf {
  const hasSuffix = hasFormSuffix(publicPath, fileName, query, loader);
  const withoutForm = pathWithoutForm(publicPath);
  const file = withoutForm !== null && hasSuffix ? withoutForm : null;
  const withoutPrefix = pinned(pathOfForm(file ?? publicPath, loader));
  return concat(withoutPrefix.bytes(), letters("\u0000"), publicPath, letters("\u0000"));
}

function extensionOf(path: Bytes): Bytes {
  "use inline";
  for (let i = path.length - 1; i >= 0; i--) {
    const byte = path[i];
    if (byte === ch(".")) return path.subarray(i);
    if (byte === ch("/") || byte === ch("\\")) break;
  }
  return PathName.init(path).ext;
}

function compareBytes(first: Bytes, second: Bytes): int {
  "use inline";
  const shared = Math.min(first.length, second.length);
  for (let at = 0; at < shared; at++) if (first[at] !== second[at]) return orderOf(first[at], second[at]);
  return orderOf(first.length, second.length);
}

export function loaderNamedByPath(table: Lasting<[Bytes, Loader][]>, path: Bytes): Loader | null {
  const extension = extensionOf(path);
  const place = searchBy(table, given => {
    return compareBytes(given[0], extension);
  });
  const found = !(place instanceof ThrownUsize) ? table[place][1] : loaderFromString(extension);
  const mayBeJsonc = found === null || (found !== null && found === Loader.Json);
  if (mayBeJsonc && isJsoncFileName(PathName.init(path).filename)) return Loader.Jsonc;
  return found;
}

export function loaderNamedByPath_VecU8(table: Lasting<[Pinned<Buf>, Loader][]>, path: Bytes): Loader | null {
  const extension = extensionOf(path);
  const place = searchBy(table, given => {
    return compareBytes(given[0].bytes(), extension);
  });
  const found = !(place instanceof ThrownUsize) ? table[place][1] : loaderFromString(extension);
  const mayBeJsonc = found === null || (found !== null && found === Loader.Json);
  if (mayBeJsonc && isJsoncFileName(PathName.init(path).filename)) return Loader.Jsonc;
  return found;
}

function isJsoncFileName(fileName: Bytes): boolean {
  "use inline";
  const isTypescriptConfig = startsWithText(fileName, "tsconfig.") || startsWithText(fileName, "jsconfig.");
  return (
    isText(fileName, "package.json") ||
    isText(fileName, "bun.lock") ||
    endsWithText(fileName, ".jsonc") ||
    (isTypescriptConfig && endsWithText(fileName, ".json"))
  );
}

export function loaderName(loader: Loader): string {
  return FromFrom(loader);
}

export function typeAttributeOf(loader: Loader): string {
  "use inline";
  if (loader === Loader.Bunsh) return "sh";
  if (loader === Loader.SqliteEmbedded) return "sqlite";
  return loaderName(loader);
}

export function pathOfForm(path: Bytes, loader: Loader): Buf {
  "use inline";
  return concat(path, letters("?"), bytesOf(loaderName(loader)));
}

export function pathWithoutForm(path: Bytes): Bytes | null {
  "use inline";
  const mark = immutableLastIndexOfChar(path, ch("?"));
  if (mark === null) return null;
  return path.subarray(0, mark);
}

export function parsesTextAsData(loader: Loader): boolean {
  "use inline";
  switch (loader) {
    case Loader.Json:
    case Loader.Jsonc:
    case Loader.Json5:
    case Loader.Toml:
    case Loader.Yaml:
    case Loader.Xml:
    case Loader.Text:
      return true;
    default:
      return false;
  }
}

export function makesValuesAtLoad(loader: Loader): boolean {
  switch (loader) {
    case Loader.Json:
    case Loader.Jsonc:
    case Loader.Json5:
    case Loader.Toml:
    case Loader.Yaml:
    case Loader.Xml:
    case Loader.File:
    case Loader.Wasm:
    case Loader.Css:
    case Loader.Html:
      return true;
    default:
      return false;
  }
}

export function pathOfFormWithPrefixes(path: Bytes, loader: Loader, prefixCount: usize): Buf {
  const prefixes = pinned(repeat(TYPE_PREFIX, prefixCount));
  return concat(path, letters("?"), prefixes.bytes(), bytesOf(loaderName(loader)));
}

export const DATABASE_NAMESPACE: Bytes = bytesOf("database");

export function nameOfDatabase(specifier: Bytes): Buf {
  const normalized = pinned(GenericPath.resolve([cowDeref_U8s(normalizeSlashes(specifier))]).intoPortable());
  const x = normalized.asSlice();
  const x2 =
    (x.length >= 1 && x[0] === ch("/")) ||
    (x.length >= 2 && x[0] === ch(".") && x[1] === ch("/")) ||
    (x.length >= 3 && x[0] === ch(".") && x[1] === ch(".") && x[2] === ch("/"));
  if (x2) return Buf.of(normalized.asSlice());
  return concat(letters("./"), normalized.asSlice());
}

const TYPE_PREFIX: Bytes = bytesOf("type=");

function hasFormSuffix(path: Bytes, fileName: Bytes, query: Bytes, loader: Loader): boolean {
  const file = pathWithoutForm(path);
  if (file === null) return false;
  const suffix: Bytes = path.subarray(file.length);
  let word: Bytes = suffix.subarray(1);
  for (;;) {
    const rest = stripPrefixBytes(word, TYPE_PREFIX);
    if (rest === null) break;
    word = rest as Bytes;
  }
  return isText(word, loaderName(loader)) && !endsWith(fileName, suffix) && endsWith(file, query);
}

export function isCode(loader: Loader): boolean {
  "use inline";
  if (loader === Loader.Js || loader === Loader.Jsx || loader === Loader.Ts || loader === Loader.Tsx) return true;
  return false;
}

export function isUrlWithText(path: Bytes): boolean {
  return startsWithText(path, "data:");
}

export function isNameOfText(path: Bytes): boolean {
  "use inline";
  return startsWithText(path, "data:") || startsWithText(path, "blob:");
}
