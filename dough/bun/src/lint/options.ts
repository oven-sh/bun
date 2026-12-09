"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { isText } from "../../rust/bytes.ts";
import { usizeOfFloat } from "../../rust/formatting.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { latin1 } from "dough";
import { Regex } from "./regex/index.ts";
import { ThrownValidatorSyntaxError } from "./regex/validator.ts";
import { type Json, JsonKind, jsonAsArray, jsonAsBool, jsonAsObject, jsonAsStr } from "../sema/json.ts";

export function newOptions(values: Lasting<Json[]>): Lasting<Json[]> {
  return values;
}

export function optionsIsEmpty(self: Lasting<Json[]>): boolean {
  return self.length === 0;
}

export function optionsGet(self: Lasting<Json[]>, i: usize): Json | null {
  return i < self.length ? self[i] : null;
}

/** The option at `i`, if it's a string. */
export function optionsStr(self: Lasting<Json[]>, i: usize): string | null {
  "use noinline";
  const json = optionsGet(self, i);
  if (json === null) return null;
  return asStr(json);
}

export function optionsBool(self: Lasting<Json[]>, i: usize): boolean | null {
  "use noinline";
  const json = optionsGet(self, i);
  if (json === null) return null;
  return jsonAsBool(json);
}

export function optionsNumber(self: Lasting<Json[]>, i: usize): number | null {
  "use noinline";
  const json = optionsGet(self, i);
  if (json === null) return null;
  return asNumber(json);
}

/**
 * The option at `i` as an object. Empty if it's missing or not an object, so that every lookup returns the
 * default.
 */
export function optionsObject(self: Lasting<Json[]>, i: usize): Lasting<[Pinned<Buf>, Json][]> {
  "use noinline";
  return objectOf(optionsGet(self, i));
}

/** The first option that's an object. */
export function optionsFirstObject(self: Lasting<Json[]>): Lasting<[Pinned<Buf>, Json][]> {
  "use noinline";
  return objectOf(self.find(item => jsonAsObject(item) !== null) ?? null);
}

function asStr(value: Json): string | null {
  "use inline";
  const str = jsonAsStr(value);
  if (str === null) return null;
  return isUtf8(str) ? latin1(str) : null;
}

function asNumber(value: Json): number | null {
  "use inline";
  if (value.kind === JsonKind.Number) return value.value;
  return null;
}

export function objectOf(value: Json | null): Lasting<[Pinned<Buf>, Json][]> {
  "use inline";
  const bufs = value !== null ? jsonAsObject(value) : null;
  return bufs !== null ? bufs : [];
}

export function objectGet(self: Lasting<[Pinned<Buf>, Json][]>, key: string): Json | null {
  "use noinline";
  const result = self.find(item => isText(item[0].bytes(), key)) ?? null;
  return result !== null ? result[1] : null;
}

export function objectHas(self: Lasting<[Pinned<Buf>, Json][]>, key: string): boolean {
  "use noinline";
  return objectGet(self, key) !== null;
}

export function objectBool(self: Lasting<[Pinned<Buf>, Json][]>, key: string): boolean | null {
  "use noinline";
  const json = objectGet(self, key);
  if (json === null) return null;
  return jsonAsBool(json);
}

/** Returns `default` if the key is missing. */
export function objectBoolOr(self: Lasting<[Pinned<Buf>, Json][]>, key: string, default_: boolean): boolean {
  "use noinline";
  return objectBool(self, key) ?? default_;
}

export function objectStr(self: Lasting<[Pinned<Buf>, Json][]>, key: string): string | null {
  "use noinline";
  const json = objectGet(self, key);
  if (json === null) return null;
  return asStr(json);
}

export function objectNumber(self: Lasting<[Pinned<Buf>, Json][]>, key: string): number | null {
  "use noinline";
  const json = objectGet(self, key);
  if (json === null) return null;
  return asNumber(json);
}

export function objectUsize(self: Lasting<[Pinned<Buf>, Json][]>, key: string): usize | null {
  "use noinline";
  const keyNumber = objectNumber(self, key);
  return keyNumber !== null && keyNumber >= 0 ? usizeOfFloat(keyNumber) : null;
}

export function objectArray(self: Lasting<[Pinned<Buf>, Json][]>, key: string): Lasting<Json[]> {
  "use noinline";
  const json = objectGet(self, key);
  const jsons = json !== null ? jsonAsArray(json) : null;
  return jsons !== null ? jsons : [];
}

/** The strings in the array at `key`. */
export function objectStrings(self: Lasting<[Pinned<Buf>, Json][]>, key: string): Vec<string> {
  "use noinline";
  const all = objectArray(self, key);
  const vec = pinned(new Vec<string>());
  for (const item of all) {
    const str = asStr(item);
    if (str === null) continue;
    vec.push(str);
  }
  return vec.moved();
}

/** Empty if the key is missing. */
export function objectObject(self: Lasting<[Pinned<Buf>, Json][]>, key: string): Lasting<[Pinned<Buf>, Json][]> {
  "use noinline";
  return objectOf(objectGet(self, key));
}

/** `new RegExp(value, flags)` for the string at `key`. `null` if it's missing or invalid. */
export function objectRegex(self: Lasting<[Pinned<Buf>, Json][]>, key: string, flags: string): Pinned<Regex> | null {
  try {
    const keyStr = objectStr(self, key);
    if (keyStr === null) return null;
    return Regex.new(keyStr, flags);
  } catch (e) {
    if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
    return null;
  }
}
