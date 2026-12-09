"use dough";
// The checks of arguments that native code has in common
import * as E from "../index.ts";
import { JSObject, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { builtin } from "./builtins.ts";
import { option } from "./net/shared.ts";
import { errorWithCode, invalidArgument, typeError } from "./system.ts";

export function refuseValue(message: string): never {
  throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_ARG_VALUE", message);
}

export function refuseRange(message: string): never {
  throw errorWithCode(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", message);
}

export function outOfRange(name: string, must: string, received: string): never {
  refuseRange('The value of "' + name + '" is out of range. It must be ' + must + ". Received " + received);
}

export function wrongProperty(name: string, type: string, v: JS): never {
  throw typeError('The "' + name + '" property must be of type ' + type + ", got " + (v instanceof E.JSArray ? "array" : E.typeOf(v)));
}

function fromErrors(name: Atom, a: JS, b: JS): JS {
  return E.call2(E.getV(builtin("internal/errors"), name), undefined, a, b);
}

export function inspectedForMessage(v: JS, quotes: boolean = true): string {
  return E.toStr(fromErrors("shown", v, quotes));
}

export function nodeAbortError(reason: JS): JS {
  const options = E.newObject();
  options.append("cause", reason, E.P.All);
  return fromErrors("abortError", undefined, options);
}

function signed(n: number): string {
  return n === 0 && 1 / n < 0 ? "-0" : E.toStr(n);
}

export function grouped(n: number): string {
  const digits = signed(n);
  if (!Number.isInteger(n) || Math.abs(n) <= 4294967296) return digits;
  const sign = n < 0 ? 1 : 0;
  let at = sign + ((digits.length - sign - 1) % 3) + 1;
  let all = digits.slice(0, at);
  for (; at < digits.length; at += 3) all += "_" + digits.slice(at, at + 3);
  return all;
}

export function validateInteger(v: JS, name: string, least: int = Number.MIN_SAFE_INTEGER, most: int = Number.MAX_SAFE_INTEGER): int {
  if (typeof v !== "number") invalidArgument(name, "of type number", v);
  if (!Number.isInteger(v)) outOfRange(name, "an integer", grouped(v));
  return v >= least && v <= most ? ((v + 0) as int) : outOfRange(name, ">= " + least + " && <= " + most, grouped(v));
}

function validateWithin(v: JS, name: string, least: int, most: int): int {
  if (typeof v !== "number") wrongProperty(name, "number", v);
  if (!Number.isInteger(v)) outOfRange(name, "an integer", signed(v));
  return v >= least && v <= most ? ((v + 0) as int) : outOfRange(name, ">= " + least + " && <= " + most, signed(v));
}

export function validateInt32(v: JS, name: string, least: i32 = -2147483648, most: i32 = 2147483647): i32 {
  return validateWithin(v, name, least, most) | 0;
}

export function validateUint32(v: JS, name: string, isPositive: boolean = false): u32 {
  return validateWithin(v, name, isPositive ? 1 : 0, 4294967295) >>> 0;
}

export function booleanOption(o: JSObject, name: Atom, otherwise: boolean): boolean {
  const v = option(o, name);
  return v === undefined ? otherwise : typeof v === "boolean" ? v : wrongProperty(name, "boolean", v);
}

/** Undefined for null and the empty string too */
export function truthyOption(o: JSObject, name: Atom): JS {
  const v = option(o, name);
  return v === null || v === "" ? undefined : v;
}
