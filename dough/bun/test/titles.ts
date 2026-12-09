"use dough";
// What `each` makes of `%s` and `$name`.
import { EMPTY } from "dough";
import { isIdContinue, isIdStart } from "../../compiler/unicode.ts";
import { stringify } from "../../engine/builtins/json.ts";
import * as E from "../../engine/index.ts";
import { JSBigInt, JSObject } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { Printer } from "../../engine/host/inspect.ts";
import { isString } from "./asymmetric.ts";
import { nameOfFunction } from "./format.ts";
import { atPath } from "./matchers-values.ts";

function inspected(v: JS): string {
  if (v instanceof E.ErrorObject) return "[" + E.toStr(v) + "]";
  const p = new Printer(0, 8, true);
  p.callsGetters = true;
  p.value(v);
  return p.out.finish();
}

const BUILT_IN = ["Object", "Array", "Date", "RegExp", "Boolean", "Number", "String", "Symbol", "BigInt"];

function hasOwnWayToPrint(o: JSObject): boolean {
  let owner: JSObject | null = o;
  for (let i = 0; owner !== null && !owner.hasOwn("toString"); i++) owner = i < 1000 ? owner.getProto() : null;
  if (owner === null || !E.isCallable(owner.getProp("toString"))) return false;
  return owner === o || !owner.hasOwn("constructor") || !BUILT_IN.includes(nameOfFunction(owner.getProp("constructor")));
}

function asJSON(v: JS): string {
  return E.attempt(
    () => E.toStr(stringify(v, undefined, undefined)),
    thrown => {
      const message = thrown instanceof E.ErrorObject ? thrown.getProp("message") : undefined;
      if (message === "JSON.stringify cannot serialize cyclic structures.") return "[Circular]";
      if (message === "JSON.stringify cannot serialize BigInt.") return inspected(v);
      throw thrown;
    },
  );
}

function placeholder(c: string, v: JS): string {
  if (c === "s" && (isString(v) || E.isCallable(v) || v instanceof E.ErrorObject || (v instanceof JSObject && hasOwnWayToPrint(v)))) return E.toStr(v);
  if (c === "j" || c === "c") return c === "j" ? asJSON(v) : "";
  if (!"dif".includes(c) || (v instanceof JSBigInt && c !== "f")) return inspected(v);
  if (v instanceof E.JSSymbol) return "NaN";
  return inspected(c === "d" ? E.toNumber(v) : c === "i" ? parseInt(E.toStr(v)) : parseFloat(E.toStr(v)));
}

function endOfName(s: string, from: int): int {
  let i = from;
  while (i < s.length && isIdContinue(s.codePointAt(i)!)) i += s.codePointAt(i)! > 0xffff ? 2 : 1;
  return i;
}

function endOfPath(s: string, from: int): int {
  let end = from;
  if (!isIdStart(s.codePointAt(from)!)) {
    while (end < s.length && s[end] >= "0" && s[end] <= "9") end++;
    return endOfName(s, end) === end ? end : from;
  }
  end = endOfName(s, from);
  while (s.startsWith(".", end) && endOfName(s, end + 1) > end + 1) end = endOfName(s, end + 1);
  return end;
}

export function titleFor(template: string, values: JS[], index: int): string {
  const row = values.at(0);
  let title = "";
  let used = 0;
  for (let i = 0; i < template.length; i++) {
    const c = template[i];
    const next = template.slice(i + 1, i + 2);
    if (c === "$" && next !== "" && next !== "#" && row instanceof JSObject) {
      const end = endOfPath(template, i + 1);
      const value = end === i + 1 ? EMPTY : atPath(row, template.slice(i + 1, end));
      title += value === EMPTY ? template.slice(i, end) : isString(value) ? E.toStr(value) : inspected(value);
      i = end - 1;
      continue;
    }
    if (next === "#" && (c === "%" || (c === "$" && row instanceof JSObject))) title += index;
    else if (c === "%" && (next === "%" || next === "$")) title += next === "%" ? "%" : String(index + 1);
    else if (c === "%" && next !== "" && "sdifjoOpc".includes(next) && used < values.length) title += placeholder(next, values[used++]);
    else title += template[i--];
    i++;
  }
  return title;
}
