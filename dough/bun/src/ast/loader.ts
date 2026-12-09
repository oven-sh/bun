"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, isText, lower } from "../../rust/bytes.ts";
import { ch } from "dough";
import type { FxHasher } from "../model/rustc-hash.ts";

const SIDE_EFFECTS_TABLE: Inline<Lasting<SideEffects[]>, 23> = [0, 0, 0, 0, 0, 4, 4, 4, 4, 0, 0, 0, 0, 4, 0, 0, 0, 0, 4, 4, 4, 4, 0];

export function loaderVARIANTS(): Lasting<string[]> {
  return LOADER_VARIANTS;
}

export function loaderHash(self: Loader, state: Pinned<FxHasher>): void {
  state.writeU8(self);
}

export function FromFrom(loader: Loader): string {
  switch (loader) {
    case Loader.Jsx:
      return "jsx";
    case Loader.Js:
      return "js";
    case Loader.Ts:
      return "ts";
    case Loader.Tsx:
      return "tsx";
    case Loader.Css:
      return "css";
    case Loader.File:
      return "file";
    case Loader.Json:
      return "json";
    case Loader.Jsonc:
      return "jsonc";
    case Loader.Toml:
      return "toml";
    case Loader.Wasm:
      return "wasm";
    case Loader.Napi:
      return "napi";
    case Loader.Base64:
      return "base64";
    case Loader.Dataurl:
      return "dataurl";
    case Loader.Text:
      return "text";
    case Loader.Bunsh:
      return "bunsh";
    case Loader.Sqlite:
      return "sqlite";
    case Loader.SqliteEmbedded:
      return "sqlite_embedded";
    case Loader.Html:
      return "html";
    case Loader.Yaml:
      return "yaml";
    case Loader.Json5:
      return "json5";
    case Loader.Md:
      return "md";
    case Loader.Xml:
      return "xml";
    default:
      return "c";
  }
}

const LOADER_VARIANTS: Lasting<string[]> = [
  "jsx",
  "js",
  "ts",
  "tsx",
  "css",
  "file",
  "json",
  "jsonc",
  "toml",
  "wasm",
  "napi",
  "base64",
  "dataurl",
  "text",
  "bunsh",
  "sqlite",
  "sqlite_embedded",
  "html",
  "yaml",
  "json5",
  "md",
  "xml",
  "c",
];

/**
 * The max integer value in this enum can only be appended to.
 * It has dependencies in several places:
 * - bun-native-bundler-plugin-api/bundler_plugin.h
 * - src/jsc/bindings/headers-handwritten.h
 */
export const enum Loader {
  Jsx,
  Js,
  Ts,
  Tsx,
  Css,
  File,
  Json,
  Jsonc,
  Toml,
  Wasm,
  Napi,
  Base64,
  Dataurl,
  Text,
  Bunsh,
  Sqlite,
  SqliteEmbedded,
  Html,
  Yaml,
  Json5,
  Md,
  Xml,
  C,
}

export function loaderIsCss(self: Loader): boolean {
  return self === Loader.Css;
}

export function loaderShouldCopyForBundling(self: Loader): boolean {
  "use inline";
  switch (self) {
    case Loader.File:
    case Loader.Napi:
    case Loader.C:
    case Loader.Sqlite:
    case Loader.SqliteEmbedded:
    case Loader.Wasm:
      return true;
    default:
      return false;
  }
}

const LOADERNAMES_MAX_LEN: usize = 15;
const LOADERNAMES_MIN_LEN: usize = 1;

