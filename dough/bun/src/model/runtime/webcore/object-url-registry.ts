"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { callInternal } from "../../../../rust/script.ts";
import { textOfUtf8 } from "../../../../rust/texts.ts";
import { jsValueAsClassRef } from "../../../jsc/jsvalue.ts";
import { Blob } from "../../../jsc/webcore-types.ts";
import { jsValueOf } from "../../jsc/js-value.ts";

export function objectURLRegistryResolveAndDupe(id: Bytes): Blob | null {
  const classRef = jsValueAsClassRef<Blob, typeof Blob>(jsValueOf(callInternal("blobOfURL", [textOfUtf8(id)])), Blob);
  return classRef !== null ? classRef.native.dupe() : null;
}
