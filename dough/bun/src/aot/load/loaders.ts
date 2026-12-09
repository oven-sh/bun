"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { loaderByName, loaderByPathOr_VecU8 } from "../module-keys.ts";
import { Loader } from "../../ast/loader.ts";
import type { HostLoader } from "../../sema/program/code-graph.ts";
import { ScriptKind } from "../../sema/resolve.ts";
import { CodeImportKind } from "../../sema/resolve/code.ts";

const HOST_NUMBER_TABLE: Inline<Bytes, 23> = new Uint8Array([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
]);

export function equalsHostLoaderKind(hostLoaderKind: HostLoaderKind, hostLoaderKind2: HostLoaderKind): boolean {
  switch (hostLoaderKind.kind) {
    case HostLoaderKindTag.ByName:
      return hostLoaderKind2.kind === HostLoaderKindTag.ByName;
    case HostLoaderKindTag.Loader:
      return hostLoaderKind2.kind === HostLoaderKindTag.Loader && hostLoaderKind.value === hostLoaderKind2.value;
  }
}

export function loaderByPath(table: Lasting<[Pinned<Buf>, Loader][]>, path: Bytes, kind: CodeImportKind): Loader {
  "use inline";
  let unnamed: Loader;
  switch (kind) {
    case CodeImportKind.EntryPoint:
      unnamed = Loader.Tsx;
      break;
    case CodeImportKind.Require:
      unnamed = Loader.Ts;
      break;
    default:
      unnamed = Loader.File;
      break;
  }
  return loaderByPathOr_VecU8(table, path, unnamed);
}

export const enum HostLoaderKindTag {
  ByName,
  Loader,
}
export type HostLoaderKind =
  { readonly kind: HostLoaderKindTag.ByName } | { readonly kind: HostLoaderKindTag.Loader; readonly value: Loader };

export const BY_NAME: HostLoader = 0;

function hostNumber(loader: Loader): u8 {
  return HOST_NUMBER_TABLE[loader];
}

function loaderFromHostNumber(number: u8): Loader | null {
  switch (number) {
    case 1:
      return Loader.Jsx;
    case 2:
      return Loader.Js;
    case 3:
      return Loader.Ts;
    case 4:
      return Loader.Tsx;
    case 5:
      return Loader.Css;
    case 6:
      return Loader.File;
    case 7:
      return Loader.Json;
    case 8:
      return Loader.Jsonc;
    case 9:
      return Loader.Toml;
    case 10:
      return Loader.Wasm;
    case 11:
      return Loader.Napi;
    case 12:
      return Loader.Base64;
    case 13:
      return Loader.Dataurl;
    case 14:
      return Loader.Text;
    case 15:
      return Loader.Bunsh;
    case 16:
      return Loader.Sqlite;
    case 17:
      return Loader.SqliteEmbedded;
    case 18:
      return Loader.Html;
    case 19:
      return Loader.Yaml;
    case 20:
      return Loader.Json5;
    case 21:
      return Loader.Md;
    case 22:
      return Loader.Xml;
    case 23:
      return Loader.C;
    default:
      return null;
  }
}

export function toHostLoader(loader: Loader, path: Bytes): HostLoader {
  "use inline";
  if (loader === loaderByName(path)) return BY_NAME;
  return hostNumber(loader);
}

export function toHostLoaderOfAttribute(loader: Loader): HostLoader {
  return hostNumber(loader);
}

export function hostLoaderKind(loader: HostLoader): HostLoaderKind | null {
  "use inline";
  if (loader === BY_NAME) return { kind: HostLoaderKindTag.ByName };
  const loaderFromHostNumber2 = loaderFromHostNumber(loader);
  return loaderFromHostNumber2 !== null ? { kind: HostLoaderKindTag.Loader, value: loaderFromHostNumber2 } : null;
}

export function scriptKindOf(loader: Loader): ScriptKind | null {
  "use inline";
  switch (loader) {
    case Loader.Js:
      return ScriptKind.Js;
    case Loader.Jsx:
      return ScriptKind.Jsx;
    case Loader.Ts:
      return ScriptKind.Ts;
    case Loader.Tsx:
      return ScriptKind.Tsx;
    default:
      return null;
  }
}

export function givesData(loader: Loader): boolean {
  "use inline";
  switch (loader) {
    case Loader.Jsx:
    case Loader.Js:
    case Loader.Ts:
    case Loader.Tsx:
    case Loader.Wasm:
    case Loader.Napi:
    case Loader.C:
      return false;
    default:
      return true;
  }
}

export function isTakenByWrittenType(own: Loader, written: Loader): boolean {
  if (written === Loader.Json || written === Loader.Jsonc || written === Loader.Json5) {
    if (own === Loader.Json || own === Loader.Jsonc || own === Loader.Json5) return true;
    return false;
  }
  if (written === Loader.Text) {
    if (own === Loader.Text || own === Loader.File) return true;
    return false;
  }
  return own === written;
}

export function readsRawBytes(loader: Loader): boolean {
  switch (loader) {
    case Loader.File:
    case Loader.Wasm:
    case Loader.Napi:
    case Loader.C:
    case Loader.Base64:
    case Loader.Dataurl:
    case Loader.Sqlite:
    case Loader.SqliteEmbedded:
      return true;
    default:
      return false;
  }
}
