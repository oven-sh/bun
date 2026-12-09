import { ch } from "dough";
import { lookUpLoaderNames } from "./tables.ts";

export const enum Loader {
  Jsx = 0,
  Js = 1,
  Ts = 2,
  Tsx = 3,
  Css = 4,
  File = 5,
  Json = 6,
  Jsonc = 7,
  Toml = 8,
  Wasm = 9,
  Napi = 10,
  Base64 = 11,
  Dataurl = 12,
  Text = 13,
  Bunsh = 14,
  Sqlite = 15,
  SqliteEmbedded = 16,
  Html = 17,
  Yaml = 18,
  Json5 = 19,
  Md = 20,
  Xml = 21,
}

export function loaderFromString(slice: Uint8Array): Loader | null {
  const slice2 = slice.length !== 0 && slice[0] === ch(".") ? slice.subarray(1) : slice;
  const it = lookUpLoaderNames(slice2);
  return it !== null ? it : lookUpLoaderNames(slice2);
}

export function loaderIsJsx(loader: Loader): boolean {
  "use inline";
  return loader === Loader.Jsx || loader === Loader.Tsx;
}

export function loaderIsTypescript(loader: Loader): boolean {
  "use inline";
  return loader === Loader.Tsx || loader === Loader.Ts;
}
