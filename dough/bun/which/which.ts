// From which/lib.rs, for POSIX
import { ch } from "dough";
import { isAbsolute, pushTrailingSeparator } from "../path/bytes.ts";
import { NOTHING, Parts, startsWithText, Vec8 } from "../rust/bytes.ts";
import { countWhileBack } from "../rust/core.ts";
import { isExecutableFile } from "../sys/files.ts";

/** Sets `path` to `[cwd/]segment/bin`, each part as it is spelled. */
function isExecutableAt(path: Vec8, cwd: Uint8Array, segment: Uint8Array, bin: Uint8Array): boolean {
  path.truncate(0);
  path.add(cwd);
  pushTrailingSeparator(path);
  path.add(segment);
  pushTrailingSeparator(path);
  path.add(bin);
  return isExecutableFile(path.view());
}

export function which(path: Uint8Array, cwd: Uint8Array, bin: Uint8Array): Vec8 | null {
  if (bin.length === 0) return null;
  const found = new Vec8();
  if (isAbsolute(bin)) return isExecutableAt(found, NOTHING, NOTHING, bin) ? found : null;
  const trimmed = cwd.subarray(0, Math.max(cwd.length - countWhileBack(cwd, c => c === ch("/")), Math.min(cwd.length, 1)));
  if (bin.includes(ch("/"))) {
    if (cwd.length === 0) return null;
    return isExecutableAt(found, NOTHING, trimmed, startsWithText(bin, "./") ? bin.subarray(2) : bin) ? found : null;
  }
  const segments = new Parts(path, ":");
  for (let segment = segments.next(); segment !== null; segment = segments.next()) {
    // execvp resolves relative entries after the child's chdir.
    const before = isAbsolute(segment) || !isAbsolute(cwd) ? NOTHING : trimmed;
    if (segment.length > 0 && isExecutableAt(found, before, segment, bin)) return found;
  }
  return null;
}
