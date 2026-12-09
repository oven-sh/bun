"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { bytesIn, callInternal, isTrue } from "../../../../rust/script.ts";
import { StringOrBufferKind, stringOrBufferOwned } from "../../../ahead.ts";
import { MarkedArrayBuffer } from "../../../jsc/array-buffer.ts";
import { jsValueToBunString } from "../../../jsc/jsvalue.ts";
import { type JSValue, jsValueAny } from "../../jsc/js-value.ts";
import { callCheckSlow } from "../../jsc/top-exception-scope.ts";
import type { StringOrBuffer } from "../../../runtime/node/types.ts";

function typesBytes(value: JSValue, takesBlobs: boolean): Bytes | null {
  "use inline";
  return callCheckSlow<Bytes | null>(() => bytesIn(callInternal("asBytes", [jsValueAny(value), takesBlobs])));
}

export function blobOrStringOrBufferFromJs(value: JSValue): Bytes | null {
  return typesBytes(value, true);
}

export function fromJsStable(value: JSValue): StringOrBuffer | null {
  if (isTrue(callInternal("isSteadyBuffer", [jsValueAny(value)]))) {
    return { kind: StringOrBufferKind.Buffer, value: MarkedArrayBuffer.fromArrayBuffer(value) };
  }
  const bytes2 = typesBytes(value, false);
  return bytes2 !== null ? stringOrBufferOwned(Buf.of(bytes2)) : null;
}

export function fromJsToOwnedSlice(value: JSValue): Buf {
  const bytes = typesBytes(value, false);
  if (bytes !== null) return Buf.of(bytes);
  return jsValueToBunString(value).toOwnedSlice();
}
