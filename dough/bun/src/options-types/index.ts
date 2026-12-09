"use on demand";
import { type Bytes, startsWithText } from "../../rust/bytes.ts";
import { withoutNtPrefix } from "../paths/index.ts";

/**
 * `/$bunfs/` (POSIX) — 8 bytes for one u64 compare; `$` avoids colliding
 * with a real path. Windows uses a drive-letter form so file URLs validate.
 */
const BASE_PATH: string = "/$bunfs/";

function isBunStandaloneFilePathCanonicalized(str_: Bytes): boolean {
  return startsWithText(str_, BASE_PATH);
}

/** True iff `str_` lives under the embedded-module virtual root. */
export function isBunStandaloneFilePath(str_: Bytes): boolean {
  return isBunStandaloneFilePathCanonicalized(withoutNtPrefix(str_));
}
