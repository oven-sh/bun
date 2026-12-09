"use on demand";
import { EMPTY, TextBuilder, ch, isInt32, stackGuard } from "dough";
import { saturatedU32 } from "../rust/numbers.ts";
import { isIdContinue, isIdStart } from "../../compiler/unicode.ts";
import { toStr } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { newError } from "../../engine/host/system.ts";
import {
  ArrayIterator,
  PropertyIterator,
  enter,
  isArray,
  isBigInt,
  isFunction,
  isNegative,
  isString,
  isSymbol,
  unboxed,
} from "../rust/jsc.ts";

export class Stringifier implements Value {
  constructor(
    readonly builder: TextBuilder,
    public indent: usize,
    readonly space: Space,
    readonly visiting: Set<JS>,
  ) {}

  static init(spaceValue: JS): Stringifier {
    return new Stringifier(new TextBuilder(), 0, spaceInit(spaceValue), new Set<JS>());
  }

  stringifyValue(value: JS): void {
    stackGuard();
    const unwrapped = unboxed(value);
    if (unwrapped === null) {
      this.builder.add("null");
      return;
    }
    if (typeof unwrapped === "number") {
      if (isInt32(unwrapped)) {
        this.builder.addInt((unwrapped as number) | 0);
        return;
      }
      const num = unwrapped as number;
      if (Math.abs(num) === Infinity && isNegative(num)) {
        this.builder.add("-Infinity");
      } else if (Math.abs(num) === Infinity) {
        this.builder.add("Infinity");
      } else if (Number.isNaN(num)) {
        this.builder.add("NaN");
      } else {
        this.builder.addNumber(num);
      }
      return;
    }
    if (isBigInt(unwrapped)) throw newError("JSON5.stringify cannot serialize BigInt");
    if (typeof unwrapped === "boolean") {
      this.builder.add(unwrapped === true ? "true" : "false");
      return;
    }
    if (isString(unwrapped)) {
      const str = toStr(unwrapped);
      this.appendQuotedString(str);
      return;
    }
    // Object or array — check for circular references.
    // The call site is wired for fallible
    // allocation (Err → OutOfMemory), but `zig_hash_map`'s grow path currently
    // allocates infallibly and aborts on OOM, so the Err arm only becomes live
    // once the collections-side grow is made fallible.
    const wasPresent = enter(this.visiting, unwrapped);
    if (wasPresent) throw newError("Converting circular structure to JSON5");
    // NOTE: a scopeguard here would hold `&mut self.visiting` across the recursive
    // `&mut self` calls below, so remove manually after the call instead.
    const result = isArray(unwrapped) ? this.stringifyArray(unwrapped) : this.stringifyObject(unwrapped);
    this.visiting.delete(unwrapped);
  }

  stringifyArray(value: JS): void {
    const iter = new ArrayIterator(value);
    if (iter.len === 0) {
      this.builder.add("[]");
      return;
    }
    this.builder.addCode(ch("["));
    const space = this.space;
    if (space.kind === SpaceKind.Minified) {
      let first: boolean = true;
      for (;;) {
        const item = iter.next();
        if (item === EMPTY) break;
        if (!first) this.builder.addCode(ch(","));
        first = false;
        if (item === undefined || isSymbol(item) || isFunction(item)) {
          this.builder.add("null");
        } else {
          this.stringifyValue(item);
        }
      }
    } else {
      this.indent++;
      let first: boolean = true;
      for (;;) {
        const item = iter.next();
        if (item === EMPTY) break;
        if (!first) this.builder.addCode(ch(","));
        first = false;
        this.newline();
        if (item === undefined || isSymbol(item) || isFunction(item)) {
          this.builder.add("null");
        } else {
          this.stringifyValue(item);
        }
      }
      // Trailing comma
      this.builder.addCode(ch(","));
      this.indent--;
      this.newline();
    }
    this.builder.addCode(ch("]"));
  }

