"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { Loader as LoaderLoader } from "../ast/loader.ts";
import { Target as TargetTarget } from "../ast/target.ts";
import { Loader as SchemaLoader, Target as SchemaTarget } from "./schema.ts";

const TO_API_TABLE: Inline<Lasting<SchemaLoader[]>, 23> = [
  1, 2, 3, 4, 5, 6, 7, 7, 9, 10, 11, 12, 13, 14, 6, 16, 16, 18, 19, 20, 21, 22, 23,
];

export const enum Format {
  /**
   * ES module format
   * This is the default format
   */
  Esm,
  /**
   * Immediately-invoked function expression
   * (function(){
   *     ...
   * })();
   */
  Iife,
  /** CommonJS */
  Cjs,
  /**
   * Bake uses a special module format for Hot-module-reloading. It includes a
   * runtime payload, sourced from src/bake/hmr-runtime-{side}.ts.
   *
   * ((unloadedModuleRegistry, config) => {
   *   ... runtime code ...
   * })({
   *   "module1.ts": ...,
   *   "module2.ts": ...,
   * }, { ...metadata... });
   */
  InternalBakeDev,
}

export function formatKeepEs6ImportExportSyntax(self: Format): boolean {
  return self === Format.Esm;
}

export function formatIsAlwaysStrictMode(self: Format): boolean {
  return self === Format.Esm;
}

export class FORMATMAP implements Value {
  get(key: Bytes): Format | null {
    const all: Lasting<Format[]> = [VALUES_FORMAT_MAP[0], VALUES_FORMAT_MAP[1], VALUES_FORMAT_MAP[2], VALUES_FORMAT_MAP[3]];
    const at = formatmapKeyIndex(key);
    return at < 4 ? all[at] : null;
  }

  lookup(key: Bytes): Format | null {
    return this.get(key);
  }
}

export const FORMAT_MAP: FORMATMAP = new FORMATMAP();

export function formatFromString(slice: Bytes): Format | null {
  return FORMAT_MAP.get(slice);
}

export class WindowsOptions implements Value {
  constructor(public hideConsole: boolean) {}

  moved(): WindowsOptions {
    return new WindowsOptions(this.hideConsole);
  }

  static default(): Pinned<WindowsOptions> {
    return new WindowsOptions(false);
  }
}

export const enum BundlePackage {
  Always,
  Never,
}

/**
 * Set by the process environment to override the JSX configuration. When
 * `Unspecified`, tsconfig.json drives the choice between "react-jsx" and
 * "react-jsx-dev-runtime".
 */
export const enum ForceNodeEnv {
  Unspecified,
  Development,
  Production,
}

/** package.json `"type"` field. */
export const enum ModuleType {
  Unknown,
  Cjs,
  Esm,
}

export class LOADERAPINAMES implements Value {
  get(key: Bytes): SchemaLoader | null {
    switch (key.length) {
      case 1:
        if (isText(key, "c")) return SchemaLoader.c;
        return null;
      case 2:
        if (isText(key, "js")) return SchemaLoader.js;
        if (isText(key, "md")) return SchemaLoader.md;
        if (isText(key, "sh")) return SchemaLoader.file;
        if (isText(key, "ts")) return SchemaLoader.ts;
        return null;
      case 3:
        if (isText(key, "cjs")) return SchemaLoader.js;
        if (isText(key, "css")) return SchemaLoader.css;
        if (isText(key, "cts")) return SchemaLoader.ts;
        if (isText(key, "jsx")) return SchemaLoader.jsx;
        if (isText(key, "mjs")) return SchemaLoader.js;
        if (isText(key, "mts")) return SchemaLoader.ts;
        if (isText(key, "tsx")) return SchemaLoader.tsx;
        if (isText(key, "txt")) return SchemaLoader.text;
        if (isText(key, "xml")) return SchemaLoader.xml;
        return null;
      case 4:
        if (isText(key, "file")) return SchemaLoader.file;
        if (isText(key, "html")) return SchemaLoader.html;
        if (isText(key, "json")) return SchemaLoader.json;
        if (isText(key, "node")) return SchemaLoader.napi;
        if (isText(key, "text")) return SchemaLoader.text;
        if (isText(key, "toml")) return SchemaLoader.toml;
        if (isText(key, "wasm")) return SchemaLoader.wasm;
        if (isText(key, "yaml")) return SchemaLoader.yaml;
        return null;
      case 5:
        if (isText(key, "json5")) return SchemaLoader.json5;
        if (isText(key, "jsonc")) return SchemaLoader.json;
        return null;
      case 6:
        if (isText(key, "base64")) return SchemaLoader.base64;
        if (isText(key, "sqlite")) return SchemaLoader.sqlite;
        return null;
      case 7:
        if (isText(key, "dataurl")) return SchemaLoader.dataurl;
        return null;
      case 8:
        if (isText(key, "markdown")) return SchemaLoader.md;
        return null;
      default:
        return null;
    }
  }

