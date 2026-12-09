"use on demand";
import { Buf, bytesOf16, bytesOf32, bytesOf64 } from "../../../rust/buf.ts";
import { formatted, reversed } from "../../../rust/formatting.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { bitOf, bitsOf, ch, wrapU64 } from "dough";
import { JsError, ThrownJsError } from "../../bun-core/global.ts";
import { utf8BytesSlice } from "../../bun-core/string/index.ts";
import { BIND_AND_EXECUTE_TABLE } from "../../common/tables.ts";
import { stringFromJs, stringIntoJs } from "../../jsc/bun-string-jsc.ts";
import { jsGlobalObjectERRINVALIDARGTYPE } from "../../jsc/index.ts";
import { JSArrayIterator } from "../../jsc/jsarray-iterator.ts";
import { jsGlobalObjectDetermineSpecificType, jsGlobalObjectThrowValue } from "../../jsc/jsglobal-object.ts";
import { jsStringToJs } from "../../jsc/jsstring.ts";
import {
  JSTYPE_Int32Array,
  JSTYPE_JSDate,
  type JSType,
  jsTypeIsArray,
  jsTypeIsArrayBufferLike,
  jsTypeIsObject,
  jsTypeIsString,
  jsTypeIsStringLike,
} from "../../jsc/jstype.ts";
import {
  jsValueAsNumber,
  jsValueImplementsToString,
  jsValueIsDate,
  jsValueIsEmptyOrUndefinedOrNull,
  jsValueIsString,
  jsValuePutIndex,
  jsValueToJsString,
} from "../../jsc/jsvalue.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSVALUE_UNDEFINED, JSValue } from "../../model/jsc/js-value.ts";
import { via_jsErrorToPostgres_ThrownJsError, virtualMachineSqlState } from "../jsc.ts";
import type { PostgresSQLConnection } from "./postgres-sqlconnection.ts";
import { toBinary, writeText } from "./types/date.ts";
import { fromJs, isBytes } from "./types/tag-jsc.ts";
import {
  EXECUTE_AND_SYNC,
  type Length,
  frontendBegin,
  frontendCount,
  lengthEndMessage,
  lengthEndValue,
  lengthReserve,
} from "../../sql/postgres/frontend.ts";
import type { Statement } from "../../sql/postgres/pipeline.ts";
import {
  type ResultFormats,
  TAG_bool,
  TAG_bytea,
  TAG_float8,
  TAG_int4,
  TAG_text,
  TAG_timestamp,
  TAG_timestamptz,
  type Tag,
  tagArrayDelimiter,
  tagArrayElement,
  tagFormatCode,
  tagFromOid,
  tagIsBinaryIn,
  tagIsJson,
} from "../../sql/postgres/types/tag.ts";

/** `null` is NULL, which fits every type. */
export function declaredTypes(values: JSValue): Vec<u32 | null> {
  const iter = JSArrayIterator.init(values);
  // Parse takes `u16::MAX` parameters and refuses a longer list.
  const declared = pinned(roomy<u32 | null>(Math.min(iter.len, 0xffff)));
  for (let value = iter.next(); value !== null; value = iter.next()) {
    declared.push(jsValueIsEmptyOrUndefinedOrNull(value) ? null : fromJs(value));
  }
  return declared.moved();
}

/** A value past the described parameters goes as text: the server reports the count (08P01). */
function parameterTag(statement: Pinned<Statement>, index: usize): Tag {
  const all = statement.parameterTypes();
  return index < all.length ? tagFromOid(all[index]) : TAG_text;
}

function isList(jsType: JSType): boolean {
  "use inline";
  return jsTypeIsArray(jsType) || jsType === JSTYPE_Int32Array;
}

/** A list goes as JSON, an array literal or `String(list)`, an object with `toString` as JSON or that string. */
export function needsParameterTypes(values: JSValue): boolean {
  const iter = JSArrayIterator.init(values);
  for (let value = iter.next(); value !== null; value = iter.next()) {
    const jsType = value.jsType();
    if (!jsTypeIsObject(jsType) || jsTypeIsStringLike(jsType) || jsType === JSTYPE_JSDate || isBytes(jsType)) continue;
    if (isList(jsType) || jsValueImplementsToString(value)) return true;
  }
  return false;
}

/**
 * Replaces each value by the text that `bindAndExecute` sends for it, unless it can encode the value
 * itself without running JS. Once per request: it would take that text for a string.
 * `true`: it replaced one, so user code may have run.
 */
export function stageParameters(values: JSValue, statement: Pinned<Statement>): boolean {
  const iter = JSArrayIterator.init(values);
  let index: u32 = 0;
  let replaced: boolean = false;
  for (let value = iter.next(); value !== null; value = iter.next()) {
    const tag = parameterTag(statement, index);
    const text = parameterText(value, tag, index, statement.isNamed());
    if (text !== null) {
      jsValuePutIndex(values, index, text);
      replaced = true;
    }
    index = (index + 1) >>> 0;
  }
  return replaced;
}

