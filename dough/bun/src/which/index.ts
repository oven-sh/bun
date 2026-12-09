"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { containsChar, isNonEmptyField, split } from "../bun-core/string/immutable.ts";
import { MAX_PATH_BYTES } from "../bun-core/util.ts";
import { EXEC_TABLE } from "../common/tables.ts";
import { isExecutableFilePath } from "../model/sys/posix-impl.ts";
import { isAbsolute, withoutLeadingDotSlash, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";

/** Sets `path` to `[cwd/]segment/bin`, each part as it is spelled. Returns whether that is an executable. */
function isExecutableAt(path: Pinned<GenericPath<Pinned<HeapBackend>>>, cwd: Bytes, segment: Bytes, bin: Bytes): boolean {
  path.clear();
  for (const part of [cwd, segment, bin] as const) {
    path.pushTrailingSepHeapBackend();
    path.extendFromSlice(part);
  }
  return isExecutableFilePath(path.asSlice());
}

export function which(path: Bytes, cwd: Bytes, bin: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  if (bin.length >= MAX_PATH_BYTES) return null;
  if (bin.length === 0) return null;
  const found = pinned(GenericPath.new());
  // Do not look absolute paths in $PATH
  if (isAbsolute(bin)) return isExecutableAt(found, NOTHING, NOTHING, bin) ? found : null;
  const cwdTrimmed = withoutTrailingSep(cwd);
  // Do not lookup paths with slashes in $PATH
  if (containsChar(bin, ch("/"))) {
    if (cwd.length === 0) return null;
    const bin2 = withoutLeadingDotSlash(bin);
    return isExecutableAt(found, NOTHING, cwdTrimmed, bin2) ? found : null;
  }
  const cwdForRelativeSegment = isAbsolute(cwd) ? cwdTrimmed : NOTHING;
  const iterator = split(path, EXEC_TABLE);
  for (let segment = iterator.iteratorNext(); segment !== null; segment = iterator.iteratorNext()) {
    if (!isNonEmptyField(segment)) continue;
    // execvp resolves relative $PATH entries after the child's chdir.
    const cwdPrefix = isAbsolute(segment) ? NOTHING : cwdForRelativeSegment;
    if (isExecutableAt(found, cwdPrefix, segment, bin)) return found;
  }
  return null;
}
