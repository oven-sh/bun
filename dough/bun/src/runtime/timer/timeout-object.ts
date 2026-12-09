"use on demand";
import { u64 } from "dough";
import { jsTimeoutFromJs } from "../../codegen/generated-bindgen-bun-runtime.ts";
import type { WrapperGuard } from "../../jsc/index.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";

/** `Timeout`, declared in `Timer.bind.ts`. The JS object holds the only ref. */
export class TimeoutObject {
  constructor(
    /** What `+timer` returns. */
    readonly id: u64,
  ) {}

  static fromJs(value: JSValue): WrapperGuard<TimeoutObject> | null {
    return jsTimeoutFromJs(value);
  }
}
