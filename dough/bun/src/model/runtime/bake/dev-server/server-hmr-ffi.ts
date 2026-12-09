"use on demand";
import type { Any } from "../../../../../../bun/rust/script.ts";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { callInternal } from "../../../../../rust/script.ts";
import { textOfUtf8 } from "../../../../../rust/texts.ts";
import type { CoreString } from "../../../../bun-core/string/index.ts";
import { type JSValue, jsValueOf } from "../../../jsc/js-value.ts";
import { callCheckSlow } from "../../../jsc/top-exception-scope.ts";
import { stringGiven } from "../../../outside.ts";

export function bakeLoadServerHmrPatch(code: CoreString): JSValue {
  "use inline";
  return callCheckSlow<JSValue>(() => jsValueOf(callInternal("patchServerOfPages", [stringGiven(code), undefined])));
}

export function bakeLoadServerHmrPatchWithSourceMap(code: CoreString, map: Bytes | null, len: usize): JSValue {
  const map2 = textOfUtf8(map!.subarray(0, len)) as Any;
  return callCheckSlow<JSValue>(() => jsValueOf(callInternal("patchServerOfPages", [stringGiven(code), map2])));
}

export function bakeLoadInitialServerCode(code: CoreString, isSeparate: boolean): JSValue {
  "use inline";
  return callCheckSlow<JSValue>(() => jsValueOf(callInternal("startServerOfPages", [stringGiven(code), isSeparate])));
}
