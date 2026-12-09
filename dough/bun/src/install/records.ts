"use on demand";
"use among threads";
import type { SysErrorError } from "../sys/error.ts";

export class ThrownSplitNameError {
  constructor(readonly error: true) {}
}

export class ThrownSubtreeError {
  constructor(readonly error: true) {}
}

export class ThrownSysErrorErrorAndStr {
  constructor(readonly error: [Pinned<SysErrorError>, string]) {}
}
