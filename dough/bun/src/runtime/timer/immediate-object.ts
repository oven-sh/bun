"use on demand";
import { u64 } from "dough";
import { jsImmediateFromJs } from "../../codegen/generated-bindgen-bun-runtime.ts";
import type { WrapperGuard } from "../../jsc/index.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";

/** `Immediate`, declared in `Timer.bind.ts`. The JS object holds a ref, and so does the loop's queue. */
export class ImmediateObject {
  constructor(readonly id: u64) {}

  static fromJs(value: JSValue): WrapperGuard<ImmediateObject> | null {
    return jsImmediateFromJs(value);
  }
}