function loadernamesGet(key: Bytes): Loader | null {
  switch (key.length) {
    case 1:
      if (isText(key, "c")) return Loader.C;
      return null;
    case 2:
      if (isText(key, "js")) return Loader.Js;
      if (isText(key, "md")) return Loader.Md;
      if (isText(key, "sh")) return Loader.Bunsh;
      if (isText(key, "ts")) return Loader.Ts;
      return null;
    case 3:
      if (isText(key, "cjs")) return Loader.Js;
      if (isText(key, "css")) return Loader.Css;
      if (isText(key, "cts")) return Loader.Ts;
      if (isText(key, "jsx")) return Loader.Jsx;
      if (isText(key, "mjs")) return Loader.Js;
      if (isText(key, "mts")) return Loader.Ts;
      if (isText(key, "tsx")) return Loader.Tsx;
      if (isText(key, "txt")) return Loader.Text;
      if (isText(key, "xml")) return Loader.Xml;
      return null;
    case 4:
      if (isText(key, "file")) return Loader.File;
      if (isText(key, "html")) return Loader.Html;
      if (isText(key, "json")) return Loader.Json;
      if (isText(key, "napi")) return Loader.Napi;
      if (isText(key, "node")) return Loader.Napi;
      if (isText(key, "text")) return Loader.Text;
      if (isText(key, "toml")) return Loader.Toml;
      if (isText(key, "wasm")) return Loader.Wasm;
      if (isText(key, "yaml")) return Loader.Yaml;
      return null;
    case 5:
      if (isText(key, "json5")) return Loader.Json5;
      if (isText(key, "jsonc")) return Loader.Jsonc;
      return null;
    case 6:
      if (isText(key, "base64")) return Loader.Base64;
      if (isText(key, "sqlite")) return Loader.Sqlite;
      return null;
    case 7:
      if (isText(key, "dataurl")) return Loader.Dataurl;
      return null;
    case 8:
      if (isText(key, "markdown")) return Loader.Md;
      return null;
    case 15:
      if (isText(key, "sqlite_embedded")) return Loader.SqliteEmbedded;
      return null;
    default:
      return null;
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function loadernamesGetAsciiCaseInsensitive(key: Bytes): Loader | null {
  "use inline";
  if (key.length < LOADERNAMES_MIN_LEN || key.length > LOADERNAMES_MAX_LEN) return null;
  const buf = zeros(15);
  const buf2 = buf.subarray(0, key.length);
  const count = Math.min(buf2.length, key.length);
  for (let i = 0; i < count; i++) {
    const src = key[i];
    buf2[i] = lower(src);
  }
  return loadernamesGet(buf2);
}

export function loaderHandlesEmptyFile(self: Loader): boolean {
  "use inline";
  if (self === Loader.Wasm || self === Loader.File || self === Loader.Text) return true;
  return false;
}

export function loaderCanHaveSourceMap(self: Loader): boolean {
  "use inline";
  if (self === Loader.Jsx || self === Loader.Js || self === Loader.Ts || self === Loader.Tsx) return true;
  return false;
}

export function loaderCanBeRunByBun(self: Loader): boolean {
  "use inline";
  switch (self) {
    case Loader.Jsx:
    case Loader.Js:
    case Loader.Ts:
    case Loader.Tsx:
    case Loader.Wasm:
    case Loader.Bunsh:
    case Loader.C:
      return true;
    default:
      return false;
  }
}

export function loaderStdinName(self: Loader): string {
  switch (self) {
    case Loader.Jsx:
      return "input.jsx";
    case Loader.Js:
      return "input.js";
    case Loader.Ts:
      return "input.ts";
    case Loader.Tsx:
      return "input.tsx";
    case Loader.Css:
      return "input.css";
    case Loader.File:
      return "input";
    case Loader.Json:
      return "input.json";
    case Loader.Toml:
      return "input.toml";
    case Loader.Yaml:
      return "input.yaml";
    case Loader.Json5:
      return "input.json5";
    case Loader.Xml:
      return "input.xml";
    case Loader.Wasm:
      return "input.wasm";
    case Loader.Napi:
      return "input.node";
    case Loader.Text:
      return "input.txt";
    case Loader.Bunsh:
      return "input.sh";
    case Loader.Html:
      return "input.html";
    case Loader.Md:
      return "input.md";
    case Loader.C:
      return "input.c";
    default:
      return "";
  }
}

export function loaderFromString(slice_: Bytes): Loader | null {
  const slice = slice_.length !== 0 && slice_[0] === ch(".") ? slice_.subarray(1) : slice_;
  // Exact match missed; retry case-insensitively (keys are lowercase).
  return loadernamesGet(slice) ?? loadernamesGetAsciiCaseInsensitive(slice) ?? null;
}

export function loaderIsJsx(self: Loader): boolean {
  "use inline";
  return self === Loader.Jsx || (self as Loader) === Loader.Tsx;
}

export function loaderIsTypescript(self: Loader): boolean {
  "use inline";
  return self === Loader.Tsx || (self as Loader) === Loader.Ts;
}

export function loaderIsJavascriptLike(self: Loader): boolean {
  "use inline";
  if (self === Loader.Jsx || self === Loader.Js || self === Loader.Ts || self === Loader.Tsx) return true;
  return false;
}

export function loaderIsTypeScript(self: Loader): boolean {
  return loaderIsTypescript(self);
}

export function loaderIsJavaScriptLike(self: Loader): boolean {
  return loaderIsJavascriptLike(self);
}

export function loaderIsJavascriptLikeOrJson(self: Loader): boolean {
  switch (self) {
    case Loader.Jsx:
    case Loader.Js:
    case Loader.Ts:
    case Loader.Tsx:
    case Loader.Json:
    case Loader.Jsonc:
    case Loader.Toml:
    case Loader.Yaml:
    case Loader.Json5:
    case Loader.Xml:
      return true;
    default:
      return false;
  }
}

export function loaderSideEffects(self: Loader): SideEffects {
  return SIDE_EFFECTS_TABLE[self];
}

export const enum SideEffects {
  /** The default value conservatively considers all files to have side effects. */
  HasSideEffects,
  /**
   * This file was listed as not having side effects by a "package.json"
   * file in one of our containing directories with `"sideEffects": false`.
   */
  NoSideEffectsPackageJson,
  /**
   * This file does not match any entry of a "sideEffects" array in a
   * "package.json" file in one of our containing directories. Unused
   * imports of this file can still be removed, but other files in the
   * same package can be side-effectful, so the barrel optimization must
   * not defer this file's re-exports without resolving them.
   */
  NoSideEffectsPackageJsonArray,
  /**
   * This file is considered to have no side effects because the AST was empty
   * after parsing finished. This should be the case for ".d.ts" files.
   */
  NoSideEffectsEmptyAst,
  /**
   * This file was loaded using a data-oriented loader (e.g. "text") that is
   * known to not have side effects.
   */
  NoSideEffectsPureData,
}
