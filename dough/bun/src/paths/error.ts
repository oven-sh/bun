"use on demand";
import { SystemErrno } from "../errno/linux-errno.ts";

export function systemErrnoFrom(): SystemErrno {
  return SystemErrno.ENAMETOOLONG;
}
