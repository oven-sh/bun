"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import type { SysErrorError } from "../sys/error.ts";

export class ThrownU8sAndSysErrorError {
  constructor(readonly error: [Bytes, Pinned<SysErrorError>]) {}
}
