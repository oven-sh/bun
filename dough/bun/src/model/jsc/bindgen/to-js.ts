"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { callInternal, defineProperty, fillWhole, isEmpty, nameOf, newObject, newWhole } from "../../../../rust/script.ts";
import { textOfUtf8 } from "../../../../rust/texts.ts";
import { EMPTY } from "dough";
import { bindgenListed, unlessThrown } from "../bindgen.ts";
import { type JSValue, jsValueAny, jsValueOf } from "../js-value.ts";

export function toJsObject(first: u32, given: u32, given2: boolean, values: Lasting<JSValue[]>): JSValue {
  const whole = values.some(x => x.isEmpty()) ? EMPTY : newWhole(first, values.length);
  if (isEmpty(whole)) return unlessThrown(callInternal("objectOf", [first, bindgenListed(values), false]));
  for (let at = 0; at < values.length; at++) {
    const it = values[at];
    fillWhole(whole, at, jsValueAny(it));
  }
  return jsValueOf(whole);
}

export function toJsRecord<V, U extends Lasting<[Bytes, V][]>>(entries: U, convert: (a: V) => JSValue): JSValue {
  const record = newObject();
  for (const [key, value] of entries) {
    const name = isAscii(key) ? nameOf(key) : textOfUtf8(key);
    defineProperty(record, name, jsValueAny(convert(value)));
  }
  return jsValueOf(record);
}
