"use dough";
import * as E from "../index.ts";
import type { JS } from "../index.ts";
import { DataViewObject } from "./data-view.ts";
import { DateObject } from "./date.ts";
import { JSWeakMap, JSWeakSet } from "./weak.ts";

/** What an object is, which never changes */
export const enum Sort {
  Date,
  Arguments,
  BigIntObject,
  BooleanObject,
  NumberObject,
  StringObject,
  SymbolObject,
  RegExp,
  AsyncFunction,
  GeneratorFunction,
  Generator,
  Promise,
  Map,
  Set,
  MapIterator,
  SetIterator,
  WeakMap,
  WeakSet,
  ArrayBuffer,
  DataView,
  SharedArrayBuffer,
  Proxy,
  Namespace,
  AnyArrayBuffer,
  Boxed,
  View,
  TypedArray,
  /** And the kind of its elements */
  ArrayOf,
}

function isFunctionOf(v: JS, kind: E.Kind): boolean {
  if (v instanceof E.NativeFunction && v.serial >= E.OF_GUEST) return [kind === E.Kind.Async ? "Async" : "Generator", "AsyncGenerator"].some(name => v.getProto() === E.realm.intrinsic(name + "Function.prototype"));
  return v instanceof E.Closure && (v.code.kind === kind || v.code.kind === E.Kind.AsyncGenerator);
}

export function isOfSort(v: JS, sort: u16): boolean {
  switch (sort) {
    case Sort.Date: return v instanceof DateObject;
    case Sort.Arguments: return v instanceof E.ArgumentsObject;
    case Sort.BigIntObject: return v instanceof E.PrimitiveObject && v.value instanceof E.JSBigInt;
    case Sort.BooleanObject: return v instanceof E.PrimitiveObject && typeof v.value === "boolean";
    case Sort.NumberObject: return v instanceof E.PrimitiveObject && typeof v.value === "number";
    case Sort.StringObject: return v instanceof E.StringObject;
    case Sort.SymbolObject: return v instanceof E.PrimitiveObject && v.value instanceof E.JSSymbol;
    case Sort.RegExp: return v instanceof E.RegExpObject;
    case Sort.AsyncFunction: return isFunctionOf(v, E.Kind.Async);
    case Sort.GeneratorFunction: return isFunctionOf(v, E.Kind.Generator);
    case Sort.Generator: return v instanceof E.GeneratorObject || v instanceof E.AsyncGenerator || v instanceof E.GeneratorOfGuest;
    case Sort.Promise: return v instanceof E.JSPromise;
    case Sort.Map: return v instanceof E.JSMap;
    case Sort.Set: return v instanceof E.JSSet;
    case Sort.MapIterator: return v instanceof E.CollectionIterator && v.steps === E.Steps.Map;
    case Sort.SetIterator: return v instanceof E.CollectionIterator && v.steps !== E.Steps.Map;
    case Sort.WeakMap: return v instanceof JSWeakMap;
    case Sort.WeakSet: return v instanceof JSWeakSet;
    case Sort.ArrayBuffer: return v instanceof E.BufferObject && !v.block.isShared;
    case Sort.DataView: return v instanceof DataViewObject;
    case Sort.SharedArrayBuffer: return v instanceof E.BufferObject && v.block.isShared;
    case Sort.Proxy: return v instanceof E.ProxyObject;
    case Sort.Namespace: return v instanceof E.Namespace;
    case Sort.AnyArrayBuffer: return v instanceof E.BufferObject;
    case Sort.Boxed: return v instanceof E.PrimitiveObject || v instanceof E.StringObject;
    case Sort.View: return v instanceof E.BufferView;
    case Sort.TypedArray: return v instanceof E.TypedArray;
    default: return v instanceof E.TypedArray && v.kind === sort - Sort.ArrayOf;
  }
}
