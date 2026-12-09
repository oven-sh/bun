"use on demand";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { unsignedAbsI64 } from "../../rust/integers.ts";
import { i64, int } from "dough";
import { SystemErrno, strFromSystemErrno, errnoLinuxErrnoStrFromSystemErrno, systemErrnoFromRepr } from "./linux-errno.ts";
import { errno } from "../model/core/ffi.ts";

/** The thread-local errno as `E` (`SUCCESS` when it is 0). */
export function lastError(): SystemErrno {
  "use inline";
  const errno2 = errno();
  return errno2 >= 0 && errno2 <= 0xffff ? systemErrnoFromRaw(errno2) : SystemErrno.EUNKNOWN;
}

/** The kernel is not bound to this table (FUSE, `ENOTSUPP` 524): an undeclared code is `EUNKNOWN`. */
export function systemErrnoFromRaw(n: u16): SystemErrno {
  "use inline";
  const e = systemErrnoFromRepr(n);
  if (e !== null) return e;
  return SystemErrno.EUNKNOWN;
}

export function systemErrnoInit(code: i64): SystemErrno | null {
  "use inline";
  const unsignedAbsI642 = unsignedAbsI64(code);
  return unsignedAbsI642 <= 0xffffn ? systemErrnoFromRepr(int(unsignedAbsI642)) : null;
}

export function systemErrnoFmt(self: SystemErrno, f: Formatter): true | null {
  "use inline";
  f.add(errnoLinuxErrnoStrFromSystemErrno(self));
  return true;
}

export function systemErrnoErrNameName(self: SystemErrno): Bytes {
  return bytesOf(strFromSystemErrno(self));
}

/**
 * Platform errno integer → its `SystemErrno` tag name.
 * `null` for `0` (SUCCESS), out-of-range, or non-positive input —
 * the contract bun_core's `coreutils_error_map` relies on.
 */
export function bunErrnoSystemErrnoName(errno: i32): string | null {
  "use inline";
  if (!(errno >= 0 && errno <= 0xffff && errno !== 0)) return null;
  const repr = systemErrnoFromRepr(errno);
  return repr !== null ? strFromSystemErrno(repr) : null;
}
