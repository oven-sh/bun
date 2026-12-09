"use dough";
// The numbers of `JSType`
import { DataViewObject } from "../../engine/builtins/data-view.ts";
import { DateObject } from "../../engine/builtins/date.ts";
import { Stack } from "../../engine/builtins/disposal.ts";
import { Wrapper } from "../../engine/builtins/iterator.ts";
import { ProxyObject } from "../../engine/builtins/proxy.ts";
import { ELEMENT_NAMES } from "../../engine/builtins/typed-array.ts";
import { JSWeakMap, JSWeakSet } from "../../engine/builtins/weak.ts";
import { dataOf, isClass, isNative, NAMED_CONSTRUCTORS, nameOf, ownFormat } from "../../engine/host/inspect-names.ts";
import { ParamsObject, UrlObject } from "../../engine/host/net/url.ts";
import { Printable, Thrown } from "../../engine/host/printable.ts";
import { ShadowRealm } from "../../engine/host/shadow-realm.ts";
import { Message } from "../../engine/host/types.ts";
import { EventObject, TargetObject } from "../../engine/host/web/events.ts";
import * as E from "../../engine/index.ts";
import { JSObject, realm } from "../../engine/index.ts";
import { DOMExceptionObject } from "../../engine/web/dom-exception.ts";
import { Mock } from "../test/mock.ts";

export function isPrintedByHost(o: JSObject): boolean {
  return (o instanceof Printable && dataOf(o, E.symToStringTag) !== "S3Client") || o instanceof Message;
}

/** By `E.Steps` */
const ITERATORS: u8[] = [80, 83, 84, 85, 87, 82];

function typeOfContainer(o: JSObject): u8 {
  if (o instanceof E.Collection) return o instanceof E.JSMap ? 90 : 91;
  if (o instanceof E.TypedArray) return 51 + o.kind;
  if (o instanceof E.BufferObject) return 50;
  if (o instanceof DataViewObject) return 63;
  if (o instanceof E.NativeIterator) return ITERATORS.at(o.steps) ?? 34;
  if (o instanceof Wrapper) return 86;
  if (o instanceof Stack) return 88;
  if (o instanceof ShadowRealm) return 73;
  return o instanceof JSWeakMap ? 92 : o instanceof JSWeakSet ? 93 : 34;
}

function isOfWeb(o: JSObject): boolean {
  return o instanceof Printable || o instanceof UrlObject || o instanceof TargetObject || ownFormat(o) !== undefined;
}

export function typeOfObject(o: JSObject): u8 {
  if (E.isOrdinary(o)) return o.shape.proto !== realm.objectProto && ownFormat(o) !== undefined ? 241 : 35;
  if (o instanceof E.JSFunction) return (o instanceof E.Builtin || isNative(o)) && isClass(o) ? 39 : 37;
  if (o instanceof E.JSArray) return 48;
  if (o instanceof E.JSPromise) return 89;
  if (o instanceof E.ErrorObject) return o instanceof DOMExceptionObject ? 238 : 43;
  if (o instanceof ProxyObject) return 76;
  if (o instanceof Thrown) return 0;
  if (o instanceof E.RegExpObject) return 74;
  if (o instanceof DateObject) return 75;
  if (o instanceof E.StringObject) return 100;
  if (o instanceof E.PrimitiveObject) return typeof o.value === "number" ? 42 : typeof o.value === "boolean" ? 41 : 34;
  if (o instanceof E.Namespace) return 72;
  if (o instanceof E.RealmGlobal) return 64;
  if (o instanceof E.OtherGlobal) return 44;
  if (o instanceof E.ArgumentsObject) return 47;
  if (o instanceof E.GeneratorObject) return 77;
  if (o instanceof E.AsyncGenerator) return 79;
  if (o instanceof EventObject) return 239;
  if (o instanceof ParamsObject) return 241;
  return isOfWeb(o) ? 238 : typeOfContainer(o);
}

/** `ClassInfo::className` */
export function nativeClassOf(o: JSObject): string {
  if (o instanceof Mock) return "Mock";
  if (o instanceof ProxyObject) return "ProxyObject";
  if (o instanceof E.TypedArray) return ELEMENT_NAMES[o.kind] + "Array";
  if (o instanceof E.JSFunction) return isNative(o) && NAMED_CONSTRUCTORS.has(nameOf(o)) ? nameOf(o) : "Function";
  const tag = E.isOrdinary(o) || o.className() !== "Object" ? undefined : dataOf(o, E.symToStringTag);
  return typeof tag === "string" ? tag : o.className();
}
