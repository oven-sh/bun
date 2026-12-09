"use on demand";
"use among threads";
import { isText } from "../../rust/bytes.ts";
import { utf8BytesSlice } from "../bun-core/string/index.ts";
import { jsValueIsString, jsValueToUtf8 } from "../jsc/jsvalue.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import { SourceMapMode } from "../options-types/schema.ts";

export function sourceMapModeFromJs(value: JSValue): SourceMapMode | null {
  if (jsValueIsString(value)) {
    const str = jsValueToUtf8(value);
    const utf82 = utf8BytesSlice(str);
    if (isText(utf82, "none")) return SourceMapMode.None;
    if (isText(utf82, "inline")) return SourceMapMode.Inline;
    if (isText(utf82, "external")) return SourceMapMode.External;
    if (isText(utf82, "linked")) return SourceMapMode.Linked;
  }
  return null;
}
