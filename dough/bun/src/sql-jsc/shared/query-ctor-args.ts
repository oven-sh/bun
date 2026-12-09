"use on demand";
import { ThrownJsError } from "../../bun-core/global.ts";
import type { CoreString } from "../../bun-core/string/index.ts";
import { jsGlobalObjectThrowInvalidArguments } from "../../jsc/jsglobal-object.ts";
import { jsValueGetLength } from "../../jsc/jsvalue.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";

export function validate(query: CoreString, values: JSValue, simple: boolean): void {
  if (simple) {
    if (jsValueGetLength(values) > 0n) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("simple query cannot have parameters"));
    if (query.getLength() >= 0x7fffffff) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("query is too long"));
  }
}
