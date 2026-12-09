"use on demand";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { HighlighterOptions, escapePowershellFmt, fmtJavascript } from "../bun-core/fmt.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { FmtJscFormatter } from "../codegen/generated-bindgen-bun-jsc.ts";
import { cloneUtf8 } from "../model/core/string.ts";

/** Internal function for testing in highlighter.test.ts */
export function fmtString(code: Bytes, formatterId: FmtJscFormatter): CoreString {
  const buffer = MutableString.initEmpty();
  switch (formatterId) {
    case FmtJscFormatter.HighlightJavascript: {
      const formatter = fmtJavascript(code, new HighlighterOptions(true, false, false));
      let rest = bytesOf(displayed(formatter));
      while (rest.length > 0) {
        const written = buffer.writeBytes(rest);
        if (written === null) break;
        rest = rest.subarray(written);
      }
      if (rest.length !== 0) throw new ThrownJsError(JsError.OutOfMemory);
      break;
    }
    case FmtJscFormatter.HighlightJavascriptRedacted: {
      const formatter = fmtJavascript(code, new HighlighterOptions(true, false, true));
      let rest = bytesOf(displayed(formatter));
      while (rest.length > 0) {
        const written = buffer.writeBytes(rest);
        if (written === null) break;
        rest = rest.subarray(written);
      }
      if (rest.length !== 0) throw new ThrownJsError(JsError.OutOfMemory);
      break;
    }
    default: {
      let rest = bytesOf(formatted(f => escapePowershellFmt(code, f)));
      while (rest.length > 0) {
        const written = buffer.writeBytes(rest);
        if (written === null) break;
        rest = rest.subarray(written);
      }
      if (rest.length !== 0) throw new ThrownJsError(JsError.OutOfMemory);
      break;
    }
  }
  return cloneUtf8(buffer.list.bytes());
}
