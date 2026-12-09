"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { letters } from "dough";
import { trimLeft } from "../../bun-alloc/index.ts";
import { hasPrefix } from "../../bun-core/string/immutable.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import { isAbsolute, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { ThrownUrlErrorError } from "../../url/error.ts";
import type { URL } from "../../url/index.ts";

/**
 * Append the public path of `to` relative to `dir` to `out`, prefixed by
 * `origin` (and `assetPrefix` when `origin` is absolute). Called by both the
 * bundler dev-server and `Bun.FileSystemRouter`'s `scriptSrc` getter.
 *
 * The output is raw path bytes. POSIX paths are arbitrary byte sequences;
 * `createUtf8ForJs` replaces invalid UTF-8 with U+FFFD.
 */
export function getPublicPathWithAssetPrefix(to: Bytes, dir: Bytes, origin: Pinned<URL>, assetPrefix: Bytes, out: Pinned<Buf>): void {
  const isBelowDir = hasPrefix(to, dir);
  let relative: Pinned<GenericPath<Pinned<HeapBackend>>>;
  let relativePath: Bytes;
  if (isBelowDir) {
    relativePath = withoutTrailingSep(to.subarray(dir.length));
  } else {
    relative = GenericPath.relative(dir, to).intoPortable();
    relativePath = relative.asSlice();
  }
  if (!origin.isAbsolute()) {
    out.add(trimLeft(relativePath, letters("/")));
    return;
  }
  const isOnAnotherVolume = !isBelowDir && isAbsolute(relativePath);
  if (isOnAnotherVolume || hasPrefix(relativePath, letters("..")) || hasPrefix(relativePath, letters("./"))) {
    let resolved: Pinned<GenericPath<Pinned<HeapBackend>>>;
    let absPath: Bytes;
    if (isAbsolute(to)) {
      absPath = to;
    } else {
      resolved = GenericPath.resolve([virtualMachineGet().topLevelDir(), to]);
      absPath = resolved.asSlice();
    }
    out.reserve(origin.origin.length + 5 + absPath.length);
    out.add(origin.origin);
    out.addShort(0x3a7362612fn, 5);
    out.add(absPath);
    return;
  }
  // Upper bound of what `joinWrite` emits: `origin`, "/", and a normalized
  // path at most two separators longer than `assetPrefix` + `relativePath`.
  out.reserve(origin.origin.length + assetPrefix.length + relativePath.length + 3);
  if (origin.joinWrite(out, assetPrefix, relativePath) instanceof ThrownUrlErrorError) unreachable();
}
