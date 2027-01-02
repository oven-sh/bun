// What is known about the key of a computed property access.

import { isHidden, type Key } from "./snapshot";
import * as T from "./types";

export interface Keys {
  names: Key[];
  numbers?: boolean;
  strings?: boolean;
  symbols?: boolean;
  /** Keys that the object has a field for are accounted for elsewhere. */
  unnamed?: boolean;
}

export const ANY_KEY: Keys = { names: [], numbers: true, strings: true, symbols: true };
/** No number is spelled with a first letter behind that of NaN. */
export const isNumeric = (key: Key) => typeof key === "string" && key.charCodeAt(0) <= 0x4e && String(+key) === key;
export const isFinite = (keys: Keys) => !keys.numbers && !keys.strings && !keys.symbols;

export function keysOf(t: T.Type): Keys {
  const specials = ["undefined", "null", "false", "true"].filter((_, n) => t.bits & (1 << n));
  const symbol = typeof t.only === "symbol" ? [t.only] : [];
  return {
    names: [...(t.atoms ?? []), ...specials, ...symbol],
    numbers: !!(t.bits & T.NUMBER),
    strings: !!(t.bits & T.STRING) && !t.atoms,
    symbols: t.cls.length > symbol.length,
  };
}

export function admits(keys: Keys, key: Key) {
  if (isHidden(key) || keys.unnamed) return false;
  if (typeof key === "symbol" ? keys.symbols : keys.strings || (keys.numbers && isNumeric(key))) return true;
  return keys.names.includes(key);
}
