"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, endsWith, endsWithText, startsWith } from "../../../rust/bytes.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { pinned, searchBy } from "../../../rust/vec.ts";
import { ch } from "dough";
import type { Externals } from "../options.ts";
import { immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { RESOLVE_PACKAGE_AMONG_TABLE } from "../../common/tables.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { isAbsolute, isPackagePath } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { fromPortable } from "../../paths/portable.ts";
import { CodeImportKind } from "../../sema/resolve/code.ts";

export function isExternal(
  externals: Externals,
  specifier: Bytes,
  kind: CodeImportKind,
  directory: Bytes,
  isNamedByTsconfig: () => boolean,
): boolean {
  if (matchesPattern(externals.patterns.all(), specifier)) return true;
  if (isPackagePath(specifier))
    return matchesPackage(externals.packages.all(), specifier) || (externals.areAllPackages && !isNamedByTsconfig());
  return matchesPath(externals.paths.all(), specifier, kind, directory);
}

function matchesPattern(patterns: Lasting<[Pinned<Buf>, Pinned<Buf>][]>, specifier: Bytes): boolean {
  "use inline";
  return patterns.some(([prefix, suffix]) => {
    return (
      specifier.length >= prefix.length + suffix.length && startsWith(specifier, prefix.bytes()) && endsWith(specifier, suffix.bytes())
    );
  });
}

function matchesPackage(packages: Lasting<Pinned<Buf>[]>, specifier: Bytes): boolean {
  if (packages.length === 0 || endsWithText(specifier, "/")) return false;
  let query = specifier;
  for (;;) {
    if (contains(packages, query)) return true;
    const slash = immutableLastIndexOfChar(query, ch("/"));
    if (slash !== null) query = query.subarray(0, slash);
    else return false;
  }
}

function matchesPath(paths: Lasting<Pinned<Buf>[]>, specifier: Bytes, kind: CodeImportKind, directory: Bytes): boolean {
  if (paths.length === 0) return false;
  if (isAbsolute(specifier)) return contains(paths, specifier);
  if (!isAbsolute(directory)) return false;
  const specifier2 = kind === CodeImportKind.Import ? cowDeref_U8s(fromPortable(specifier)) : specifier;
  const path = pinned(GenericPath.resolve([directory, specifier2]));
  if (endsWith(specifier2, RESOLVE_PACKAGE_AMONG_TABLE)) path.pushTrailingSepHeapBackend();
  return contains(paths, path.asSlice());
}

export function contains(sortedList: Lasting<Pinned<Buf>[]>, bytes: Bytes): boolean {
  "use inline";
  return !(searchBy(sortedList, entry => orderOfBytes(entry.bytes(), bytes)) instanceof ThrownUsize);
}
