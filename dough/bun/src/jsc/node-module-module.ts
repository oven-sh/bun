"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { ch } from "dough";
import type { Loader } from "../ast/loader.ts";
import { indexOfCharPos } from "../bun-core/string/immutable.ts";
import type { Strong } from "./strong.ts";
import type { VirtualMachine } from "./virtual-machine.ts";
import { basename as pathsBasename } from "../paths/index.ts";

export const enum CustomLoaderKind {
  Loader,
  Custom,
}
export type CustomLoader =
  | { readonly kind: CustomLoaderKind.Loader; readonly value: Loader }
  | { readonly kind: CustomLoaderKind.Custom; readonly value: Pinned<Strong> };

export function findLongestRegisteredExtension(vm: VirtualMachine, filename: Bytes): CustomLoader | null {
  const basename = pathsBasename(filename);
  let next: usize = 0;
  for (;;) {
    const i = indexOfCharPos(basename, ch("."), next);
    if (i === null) break;
    next = i + 1;
    if (i === 0) continue;
    const ext = basename.subarray(i);
    const value = vm.commonjsCustomExtensions.get(ext);
    if (value !== null) return value;
  }
  return null;
}
