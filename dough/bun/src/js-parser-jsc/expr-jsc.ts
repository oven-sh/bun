"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { boxed } from "../../rust/pointers.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { copyOver } from "dough";
import {
  jsValueCreateEmptyArray,
  jsValueCreateEmptyObject,
  jsValueJsEmptyString,
  jsValuePutIndex,
  jsValuePutToPropertyKey,
} from "../ahead.ts";
import {
  type ArrayJSON,
  type EArray,
  type ENumber,
  type EObject,
  type EString,
  type InlinedEnum,
  type JsonValue,
  JsonValueKind,
  type ObjectJSON,
  type TomlDateTimeKind,
} from "../ast/e.ts";
import { type Data, DataKind, type Expr } from "../ast/expr.ts";
import { type Property, PropertyKind } from "../ast/g.ts";
import { ThrownToJSError, ToJSError, storeRefAsPtr, storeRefGet } from "../ast/nodes.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import { wtf8ToUtf16Alloc } from "../bun-core/string/immutable.ts";
import type { StackCheck } from "../bun-core/util.ts";
import { vecLenU32, vecSlice } from "../collections/vec-ext.ts";
import { stringIntoJs } from "../jsc/bun-string-jsc.ts";
import { jsGlobalObjectThrow, jsGlobalObjectThrowStackOverflow } from "../jsc/jsglobal-object.ts";
import { slice16 } from "../model/ast/e.ts";
import { createUninitializedLatin1, createUninitializedUtf16 } from "../model/core/string.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { jsonRowsToJs } from "../model/js-parser-jsc/expr-jsc.ts";
import { Bun__Temporal__fromDateTimeLiteral } from "../model/jsc/cpp.ts";
import { JSVALUE_FALSE, JSVALUE_NULL, JSVALUE_TRUE, JSVALUE_UNDEFINED, JSValue } from "../model/jsc/js-value.ts";

/**
 * Map a `JsError` into the AST-layer `ToJSError`. Orphan rules forbid
 * `impl From<JsError> for ToJSError` here (both foreign), so callers use
 * `.map_err(js_err)?` instead of bare `?`.
 */
function jsErr(e: JsError): ToJSError {
  "use inline";
  if (e === JsError.Thrown || e === JsError.Terminated) return ToJSError.JSError;
  return ToJSError.OutOfMemory;
}

export function exprJscExprToJs(this_: Expr): JSValue {
  return dataToJs(this_.data);
}

/**
 * The inverse of `jsErr`, for host functions returning a data-format
 * parse (JSON/XML rows never produce the conversion variants).
 */
function toJsError(e: ToJSError): JsError {
  "use inline";
  if (e === ToJSError.OutOfMemory) return JsError.OutOfMemory;
  if (e === ToJSError.JSError) return JsError.Thrown;
  return jsGlobalObjectThrow("Cannot convert value to JS");
}

export function exprExprJscToJs(self: Expr): JSValue {
  return exprJscExprToJs(self);
}

function dataToJs(this_: Data): JSValue {
  return dataToJsWithCheck(this_, init());
}

function dataToJsWithCheck(this_: Data, stackCheck: StackCheck): JSValue {
  if (!isSafeToRecurse(stackCheck)) throw new ThrownToJSError(jsErr(jsGlobalObjectThrowStackOverflow()));
  let boolean_: boolean;
  switch (this_.kind) {
    case DataKind.EArray:
      return arrayToJs(storeRefAsPtr<EArray>(this_.value)!, stackCheck);
    case DataKind.EObject:
      return objectToJs(storeRefAsPtr<EObject>(this_.value)!, stackCheck);
    case DataKind.EObjectJSON:
      return objectJsonToJs(this_.value.value);
    case DataKind.EArrayJSON:
      return arrayJsonToJs(this_.value.value);
    case DataKind.EString: {
      const e = this_.value;
      const kind = storeRefAsPtr<Pinned<EString>>(e)!.tomlDatetime;
      if (kind !== null) return viaJsError(() => tomlDatetimeToJs(storeRefAsPtr<Pinned<EString>>(e)!.slice8(), kind));
      return stringToJs(storeRefAsPtr<Pinned<EString>>(e)!);
    }
    case DataKind.ENull:
      return JSVALUE_NULL;
    case DataKind.EUndefined:
      return JSVALUE_UNDEFINED;
    case DataKind.EBoolean:
      boolean_ = this_.value;
      break;
    case DataKind.EBranchBoolean:
      boolean_ = this_.value;
      break;
    case DataKind.ENumber:
      return numberToJs(this_.value);
    case DataKind.EInlinedEnum: {
      const inlined = this_.value;
      // ExprData::EBigInt(e) => e.to_js(ctx, exception),
      return dataToJsWithCheck(storeRefAsPtr<Pinned<InlinedEnum>>(inlined)!.value.data, stackCheck);
    }
    case DataKind.EIdentifier:
    case DataKind.EImportIdentifier:
    case DataKind.EPrivateIdentifier:
    case DataKind.ECommonjsExportIdentifier:
      throw new ThrownToJSError(ToJSError.CannotConvertIdentifierToJS);
    default:
      throw new ThrownToJSError(ToJSError.CannotConvertArgumentTypeToJS);
  }
  return boolean_ ? JSVALUE_TRUE : JSVALUE_FALSE;
}