  lookup(key: Bytes): SchemaLoader | null {
    return this.get(key);
  }
}

export const LOADER_API_NAMES: LOADERAPINAMES = new LOADERAPINAMES();
const VALUES_FORMAT_MAP: [Format, Format, Format, Format] = [Format.Esm, Format.Cjs, Format.Iife, Format.InternalBakeDev];
const VALUES_MODULE_TYPE_LIST: [ModuleType, ModuleType] = [ModuleType.Cjs, ModuleType.Esm];

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function formatmapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 3:
      if (isText(key, "cjs")) return 1;
      if (isText(key, "esm")) return 0;
      return 0xffffffff;
    case 4:
      if (isText(key, "iife")) return 2;
      return 0xffffffff;
    case 17:
      if (isText(key, "internal_bake_dev")) return 3;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

export function moduletypelistGet(key: Bytes): ModuleType | null {
  "use inline";
  const all: Lasting<ModuleType[]> = [VALUES_MODULE_TYPE_LIST[0], VALUES_MODULE_TYPE_LIST[1]];
  const at = moduletypelistKeyIndex(key);
  return at < 2 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function moduletypelistKeyIndex(key: Bytes): u32 {
  "use inline";
  const x = key.length;
  if (x === 6) {
    if (isText(key, "module")) return 1;
    return 0xffffffff;
  }
  if (x === 8) {
    if (isText(key, "commonjs")) return 0;
    return 0xffffffff;
  }
  return 0xffffffff;
}

export function targetToApi(self: TargetTarget): SchemaTarget {
  "use inline";
  switch (self) {
    case TargetTarget.Node:
      return SchemaTarget.node;
    case TargetTarget.Browser:
      return SchemaTarget.browser;
    case TargetTarget.Bun:
    case TargetTarget.ServerComponentsSsr:
      return SchemaTarget.bun;
    default:
      return SchemaTarget.bun_macro;
  }
}

export function targetFromApi(plat: SchemaTarget | null): TargetTarget {
  switch (plat ?? SchemaTarget._none) {
    case SchemaTarget.node:
      return TargetTarget.Node;
    case SchemaTarget.browser:
      return TargetTarget.Browser;
    case SchemaTarget.bun:
      return TargetTarget.Bun;
    case SchemaTarget.bun_macro:
      return TargetTarget.BunMacro;
    default:
      return TargetTarget.Browser;
  }
}

export function loaderToApi(self: LoaderLoader): SchemaLoader {
  return TO_API_TABLE[self];
}

export function loaderFromApi(loader: SchemaLoader): LoaderLoader {
  switch (loader) {
    case SchemaLoader._none:
      return LoaderLoader.File;
    case SchemaLoader.jsx:
      return LoaderLoader.Jsx;
    case SchemaLoader.js:
      return LoaderLoader.Js;
    case SchemaLoader.ts:
      return LoaderLoader.Ts;
    case SchemaLoader.tsx:
      return LoaderLoader.Tsx;
    case SchemaLoader.css:
      return LoaderLoader.Css;
    case SchemaLoader.file:
      return LoaderLoader.File;
    case SchemaLoader.json:
      return LoaderLoader.Json;
    case SchemaLoader.jsonc:
      return LoaderLoader.Jsonc;
    case SchemaLoader.toml:
      return LoaderLoader.Toml;
    case SchemaLoader.yaml:
      return LoaderLoader.Yaml;
    case SchemaLoader.json5:
      return LoaderLoader.Json5;
    case SchemaLoader.xml:
      return LoaderLoader.Xml;
    case SchemaLoader.wasm:
      return LoaderLoader.Wasm;
    case SchemaLoader.napi:
      return LoaderLoader.Napi;
    case SchemaLoader.base64:
      return LoaderLoader.Base64;
    case SchemaLoader.dataurl:
      return LoaderLoader.Dataurl;
    case SchemaLoader.text:
      return LoaderLoader.Text;
    case SchemaLoader.bunsh:
      return LoaderLoader.Bunsh;
    case SchemaLoader.html:
      return LoaderLoader.Html;
    case SchemaLoader.sqlite:
      return LoaderLoader.Sqlite;
    case SchemaLoader.sqlite_embedded:
      return LoaderLoader.SqliteEmbedded;
    case SchemaLoader.md:
      return LoaderLoader.Md;
    default:
      return LoaderLoader.C;
  }
}

/**
 * Virtual module backing for a
 * framework-declared built-in: either an import path to redirect to, or
 * inline source code.
 */
export const enum BuiltInModuleKind {
  Import,
  Code,
}
export type BuiltInModule =
  { readonly kind: BuiltInModuleKind.Import; readonly value: Bytes } | { readonly kind: BuiltInModuleKind.Code; readonly value: Bytes };
