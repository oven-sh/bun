"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { SysErrorError } from "../../sys/error.ts";

export class ThrownVecU8AndSysErrorError {
  constructor(readonly error: [Pinned<Buf>, Pinned<SysErrorError>]) {}
}
