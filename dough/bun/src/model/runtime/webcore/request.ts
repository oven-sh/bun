"use on demand";
import type { CoreString } from "../../../bun-core/string/index.ts";
import type { WrapperGuard } from "../../../jsc/index.ts";
import type { JSValue } from "../../jsc/js-value.ts";

export class Request {
  constructor(readonly url: CoreString) {}

  static fromJs(self: JSValue): WrapperGuard<Request> | null {
    return null;
  }
}