function arrayToJs(this_: EArray, stackCheck: StackCheck): JSValue {
  const items = vecSlice<Vec<Expr>, Expr>(this_.items);
  const array = viaJsError(() => jsValueCreateEmptyArray(items.length));
  for (let j = 0; j < items.length; j++) {
    const expr = items[j];
    try {
      jsValuePutIndex(array, j >>> 0, dataToJsWithCheck(expr.data, stackCheck));
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      throw new ThrownToJSError(jsErr(e.error));
    }
  }
  return array;
}

function numberToJs(this_: ENumber): JSValue {
  return JSValue.jsNumber(this_);
}

function objectToJs(this_: EObject, stackCheck: StackCheck): JSValue {
  const obj = jsValueCreateEmptyObject(vecLenU32(this_.properties));
  const props = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(this_.properties);
  for (const prop of props) {
    if (prop.kind !== PropertyKind.Normal || prop.classStaticBlock !== null || prop.key === null || prop.value === null)
      throw new ThrownToJSError(ToJSError.CannotConvertArgumentTypeToJS);
    const key = dataToJsWithCheck(prop.key.data, stackCheck);
    const value = dataToJsWithCheck(prop.value!.data, stackCheck);
    viaJsError(() => jsValuePutToPropertyKey(obj, key, value));
  }
  return obj;
}

function objectJsonToJs(this_: ObjectJSON): JSValue {
  "use inline";
  const root: JsonValue = { kind: JsonValueKind.Object, value: boxed<ObjectJSON>(this_) };
  return jsonRowsToJs(root, this_.getTape());
}

function arrayJsonToJs(this_: ArrayJSON): JSValue {
  "use inline";
  const root: JsonValue = { kind: JsonValueKind.Array, value: boxed<ArrayJSON>(this_) };
  return jsonRowsToJs(root, this_.getTape());
}

/**
 * A TOML date/time literal as the Temporal object of its kind. `text` must
 * be ASCII that `Temporal.*.from` accepts verbatim.
 */
function tomlDatetimeToJs(text: Bytes, kind: TomlDateTimeKind): JSValue {
  return Bun__Temporal__fromDateTimeLiteral(text, kind);
}

function utf8BytesToJs(bytes: Bytes): JSValue {
  if (bytes.length === 0) return jsValueJsEmptyString();
  const utf16 = wtf8ToUtf16Alloc(bytes);
  if (utf16 !== null) {
    const [out, chars] = createUninitializedUtf16(utf16.length);
    copyOver(chars, 0, utf16.all());
    return viaJsError(() => stringIntoJs(out));
  }
  const [out, chars] = createUninitializedLatin1(bytes.length);
  chars.set(bytes);
  return viaJsError(() => stringIntoJs(out));
}

function stringToJs(s: Pinned<EString>): JSValue {
  // Callers here only have `&s` and no bump arena, so flatten the
  // rope into a temporary heap buffer and serialize from that
  // instead. Ropes are only ever built from UTF-8 parts
  // (`resolveRopeIfNeeded` is a no-op for UTF-16).
  if (s.next !== null && s.isUtf8()) {
    const bytes = pinned(new Buf(s.ropeLen));
    bytes.add(s.slice8());
    let next: Pinned<EString> | null = s.next;
    for (;;) {
      if (next === null) break;
      const part2: Pinned<EString> = storeRefGet<Pinned<EString>>(next);
      bytes.add(part2.data);
      next = part2.next;
    }
    return utf8BytesToJs(bytes.bytes());
  }
  if (!s.isPresent()) return jsValueJsEmptyString();
  if (s.isUtf8()) return utf8BytesToJs(s.slice8());
  const utf16 = slice16(s);
  const [out, chars] = createUninitializedUtf16(utf16.length);
  copyOver(chars, 0, utf16);
  return viaJsError(() => stringIntoJs(out));
}

export function viaToJSError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownToJSError)) throw e;
    throw new ThrownJsError(toJsError(e.error));
  }
}

function viaJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownToJSError(jsErr(e.error));
  }
}
