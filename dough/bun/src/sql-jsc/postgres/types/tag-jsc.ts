"use on demand";
import { numberAbs, numberIsSignNegative } from "../../../../rust/formatting.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { domurlCast_35 } from "../../../jsc/domurl.ts";
import { MAX_SAFE_INTEGER, jsGlobalObjectERRINVALIDARGTYPE } from "../../../jsc/index.ts";
import { jsGlobalObjectThrowValue } from "../../../jsc/jsglobal-object.ts";
import {
  JSTYPE_BooleanObject,
  JSTYPE_HeapBigInt,
  JSTYPE_Int32Array,
  JSTYPE_JSDate,
  JSTYPE_NumberObject,
  type JSType,
  jsTypeIsArrayBufferLike,
  jsTypeIsIndexable,
  jsTypeIsStringLike,
} from "../../../jsc/jstype.ts";
import type { JSValue } from "../../../model/jsc/js-value.ts";
import {
  TAG_bool,
  TAG_bytea,
  TAG_float8,
  TAG_int4,
  TAG_int8,
  TAG_numeric,
  TAG_unspecified,
  type Tag,
} from "../../../sql/postgres/types/tag.ts";

/** A buffer stands for its bytes. An Int32Array is a list of numbers, like an Array. */
export function isBytes(jsType: JSType): boolean {
  "use inline";
  return jsTypeIsArrayBufferLike(jsType) && jsType !== JSTYPE_Int32Array;
}

/** The type declared in Parse for `value`. */
export function fromJs(value: JSValue): Tag {
  if (value.isInt32()) return TAG_int4;
  if (value.isNumber()) return fromDouble(value.asDouble());
  if (value.isBoolean()) return TAG_bool;
  if (value.isCell()) {
    const tag = value.jsType();
    if (jsTypeIsStringLike(tag) || tag === JSTYPE_JSDate) return TAG_unspecified;
    if (isBytes(tag)) return TAG_bytea;
    if (tag === JSTYPE_HeapBigInt) {
      if (value.isBigIntInInt64Range(-0x8000000000000000n, 0x7fffffffffffffffn)) return TAG_int8;
      return TAG_numeric;
    }
    // Ban these types:
    if (tag === JSTYPE_NumberObject)
      throw new ThrownJsError(
        jsGlobalObjectThrowValue(jsGlobalObjectERRINVALIDARGTYPE("Number object is ambiguous and cannot be used as a PostgreSQL type")),
      );
    if (tag === JSTYPE_BooleanObject)
      throw new ThrownJsError(
        jsGlobalObjectThrowValue(jsGlobalObjectERRINVALIDARGTYPE("Boolean object is ambiguous and cannot be used as a PostgreSQL type")),
      );
    // It's something internal
    if (!jsTypeIsIndexable(tag) && domurlCast_35(value) === null)
      throw new ThrownJsError(jsGlobalObjectThrowValue(jsGlobalObjectERRINVALIDARGTYPE("Unknown object is not a valid PostgreSQL type")));
  }
  return TAG_unspecified;
}

function fromDouble(number: number): Tag {
  const isSafeInteger = Math.trunc(+number) === number && numberAbs(+number) <= Number(MAX_SAFE_INTEGER);
  // An integer type would drop the sign of -0.
  if (!isSafeInteger || (number === 0 && numberIsSignNegative(+number))) return TAG_float8;
  if (number >= (-0x80000000 as number) && number <= (0x7fffffff as number)) return TAG_int4;
  return TAG_int8;
}
