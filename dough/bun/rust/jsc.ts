// What the Rust of Bun knows of JavaScript values.
import { EMPTY } from "dough";
import { isoText } from "../../engine/builtins/date.ts";
import { DateObject } from "../../engine/builtins/date.ts";
import { hasLiteral, kindOfTemporal, literalOf } from "../../engine/builtins/temporal/literal.ts";
import { TemporalObject } from "../../engine/builtins/temporal/objects.ts";
import { newError } from "../../engine/host/system.ts";
import * as E from "../../engine/index.ts";
import { JSObject } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { bytesOf } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";

export const isObject = (v: JS): boolean => v instanceof JSObject && !(v instanceof E.JSBigInt);
export const isArray = (v: JS): boolean => v instanceof E.JSArray;
export const isDate = (v: JS): boolean => v instanceof DateObject;
export const isDateOrTemporal = (v: JS): boolean => v instanceof DateObject || v instanceof TemporalObject;
export const isFunction = (v: JS): boolean => v instanceof E.JSFunction;
export const isSymbol = (v: JS): boolean => v instanceof E.JSSymbol;
export const isBigInt = (v: JS): boolean => v instanceof E.JSBigInt;
export const isString = (v: JS): boolean => typeof v === "string" || v instanceof E.StringObject;
export const isNegative = (x: number): boolean => x < 0 || 1 / x < 0;

export function unboxed(v: JS): JS {
  if (v instanceof E.StringObject) return E.toStr(v);
  if (!(v instanceof E.PrimitiveObject) || v.value instanceof E.JSSymbol) return v;
  return typeof v.value === "number" ? E.toNumber(v) : v.value;
}

export function isoStringOf(date: JS): Bytes | null {
  const time = (date as DateObject).time;
  return time === time ? bytesOf(isoText(time as int)) : null;
}

/** The enumerable own properties, but for symbols and what is gone by the time it is read. */
export class PropertyIterator implements Value {
  private readonly object: JSObject;
  private readonly keys: Key[];
  private at: usize = 0;

  constructor(v: JS) {
    this.object = E.toObject(v);
    this.keys = E.enumerableKeys(this.object);
  }

  get len(): usize {
    return this.keys.length;
  }

  next(): [string, JS] | null {
    while (this.at < this.keys.length) {
      const key = this.keys[this.at++];
      const value = this.object.getProp(key);
      if (value !== undefined || this.object.has(key)) return [E.keyToValue(key) as string, value];
    }
    return null;
  }
}

export class ArrayIterator implements Value {
  private readonly array: JSObject;
  readonly len: u32;
  private at: u32 = 0;

  constructor(v: JS) {
    this.array = E.toObject(v);
    this.len = E.lengthOf(this.array) >>> 0;
  }

  next(): JS | Empty {
    return this.at < this.len ? E.getIndex(this.array, this.at++) : EMPTY;
  }
}

/** Says whether it has been there. */
export function enter(visiting: Set<JS>, v: JS): boolean {
  const before = visiting.size;
  return visiting.add(v).size === before;
}

export function tomlOfTemporal(v: JS): string {
  if (!(v instanceof TemporalObject)) return "";
  const name = "Temporal." + kindOfTemporal(v);
  if (!hasLiteral(v)) throw newError(`TOML.stringify cannot serialize ${name} (it has no TOML representation)`);
  const literal = literalOf(v);
  if (literal === null) throw newError(`TOML.stringify cannot serialize a ${name} outside years 0000-9999`);
  return literal;
}
