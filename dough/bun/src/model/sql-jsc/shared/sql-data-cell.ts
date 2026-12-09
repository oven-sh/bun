"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { caught, unreachable } from "../../../../rust/core.ts";
import { numberIsInfinite } from "../../../../rust/formatting.ts";
import { type Any, callInternal, defineProperty, takeException } from "../../../../rust/script.ts";
import { type VecLike, pinned } from "../../../../rust/vec.ts";
import { EMPTY, letters, subarray } from "dough";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { CoreString } from "../../../bun-core/string/index.ts";
import { ArrayBuffer } from "../../../jsc/array-buffer.ts";
import { stringToJs } from "../../../jsc/bun-string-jsc.ts";
import { type ExternColumnIdentifier, ExternColumnIdentifierKind } from "../../../jsc/jsobject.ts";
import {
  jsValueCreateArrayFromIter,
  jsValueCreateArrayFromSlice,
  jsValueCreateEmptyObject,
  jsValueFromBoolean,
  jsValueFromDateNumber,
  jsValueIsArray,
  jsValueJsEmptyString,
  jsValuePutIndex,
} from "../../../jsc/jsvalue.ts";
import { string_TextOf } from "../../core/string.ts";
import { BunString__toJSON } from "../../jsc/cpp.ts";
import { JSVALUE_NULL, JSValue, jsValueAny, jsValueOf } from "../../jsc/js-value.ts";
import { callCheckSlow } from "../../jsc/top-exception-scope.ts";
import { u8sGiven } from "../../outside.ts";
import type { CachedStructure } from "../../../sql-jsc/shared/cached-structure.ts";
import { type Flags, SQLDataCell, ValueKind } from "../../../sql-jsc/shared/sqldata-cell.ts";

export function newArray<U extends VecLike<unknown>>(items: Pinned<U>): U {
  return items.moved();
}

function swapped(elements: Lasting<Bytes[]>): Buf {
  const all = pinned(new Buf());
  for (const part of elements) {
    const all2: Lasting<u8[]> = [part[7], part[6], part[5], part[4]];
    for (const item of all2) all.push(item);
  }
  return all.moved();
}

export function int32Array(elements: Lasting<Bytes[]>): SQLDataCell {
  "use inline";
  return SQLDataCell.new({ kind: ValueKind.Int32Array, value: swapped(elements) }).moved();
}

export function float32Array(elements: Lasting<Bytes[]>): SQLDataCell {
  "use inline";
  return SQLDataCell.new({ kind: ValueKind.Float32Array, value: swapped(elements) }).moved();
}

export function raw(bytes: Bytes): SQLDataCell {
  "use inline";
  return SQLDataCell.new({ kind: ValueKind.Raw, value: pinned(Buf.of(bytes)) }).moved();
}

function view(kind: Bytes, it: Pinned<Buf>): JSValue {
  "use inline";
  return jsValueOf(callInternal("viewOver", [u8sGiven(kind), jsValueAny(ArrayBuffer.createUint8Array(it.bytes()))]));
}

function valueOf(cell: Pinned<SQLDataCell>): JSValue {
  const x = cell.value;
  let x2: JSValue;
  switch (x.kind) {
    case ValueKind.Null:
      x2 = JSVALUE_NULL;
      break;
    case ValueKind.Json:
      if (x.value === null) {
        x2 = JSVALUE_NULL;
        break;
      }
      if (x.value !== null) {
        x2 = BunString__toJSON(CoreString.adoptWtfImpl(x.value.get()));
        break;
      }
      unreachable();
    case ValueKind.String:
      if (x.value === null) {
        x2 = jsValueJsEmptyString();
        break;
      }
      if (x.value !== null) {
        x2 = stringToJs(CoreString.adoptWtfImpl(x.value.get()));
        break;
      }
      unreachable();
    case ValueKind.Float8:
      x2 = JSValue.jsNumber(x.value);
      break;
    case ValueKind.Int4:
      x2 = JSValue.jsNumberFromInt32(x.value);
      break;
    case ValueKind.Uint4:
      x2 = JSValue.jsNumber(x.value);
      break;
    case ValueKind.Int8:
      x2 = JSValue.fromInt64NoTruncate(x.value);
      break;
    case ValueKind.Uint8:
      x2 = JSValue.fromUint64NoTruncate(x.value);
      break;
    case ValueKind.Bool:
      x2 = jsValueFromBoolean(x.value);
      break;
    case ValueKind.Date: {
      const it = x.value;
      if (numberIsInfinite(+it)) {
        x2 = JSValue.jsNumber(it);
        break;
      }
      x2 = jsValueFromDateNumber(x.value);
      break;
    }
    case ValueKind.Bytea:
      x2 = ArrayBuffer.createBuffer(x.value.bytes());
      break;
    case ValueKind.Raw:
      x2 = ArrayBuffer.createBuffer(x.value.bytes());
      break;
    case ValueKind.Array: {
      const all = x.value.all();
      x2 = jsValueCreateArrayFromIter(all, it => valueOf(it));
      break;
    }
    case ValueKind.Numbers:
      x2 = jsValueCreateArrayFromSlice(x.value.all());
      break;
    case ValueKind.Int32Array: {
      const it = x.value;
      x2 = view(letters("Int32Array"), it);
      break;
    }
    case ValueKind.Float32Array: {
      const it = x.value;
      x2 = view(letters("Float32Array"), it);
      break;
    }
  }
  return x2;
}

/** Empty if there is none, and nothing has been thrown then. */
export function valueIfAny(cell: Pinned<SQLDataCell>): Any {
  const result = caught(() => valueOf(cell), ThrownJsError);
  if (!(result instanceof ThrownJsError)) return jsValueAny(result);
  takeException();
  return EMPTY;
}

/** What rows look like, unless they take more than names in order */
export function pattern(structure: JSValue | null, flags: Flags): JSValue | null {
  return (flags & 5) === 0 ? structure : null;
}

export function toJsObject(
  array: JSValue,
  given: JSValue,
  cells: Lasting<Pinned<SQLDataCell>[]>,
  given2: Flags,
  resultMode: u8,
  cached: Pinned<CachedStructure> | null,
): JSValue {
  let row: JSValue;
  if (resultMode === 0) {
    const externColumnIdentifiers = cached !== null ? (cached.fields !== null ? cached.fields : null) : null;
    const all: Lasting<ExternColumnIdentifier[]> = externColumnIdentifiers !== null ? externColumnIdentifiers : [];
    let left: Lasting<ExternColumnIdentifier[]> = all;
    const object = jsValueCreateEmptyObject(cells.length);
    for (const cell of cells) {
      if (cell.isIndexedColumn >= 2) continue;
      const out = valueOf(cell);
      if (cell.isIndexedColumn === 1) {
        jsValuePutIndex(object, cell.index, out);
      } else {
        let name: CoreString | null = null;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const it = left2[0];
          const string2 = it.kind === ExternColumnIdentifierKind.Name ? it.value : null;
          if (string2 === null) continue;
          name = string2;
          break;
        }
        if (name !== null) defineProperty(jsValueAny(object), string_TextOf(name), jsValueAny(out));
      }
    }
    row = object;
  } else {
    row = jsValueCreateArrayFromIter(cells, it => valueOf(it));
  }
  const row2 = row;
  if (jsValueIsArray(array)) {
    callCheckSlow<JSValue>(() => jsValueOf(callInternal("JSC__JSValue__push", [jsValueAny(array), jsValueAny(row2)])));
    return array;
  }
  return jsValueCreateArrayFromSlice([row2]);
}
