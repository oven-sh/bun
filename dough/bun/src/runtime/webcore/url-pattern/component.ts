"use on demand";
import type { CoreString } from "../../../bun-core/string/index.ts";
import { jsRegExpTest } from "../../../jsc/bindgen/reg-exp.ts";
import { EncodedSlice } from "../../../model/core/string.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import { SPECIAL_SCHEMES } from "./canonicalize.ts";

export class Component implements Value {
  constructor(
    readonly pattern: CoreString,
    readonly regExp: JSValue,
    readonly hasRegexpGroups: boolean,
  ) {}
}

/** <https://urlpattern.spec.whatwg.org/#protocol-component-matches-a-special-scheme> */
export function matchesSpecialScheme(protocol: JSValue): boolean {
  for (const [scheme] of SPECIAL_SCHEMES) if (jsRegExpTest(protocol, EncodedSlice.latin1(scheme))) return true;
  return false;
}
