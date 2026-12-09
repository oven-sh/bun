"use on demand";
import type { CoreString } from "../../bun-core/string/index.ts";
import type { ZigStackTrace } from "./zig-stack-trace.ts";

export class ZigException implements Value {
  unused: u8 = 0;

  constructor(
    readonly name: CoreString,
    readonly message: CoreString,
    readonly stack: ZigStackTrace,
    readonly browserUrl: CoreString,
  ) {}
}
