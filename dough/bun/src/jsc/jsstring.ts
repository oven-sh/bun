"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { callInternal } from "../../rust/script.ts";
import type { Utf8Bytes } from "../bun-core/string/index.ts";
import type { JSStringView } from "../model/jsc/js-string.ts";
import { JSValue } from "../model/jsc/js-value.ts";
import { jsStringGiven, usizeTaken } from "../model/outside.ts";

export function jsStringToJs(self: string): JSValue {
  return JSValue.fromCell<string | null>(self);
}

export function jsStringLength(self: string): usize {
  "use inline";
  return usizeTaken(callInternal("JSC__JSString__length", [jsStringGiven(self)]));
}

/** UTF-8 bytes; borrows when 8-bit ASCII, allocates otherwise. Never refs. */
export function jsStringViewToUtf8(self: JSStringView): Utf8Bytes {
  return self.view.toUtf82();
}

export function jsStringViewFmt(self: JSStringView, f: Formatter): true | null {
  return self.view.fmt2(f);
}
