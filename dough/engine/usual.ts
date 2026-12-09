"use dough";
import { fixed } from "dough";
import { firstRealm, JSObject, keyOfString, NativeFunction, NO_SHAPE, Realm } from "./index.ts";
import type { JS } from "./index.ts";

/** What a general copy expects of a method by its name. The likelier come first. */
const USUAL = [
  "Function.prototype call",
  "Object.prototype hasOwnProperty",
  "String.prototype charCodeAt charAt codePointAt indexOf includes slice substring substr startsWith endsWith trim toLowerCase toUpperCase",
  "Array.prototype push pop shift unshift indexOf includes slice concat",
  "Map.prototype get set has delete",
  "Set.prototype has add delete",
  "WeakMap.prototype get set",
  "RegExp.prototype test exec",
  "Math abs ceil floor round trunc sqrt imul max min sin cos pow clz32",
  "Object keys create hasOwn is getPrototypeOf",
  "Array isArray",
  "String fromCharCode",
  "Number isInteger isNaN isFinite",
];

export const HAS_OWN_PROPERTY = 2;
const NONE = new NativeFunction(NO_SHAPE, "", 0, () => undefined);
/** While there is just one realm. */
export const usual = fixed<NativeFunction>(64, NONE);

export function noteUsual(r: Realm): void {
  usual.fill(NONE);
  if (r !== firstRealm) return;
  let place = 1;
  for (const line of USUAL) {
    const [holder, ...names] = line.split(" ");
    let object: JSObject = r.global;
    for (const step of holder.split(".")) object = object.getProp(keyOfString(step)) as JSObject;
    for (const name of names) usual[place++] = object.getProp(keyOfString(name)) as NativeFunction;
  }
}

/** A specializer runs it in place as far as that goes, and takes the other way if it does not go far. */
export function isWorthATry(f: JS, native: NativeFunction): boolean {
  "use noinline";
  return f === native;
}
