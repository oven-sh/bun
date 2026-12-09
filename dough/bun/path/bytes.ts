// What bun_paths does on POSIX.
import { ch } from "dough";
import { Vec8 } from "../rust/bytes.ts";
import { normalizePosixLatin1 } from "./tidy.ts";

export const hasTrailingSeparator = (path: Uint8Array): boolean => path.length > 0 && path[path.length - 1] === ch("/");
export const isAbsolute = (path: Uint8Array): boolean => path.length > 0 && path[0] === ch("/");

export function pushTrailingSeparator(path: Vec8): void {
  if (path.length > 0 && !hasTrailingSeparator(path.view())) path.push(ch("/"));
}

export function joined(a: Uint8Array, b: Uint8Array): Uint8Array {
  const both = new Vec8(a.length + b.length + 1);
  both.add(a);
  if (b.length > 0) pushTrailingSeparator(both);
  both.add(b);
  const buffer = new Uint8Array(both.length + 2);
  return normalizePosixLatin1(both.view(), buffer).slice();
}
