"use dough";
import * as E from "../index.ts";
import type { JS } from "../index.ts";
import { BUILTINS, Does, extended, Func, H, Invalid, isRef, isSubtype, JS_STRING, Kind, low, machine, Module, NumberArray } from "./index.ts";
import { ref, signatureOfBuiltin, trap } from "./index.ts";

export function textIn(v: JS): string {
  "use inline";
  return typeof v === "string" ? v : illegal();
}

function unitsIn(v: JS): NumberArray {
  return v instanceof NumberArray ? v : illegal();
}

export function illegal(): never {
  "use cold";
  trap("Illegal argument");
}

function fromArray(a: NumberArray, start: u32, end: u32): string {
  if (start > end || end > a.n0) illegal();
  const parts: string[] = [];
  for (let i = start; i < end; i++) parts.push(String.fromCharCode(a.bytes[i * 2] | (a.bytes[i * 2 + 1] << 8)));
  return parts.join("");
}

function intoArray(s: string, a: NumberArray, start: u32): u32 {
  if (start + s.length > a.n0) illegal();
  for (let i = 0; i < s.length; i++) {
    a.bytes[(start + i) * 2] = s.charCodeAt(i);
    a.bytes[(start + i) * 2 + 1] = s.charCodeAt(i) >> 8;
  }
  return s.length;
}

/** Those that give a number. They take what their signatures say. */
export function numberOfText(which: int, a: JS, b: JS, i: u32): i32 {
  "use noinline";
  if (which === Does.Test) return typeof a === "string" ? 1 : 0;
  if (which === Does.Equals) return (a === null ? null : textIn(a)) === (b === null ? null : textIn(b)) ? 1 : 0;
  const s = textIn(a);
  if (which === Does.Length) return s.length | 0;
  if (which === Does.IntoArray) return intoArray(s, unitsIn(b), i) | 0;
  if (which === Does.Compare) return s < textIn(b) ? -1 : s === textIn(b) ? 0 : 1;
  return i >= s.length ? illegal() : which === Does.CharCodeAt ? s.charCodeAt(i) : s.codePointAt(i)! | 0;
}

/** The others */
export function madeText(which: int, a: JS, b: JS, i: u32, k: u32): JS {
  "use noinline";
  if (which === Does.Cast) return textIn(a);
  if (which === Does.Concat) return E.concat(textIn(a), textIn(b));
  if (which === Does.Substring) return textIn(a).slice(Math.max(i | 0, 0), Math.max(k | 0, 0));
  if (which === Does.FromArray) return fromArray(unitsIn(a), i, k);
  return which === Does.FromCharCode ? String.fromCharCode(i & 0xffff) : i > 0x10ffff ? illegal() : String.fromCodePoint(i);
}

export class StringFunc extends Func {
  constructor(
    readonly which: int,
    index: u32,
  ) {
    super(signatureOfBuiltin(which), null, index);
  }

  /** The references come first. */
  invoke(at: u32): void {
    const { refs, words } = machine(), count = this.type.params.filter(isRef).length;
    const a = count > 0 ? refs[at] : null, b = count > 1 ? refs[at + 1] : null, i = low(words[at + count]), k = low(words[at + count + 1]);
    if (isRef(this.type.results[0])) refs[at] = madeText(this.which, a, b, i, k);
    else words[at] = extended(numberOfText(this.which, a, b, i));
  }
}

export function isBuiltin(m: Module, module: string, name: string): boolean {
  return module === m.constantsFrom || (m.hasStringBuiltins && module === JS_STRING && BUILTINS.includes(name));
}

export function builtinNamed(name: string, index: u32): Func {
  return new StringFunc(BUILTINS.indexOf(name), index);
}

export function checkBuiltins(m: Module): void {
  for (const i of m.imports) {
    if (!isBuiltin(m, i.module, i.name)) continue;
    if (i.module !== m.constantsFrom) {
      const fits = i.kind === Kind.Func && m.funcs[i.index] === signatureOfBuiltin(BUILTINS.indexOf(i.name));
      if (!fits) throw new Invalid("builtin import " + i.module + ":" + i.name + " has an unexpected signature");
    } else if (i.kind !== Kind.Global || m.globals[i.index].isMutable || !isSubtype(ref(H.Extern, false), m.globals[i.index].type)) {
      throw new Invalid("string constant import " + i.name + " must be an immutable global of an external reference");
    }
  }
}
