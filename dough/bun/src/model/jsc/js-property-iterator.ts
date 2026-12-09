"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { callInternal, property, stringified } from "../../../rust/script.ts";
import { jsValueGetIndex, jsValueGetLength } from "../../ahead.ts";
import type { CoreString } from "../../bun-core/string/index.ts";
import { JSPropertyIteratorOptions, type PropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import { ofText } from "../core/string.ts";
import { JSVALUE_ZERO, type JSValue, jsValueAny, jsValueOf } from "./js-value.ts";
import { callCheckSlow } from "./top-exception-scope.ts";
import { boolGiven, jsObjectGiven } from "../outside.ts";

export class JSPropertyIterator implements Value {
  constructor(
    public len: usize,
    public i: u32,
    readonly keys: JSValue,
    readonly object: JSObject,
    readonly options: JSPropertyIteratorOptions,
  ) {}

  static init(object: JSObject, options: JSPropertyIteratorOptions): JSPropertyIterator {
    const how = jsObjectGiven(object);
    const how2 = boolGiven(options.ownPropertiesOnly);
    const how3 = boolGiven(options.onlyNonIndexProperties);
    const keys = callCheckSlow<JSValue>(() => jsValueOf(callInternal("keysToIterate", [how, how2, how3])));
    return new JSPropertyIterator(usizeOf(jsValueGetLength(keys)), /* i */ 0, keys, object, options);
  }

  static initPropertyIteratorOptions(object: JSObject, options: PropertyIteratorOptions): JSPropertyIterator {
    const options2 = JSPropertyIteratorOptions.from(options);
    const how = jsObjectGiven(object);
    const how2 = boolGiven(options2.ownPropertiesOnly);
    const how3 = boolGiven(options2.onlyNonIndexProperties);
    const keys = callCheckSlow<JSValue>(() => jsValueOf(callInternal("keysToIterate", [how, how2, how3])));
    return new JSPropertyIterator(usizeOf(jsValueGetLength(keys)), /* i */ 0, keys, object, options2);
  }

  next(this: Pinned<JSPropertyIterator>): [CoreString, JSValue] | null {
    while (this.i < this.len) {
      const { keys: x, i: old } = this;
      this.i = (this.i + 1) >>> 0;
      const key = stringified(jsValueAny(jsValueGetIndex(x, old)));
      const name = ofText(key);
      const value = this.options.includeValue
        ? callCheckSlow<JSValue>(() => jsValueOf(property(jsObjectGiven(this.object), key)))
        : JSVALUE_ZERO;
      if (!(this.options.skipEmptyName && name.isEmpty())) return [name, value];
    }
    return null;
  }
}