  stringifyObject(value: JS): void {
    const iter = new PropertyIterator(value);
    if (iter.len === 0) {
      this.builder.add("{}");
      return;
    }
    this.builder.addCode(ch("{"));
    const space = this.space;
    if (space.kind === SpaceKind.Minified) {
      let first: boolean = true;
      for (;;) {
        const next = iter.next();
        if (next === null) break;
        const [propName, value2] = next;
        if (value2 === undefined || isSymbol(value2) || isFunction(value2)) continue;
        if (!first) this.builder.addCode(ch(","));
        first = false;
        this.appendKey(propName);
        this.builder.addCode(ch(":"));
        this.stringifyValue(value2);
      }
    } else {
      this.indent++;
      let first: boolean = true;
      for (;;) {
        const next = iter.next();
        if (next === null) break;
        const [propName, value2] = next;
        if (value2 === undefined || isSymbol(value2) || isFunction(value2)) continue;
        if (!first) this.builder.addCode(ch(","));
        first = false;
        this.newline();
        this.appendKey(propName);
        this.builder.add(": ");
        this.stringifyValue(value2);
      }
      this.indent--;
      if (!first) {
        // Trailing comma
        this.builder.addCode(ch(","));
        this.newline();
      }
    }
    this.builder.addCode(ch("}"));
  }

  appendKey(name: string): void {
    let isIdentifier: boolean;
    isIdentifier2: {
      if (name.length === 0) {
        isIdentifier = false;
        break isIdentifier2;
      }
      if (!isIdStart(name.charCodeAt(0))) {
        isIdentifier = false;
        break isIdentifier2;
      }
      for (let i = 1; i < name.length; i++) {
        if (!isIdContinue(name.charCodeAt(i))) {
          isIdentifier = false;
          break isIdentifier2;
        }
      }
      isIdentifier = true;
    }
    if (isIdentifier) {
      this.builder.add(name);
      return;
    }
    this.appendQuotedString(name);
  }

  appendQuotedString(str: string): void {
    this.builder.addCode(ch("'"));
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      switch (c) {
        case 0:
          this.builder.add("\\0");
          break;
        case 8:
          this.builder.add("\\b");
          break;
        case 9:
          this.builder.add("\\t");
          break;
        case 10:
          this.builder.add("\\n");
          break;
        case 11:
          this.builder.add("\\v");
          break;
        case 12:
          this.builder.add("\\f");
          break;
        case 13:
          this.builder.add("\\r");
          break;
        case 39:
          this.builder.add("\\'");
          break;
        case 92:
          this.builder.add("\\\\");
          break;
        case 0x2028:
          this.builder.add("\\u2028");
          break;
        case 0x2029:
          this.builder.add("\\u2029");
          break;
        default:
          if ((c >= 1 && c <= 7) || (c >= 14 && c <= 31) || c === 0x7f) {
            // Other control chars → \xHH
            this.builder.add("\\x");
            this.builder.addCode("0123456789abcdef".charCodeAt((c >> 4) & 0xff & 15));
            this.builder.addCode("0123456789abcdef".charCodeAt(c & 0xff & 15));
          } else {
            this.builder.addCode(c);
          }
      }
    }
    this.builder.addCode(ch("'"));
  }

  newline(): void {
    const space = this.space;
    if (space.kind === SpaceKind.Minified) return;
    if (space.kind === SpaceKind.Number) {
      const spaceNum = space.value;
      this.builder.addCode(ch("\n"));
      const end = this.indent * spaceNum;
      for (let i = 0; i < end; i++) this.builder.addCode(ch(" "));
      return;
    }
    const spaceStr = space.value;
    this.builder.addCode(ch("\n"));
    const clamped = spaceStr.slice(0, 10);
    const end = this.indent;
    for (let i = 0; i < end; i++) this.builder.add(clamped);
  }
}

const enum SpaceKind {
  Minified,
  Number,
  /** +1 WTF ref owned for the lifetime of the `Stringifier`. */
  Str,
}
type Space =
  | { readonly kind: SpaceKind.Minified }
  | { readonly kind: SpaceKind.Number; readonly value: u32 }
  | { readonly kind: SpaceKind.Str; readonly value: string };

function spaceInit(spaceValue: JS): Space {
  const space = unboxed(spaceValue);
  if (typeof space === "number") {
    // Clamp on the float to match the spec's min(10, ToIntegerOrInfinity(space)).
    // toInt32() wraps large values and Infinity to 0, which is wrong.
    const numF = space as number;
    if (Number.isNaN(numF) || numF < 1) {
      // handles NaN, -Infinity, 0, negatives
      return { kind: SpaceKind.Minified };
    }
    return { kind: SpaceKind.Number, value: numF > 10 ? 10 : saturatedU32(numF) };
  }
  if (isString(space)) {
    const str = toStr(space);
    if (str.length === 0) return { kind: SpaceKind.Minified };
    return { kind: SpaceKind.Str, value: str };
  }
  return { kind: SpaceKind.Minified };
}

export function stringifyJson5(value: JS, space: JS): string {
  const stringifier = Stringifier.init(space);
  stringifier.stringifyValue(value);
  return stringifier.builder.finish();
}
