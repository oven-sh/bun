"use on demand";
import type { WrapperGuard } from "../../jsc/index.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";

/**
 * Every JS-facing member takes `&Response` (not
 * `&mut Response`) so re-entrant JS calls cannot stack two `&mut` to the same
 * instance. Fields the members mutate are therefore wrapped in `Cell` (Copy
 * scalars) or `JsCell` (non-Copy `body`/`init`/`url`/`jsRef`). Both are
 * `#[repr(transparent)]`, so `#[repr(C)]` field layout is unchanged.
 */
export class Response {
  static fromJs(self: JSValue): WrapperGuard<Response> | null {
    return null;
  }
}
