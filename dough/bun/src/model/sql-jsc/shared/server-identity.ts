"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { arrayOver, callInternal } from "../../../../rust/script.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type JSValue, jsValueOf } from "../../jsc/js-value.ts";

export function Bun__X509__toJSLegacyEncoding(it: Bytes): JSValue {
  "use inline";
  const buffer = pinned(Buf.of(it));
  return jsValueOf(callInternal("legacyCertificate", [arrayOver(buffer.bytes())]));
}