function parameterText(value: JSValue, tag: Tag, index: u32, prepared: boolean): JSValue | null {
  const jsType = value.jsType();
  if (jsValueIsEmptyOrUndefinedOrNull(value)) return null;
  if (jsTypeIsStringLike(jsType)) {
    // With `prepare: false` the type is only known next to some values, and the same query
    // has to store the same string the same way next to all of them.
    if (prepared && tagIsJson(tag)) return stringIntoJs(value.jsonStringifyFast());
    if (jsTypeIsString(jsType)) return null;
    return jsStringToJs(jsValueToJsString(value));
  }
  if (tag === TAG_bytea) {
    if (jsTypeIsArrayBufferLike(jsType)) return null;
    // Its input function takes any text: the server would store `String(value)`.
    const received = jsGlobalObjectDetermineSpecificType(value);
    throw new ThrownJsError(
      jsGlobalObjectThrowValue(
        jsGlobalObjectERRINVALIDARGTYPE(
          `Query parameter $${(index + 1) >>> 0} of type bytea must be a Buffer, TypedArray, ArrayBuffer or string. Received ${formatted(f => received.fmt2(f))}`,
        ),
      ),
    );
  }
  if (!jsTypeIsObject(jsType) || jsType === JSTYPE_JSDate) return null;
  if (!tagIsJson(tag)) {
    if (isList(jsType) && tagArrayElement(tag) !== null) return arrayLiteral(value, tag);
    if (isList(jsType) || jsValueImplementsToString(value)) return jsStringToJs(jsValueToJsString(value));
  }
  return stringIntoJs(value.jsonStringifyFast());
}

function arrayLiteral(list: JSValue, tag: Tag): JSValue {
  const element = tagArrayElement(tag);
  const kind = element !== null && tagIsJson(element) ? 1 : tagArrayDelimiter(tag) === ch(";") ? 2 : 0;
  const function_ = virtualMachineSqlState(bunVm()).postgresqlContext.arrayLiteralFn.get()!;
  const literal = function_.withCall(JSVALUE_UNDEFINED, [list, JSValue.jsNumberFromInt32(kind)]);
  // `call` does nothing for a script context that is gone, and `undefined` would bind as NULL.
  if (!jsValueIsString(literal)) throw new ThrownJsError(JsError.Terminated);
  return literal;
}

/** An accessor of `values` still runs user code, and so does the `toString()` of bytes that a retry sends as text. */
export function bindAndExecute(
  connection: PostgresSQLConnection,
  statement: Pinned<Statement>,
  values: JSValue,
  formats: ResultFormats,
): void {
  const len = statement.parameterTypes().length;
  const name = statement.name;
  const connectionLength = connection.encodeMore((out: Pinned<Buf>): [Length, usize] => {
    const length = frontendBegin(out, ch("B"));
    // The unnamed portal.
    out.push(0);
    out.add(name);
    out.push(0);
    frontendCount(out, len);
    const formatCodes = out.length;
    out.resize(formatCodes + len * 2, 0);
    frontendCount(out, len);
    return [length, formatCodes];
  });
  const [length, formatCodes] = connectionLength;
  const iter = via_jsErrorToPostgres_ThrownJsError(() => JSArrayIterator.init(values));
  let i: usize = 0;
  for (;;) {
    const via$jsErrorToPostgres$ThrownJsError2: JSValue | null = via_jsErrorToPostgres_ThrownJsError(() => iter.next());
    if (via$jsErrorToPostgres$ThrownJsError2 === null) break;
    const jsValue = via$jsErrorToPostgres$ThrownJsError2;
    const tag = parameterTag(statement, i);
    const awaitsText: Length | null = connection.encodeMore((out: Pinned<Buf>): Length | null => {
      if (jsValueIsEmptyOrUndefinedOrNull(jsValue)) {
        out.add(reversed(bytesOf32(-1 >>> 0)));
        return null;
      }
      const valueLength = lengthReserve(out);
      if (writeBinaryParameter(out, tag, jsValue)) out.room[formatCodes + i * 2 + 1] = 1;
      else if (jsValueIsDate(jsValue)) writeText(out, jsValue, tag);
      else return valueLength;
      lengthEndValue(valueLength, out.bytes());
      return null;
    });
    if (awaitsText !== null) {
      const str = via_jsErrorToPostgres_ThrownJsError(() => stringFromJs(jsValue));
      connection.encodeMoreABufVoid(out => {
        out.add(utf8BytesSlice(str.toUtf8()));
        lengthEndValue(awaitsText, out.bytes());
      });
    }
    i++;
  }
  connection.encodeMoreABufVoid((out: Pinned<Buf>): void => {
    const fields = statement.columns.fields;
    if (fields.all().some(x => tagIsBinaryIn(x.typeTag(), formats))) {
      frontendCount(out, fields.length);
      for (const field of fields.all()) out.add(reversed(bytesOf16(tagFormatCode(field.typeTag(), formats))));
    } else {
      out.add(BIND_AND_EXECUTE_TABLE);
    }
    lengthEndMessage(length, out.bytes());
    out.add(EXECUTE_AND_SYNC);
  });
}

function writeBinaryParameter(out: Pinned<Buf>, tag: Tag, value: JSValue): boolean {
  if (tag === TAG_bool && value.isBoolean()) {
    out.push(bitOf(value.asBoolean()));
  } else if (tag === TAG_int4 && value.isInt32()) {
    out.add(reversed(bytesOf32(value.asInt32() >>> 0)));
  } else if (tag === TAG_float8 && value.isNumber()) {
    out.add(reversed(bytesOf64(bitsOf(jsValueAsNumber(value)))));
  } else if (tag === TAG_bytea) {
    const buffer = value.asArrayBuffer();
    if (buffer === null) return false;
    out.add(buffer.byteSlice());
  } else if ((tag === TAG_timestamp || tag === TAG_timestamptz) && jsValueIsDate(value)) {
    const microseconds = toBinary(value);
    if (microseconds === null) return false;
    out.add(reversed(bytesOf64(wrapU64(microseconds))));
  } else {
    return false;
  }
  return true;
}
