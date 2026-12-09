"use dough";
import { decimalAt, decimalOf, findStop, fixed, identityHash, int, Narrow, offsetOf, stackGuard, TextBuilder } from "dough";
import { asWide, hasLatin1, latin1, u64, unitsOf, Wide, wrapU64 } from "dough";
import * as E from "../index.ts";
import { JSArray, JSObject, NO_SHAPE, P, PlainObject, realm, Shape } from "../index.ts";
import type { JS, Key } from "../index.ts";

/** Where a value came from. */
class Origin {
  key: Key = 0;
  constructor(
    readonly value: JS,
    readonly from: int,
    readonly to: int,
    readonly parts: Origin[],
  ) {}
}

/** By the key that an object is found under: the shape of the last one. All its keys can be written without escapes. */
const shapes = fixed<Shape>(256, NO_SHAPE);
E.asCache(() => void shapes.fill(NO_SHAPE));
const recentKeys = fixed<Key>(512, "");
/** What a backslash and a letter stand for, or 0. */
const unescaped = new Uint8Array(128);
for (let i = 0; i < 8; i++) unescaped['"\\/bfnrt'.charCodeAt(i)] = '"\\/\b\f\n\r\t'.charCodeAt(i);

/** For who takes a text in pieces. While it is on, a failure throws this, which says whether more text may help. */
export class Quiet {
  isOn = false;
  isCutShort = false;
}
export const quiet = new Quiet();
/** What is deeper is parsed without recursion. */
const DEEP = 256;

function isWordUnit(c: u16): boolean {
  return ((c | 32) >= 97 && (c | 32) <= 122) || (c ^ 48) < 10 || c === 95 || c === 36;
}

function placeOfKey(first: u16, middle: u16, last: u16, length: int): Int<0, 511> {
  "use inline";
  return (first * 37 + last * 11 + middle * 5 + length) & 511;
}

export function keyFor(bytes: Uint8Array, from: int, to: int): Key {
  const place = placeOfKey(bytes[from], bytes[(from + to) >> 1], bytes[to - 1], to - from);
  const recent = recentKeys[place];
  if (typeof recent === "string" && recent.length === to - from && hasLatin1(bytes, from, recent)) return recent;
  return (recentKeys[place] = E.keyOfString(latin1(bytes.subarray(from, to))));
}

export class Parser<S extends Narrow | Wide> implements Value {
  private at: int;
  private readonly start: int;
  private readonly end: int;
  /** The elements and the values of the properties of what is not complete yet. */
  private readonly values: (JS | Empty)[] = [];
  readonly origins: Origin[] = [];
  private sawEscape = false;
  private depth = 0;

  constructor(
    private readonly text: string,
    private readonly units: S,
    private readonly keepsOrigins: boolean,
  ) {
    this.start = this.at = offsetOf(text);
    this.end = Math.min(this.start + text.length, units.length);
  }

  moveTo(position: int): void {
    this.at = this.start + position;
  }

  position(): int {
    return this.at - this.start;
  }

  /** Within a token, or after it. */
  private fail(message: string, isFinal = false): never {
    "use cold";
    if (!quiet.isOn) E.throwSyntax("JSON Parse error: " + message);
    quiet.isCutShort = !isFinal && this.at >= this.end;
    throw quiet;
  }

  /** At a token that does not belong here. What is wrong with the token itself comes first. */
  private unexpected(message: string): never {
    "use cold";
    const c = this.unit(this.at);
    const word = c === 116 ? "true" : c === 102 ? "false" : "null";
    if (this.at >= this.end) this.fail(message);
    if (c === 39) this.fail("Single quotes (') are not allowed in JSON");
    if (c === 34) this.string();
    else if (c === 45 || (c ^ 48) < 10) this.bare(0);
    else if (this.spells(this.at, word)) this.at += word.length;
    else if (isWordUnit(c)) while (isWordUnit(this.unit(this.at))) this.at++;
    else if ("[]{}:,.();=".includes(String.fromCharCode(c))) this.at++;
    else this.fail("Unrecognized token '" + String.fromCharCode(c) + "'");
    this.fail(message);
  }

  private notAValue(): never {
    "use cold";
    if (this.at >= this.end) this.fail("Unexpected EOF");
    const rest = this.text.slice(this.at - this.start, this.at - this.start + 200);
    let end = 0;
    while (end < rest.length && isWordUnit(rest.charCodeAt(end))) end++;
    if (rest[0] === "]" && this.text.slice(0, this.at - this.start).trimEnd().endsWith(",")) {
      this.unexpected("Unexpected comma at the end of array expression");
    }
    this.unexpected(end > 0 ? 'Unexpected identifier "' + rest.slice(0, end) + '"' : "Unexpected token '" + rest[0] + "'");
  }

  /** 0 at the end. */
  private unit(at: int): u16 {
    "use inline";
    return at < this.end ? this.units.unit(at) : 0;
  }

  /** What follows the white space. */
  private peek(): u16 {
    "use inline";
    let c = this.unit(this.at);
    while (c <= 32 && (c === 32 || c === 10 || c === 13 || c === 9)) c = this.unit(++this.at);
    return c;
  }

  private spells(at: int, word: string): boolean {
    "use inline";
    return at + word.length <= this.end && this.units.has(at, word);
  }

  private word(word: string, value: JS): JS {
    if (!this.spells(this.at, word)) this.notAValue();
    this.at += word.length;
    return value;
  }

  private withExponent(from: int, mark: int): number {
    "use noinline";
    let i = mark;
    if ((this.unit(i) | 32) === 101) {
      i += this.unit(i + 1) === 43 || this.unit(i + 1) === 45 ? 2 : 1;
      if ((this.unit(i) ^ 48) >= 10) i = mark;
      while ((this.unit(i) ^ 48) < 10) i++;
    }
    this.at = i;
    return decimalAt(this.text, from - this.start, i - this.start);
  }

  private fraction(from: int, point: int, before: u64): number {
    let digits = before;
    let i = point;
    if (this.unit(i) === 46) {
      const units = this.units;
      i++;
      if (units instanceof Narrow) {
        for (; i + 8 <= this.end && units.eightDigits(i) >= 0; i += 8) digits = wrapU64(digits * 100000000n + u64(units.eightDigits(i)));
      }
      for (let c = this.unit(i) ^ 48; c < 10; c = this.unit(++i) ^ 48) digits = wrapU64(digits * 10n + u64(c));
      this.at = i;
      if (i === point + 1) this.fail("Invalid digits after decimal point");
      if (i - from <= 20 && (this.unit(i) | 32) !== 101) return decimalOf(digits, point + 1 - i);
    }
    return this.withExponent(from, i);
  }

  private number(isNegative: boolean): JS {
    const from = this.at;
    let digits: u64 = 0n;
    let i = from;
    let c = this.unit(i);
    for (; (c ^ 48) < 10; c = this.unit(++i)) digits = wrapU64(digits * 10n + u64(c ^ 48));
    if (i === from && !isNegative) this.notAValue();
    if (i === from) this.fail("Invalid number");
    if (i > from + 1 && this.unit(from) === 48) {
      this.at++;
      return isNegative ? -0 : 0;
    }
    if (c === 46 || (c | 32) === 101 || i - from > 9) return isNegative ? -this.fraction(from, i, digits) : this.fraction(from, i, digits);
    this.at = i;
    const small = int(digits) | 0;
    if (!isNegative) return small;
    return small === 0 ? -0 : 0 - small;
  }

  private plainFrom(from: int): int {
    return findStop(this.units, from, this.end, 34, 92, 32);
  }

  private escaped(): u16 {
    const letter = this.unit(this.at);
    if (letter < 128 && unescaped[letter] !== 0) return unescaped[letter];
    if (letter !== 117) this.fail(this.at < this.end ? "Invalid escape character " + String.fromCharCode(letter) : "Unterminated string");
    if (this.at + 5 > this.end) this.fail("\\u must be followed by 4 hex digits", true);
    const from = this.at;
    let code: i32 = 0;
    for (let i = 0; i < 4; i++) {
      const c = this.unit(++this.at);
      if ((c ^ 48) >= 10 && ((c | 32) < 97 || (c | 32) > 102)) this.fail('"\\' + this.units.text(from, from + 5) + '" is not a valid unicode escape');
      code = (code << 4) | ((c & 15) + (c > 57 ? 9 : 0));
    }
    return code & 0xffff;
  }

  private stringWithEscapes(from: int, stop: int): string {
    "use noinline";
    const out = new TextBuilder();
    this.sawEscape = true;
    for (let a = from, b = stop; ; a = this.at + 1, b = this.plainFrom(a)) {
      out.addPart(this.text, a - this.start, b - this.start);
      this.at = b;
      if (this.unit(b) === 34) break;
      if (this.unit(b) !== 92) this.fail("Unterminated string");
      this.at++;
      out.addCode(this.escaped());
    }
    this.at++;
    return out.finish();
  }

  string(): string {
    const from = this.at + 1;
    const stop = this.plainFrom(from);
    if (this.unit(stop) !== 34) return this.stringWithEscapes(from, stop);
    this.at = stop + 1;
    return this.units.text(from, stop);
  }

  private key(isFirst: boolean): Key {
    if (this.peek() !== 34) this.unexpected(isFirst ? "Expected '}'" : "Property name must be a string literal");
    const from = this.at + 1;
    const stop = this.plainFrom(from);
    if (this.unit(stop) !== 34) return E.keyOfString(this.stringWithEscapes(from, stop));
    this.at = stop + 1;
    const place = placeOfKey(this.unit(from), this.unit((from + stop) >> 1), this.unit(stop - 1), stop - from);
    const recent = recentKeys[place];
    if (typeof recent === "string" && recent.length === stop - from && this.spells(from, recent)) return recent;
    return (recentKeys[place] = E.keyOfString(this.units.text(from, stop)));
  }

  private colon(): void {
    "use inline";
    if (this.peek() !== 58) this.unexpected("Expected ':' before value in object property definition");
    this.at++;
  }

  /** What follows a brace or a value, up to the next value. Null at the end of the object. */
  nextKey(isFirst: boolean): Key | null {
    if (!isFirst && !this.goesOn(125)) return null;
    if (isFirst && this.peek() === 125) {
      this.at++;
      return null;
    }
    const key = this.key(isFirst);
    this.colon();
    return key;
  }

  private member(key: Key): JS {
    this.colon();
    const v = this.value(identityHash(key) & 255);
    if (this.keepsOrigins) this.origins[this.origins.length - 1].key = key;
    return v;
  }

  /** Skips the comma or the bracket. */
  goesOn(close: u16): boolean {
    "use inline";
    const c = this.peek();
    if (c !== 44 && c !== close) this.unexpected(close === 93 ? "Expected ']'" : "Expected '}'");
    this.at++;
    return c === 44;
  }

  private unexpectedMembers(o: JSObject, under: u8): void {
    let isPlain = true;
    do {
      this.sawEscape = false;
      const key = this.key(o.shape.count === 0);
      isPlain &&= !this.sawEscape && typeof key === "string";
      const v = this.member(key);
      const slot = o.shape.find(key);
      if (slot >= 0) o.setSlot(slot, v);
      else o.appendUnseen(key, v, true);
    } while (this.goesOn(125));
    o.shape.isGrowing = false;
    if (isPlain && !o.shape.isDict) shapes[under] = o.shape;
  }

  private object(under: u8): JSObject {
    this.at++;
    if (this.peek() === 125) {
      this.at++;
      return E.newObject();
    }
    const expected = shapes[under].proto === realm.objectProto ? shapes[under] : realm.objectShape;
    const base = this.values.length;
    let more = true;
    let count = 0;
    for (; more && count < expected.count; count++) {
      const key = expected.table.keys[count] as Atom;
      if (this.peek() !== 34 || this.unit(this.at + 1 + key.length) !== 34 || !this.spells(this.at + 1, key)) break;
      this.at += key.length + 2;
      this.values.push(this.member(key));
      more = this.goesOn(125);
    }
    const o = new PlainObject(expected.upTo(count), more ? count + 4 : count).withBadge();
    for (let i = 0; i < count; i++) o.inline[i] = this.values[base + i] as JS;
    this.values.length = base;
    if (more) this.unexpectedMembers(o, under);
    return o;
  }

  private array(under: u8): JSArray {
    this.at++;
    if (this.peek() === 93) {
      this.at++;
      return E.newArray([]);
    }
    const base = this.values.length;
    do this.values.push(this.value(under));
    while (this.goesOn(93));
    E.checkRoom(this.values.length - base);
    return E.newArray(this.values.splice(base));
  }

  private nested(under: u8): JS {
    if (this.depth >= DEEP && !this.keepsOrigins) return this.deep();
    stackGuard();
    this.depth++;
    const made = this.unit(this.at) === 123 ? this.object(under) : this.array(under);
    this.depth--;
    return made;
  }

  private deep(): JS {
    "use noinline";
    const open: JSObject[] = [];
    const keys: Key[] = [];
    for (;;) {
      const c = this.peek();
      let v: JS;
      if (c === 123) {
        this.at++;
        const key = this.nextKey(true);
        const o = E.newObject();
        v = o;
        if (key !== null) {
          E.checkRoom(open.push(o));
          keys.push(key);
          continue;
        }
      } else if (c === 91) {
        this.at++;
        const a = E.newArray([]);
        v = a;
        if (this.peek() !== 93) {
          E.checkRoom(open.push(a));
          continue;
        }
        this.at++;
      } else {
        v = this.bare(0);
      }
      for (; ; v = open.pop()) {
        if (open.length === 0) return v;
        const holder = open[open.length - 1];
        if (holder instanceof JSArray) {
          E.checkRoom(holder.elems.push(v));
          if (this.goesOn(93)) break;
          continue;
        }
        holder.create(keys.pop()!, v);
        const key = this.nextKey(false);
        if (key === null) continue;
        keys.push(key);
        break;
      }
    }
  }

  private bare(under: u8): JS {
    switch (this.peek()) {
      case 34:
        return this.string();
      case 123:
      case 91:
        return this.nested(under);
      case 116:
        return this.word("true", true);
      case 102:
        return this.word("false", false);
      case 110:
        return this.word("null", null);
      case 45:
        this.at++;
        return this.number(true);
      default:
        return this.number(false);
    }
  }

  value(under: u8): JS {
    if (!this.keepsOrigins) return this.bare(under);
    this.peek();
    const from = this.at;
    const base = this.origins.length;
    const v = this.bare(under);
    this.origins.push(new Origin(v, from - this.start, this.at - this.start, this.origins.splice(base)));
    return v;
  }

  /** Skips white space. False if there is something else before the end of the line. */
  endsLine(): boolean {
    let c = this.unit(this.at);
    while (c === 32 || c === 13 || c === 9) c = this.unit(++this.at);
    if (c !== 10 && this.at < this.end) return false;
    this.peek();
    return true;
  }

  finish(): void {
    this.peek();
    if (this.at < this.end) this.unexpected("Unable to parse JSON string");
  }
}

function widened(v: JS | Empty, todo: JSObject[]): JS | Empty {
  if (v instanceof JSObject) todo.push(v);
  return typeof v === "string" && v.length > 16 ? asWide(v) : v;
}

/** The long strings in a text of 16-bit units have such units too, which shows in how they are printed. */
export function widenAll(values: (JS | Empty)[]): void {
  const todo: JSObject[] = [];
  for (let i = 0; i < values.length; i++) values[i] = widened(values[i], todo);
  for (let o = todo.pop(); o !== undefined; o = todo.pop()) {
    if (o instanceof JSArray) for (let i = 0; i < o.elems.length; i++) o.elems[i] = widened(o.elems[i], todo);
    else for (let i = 0; i < o.shape.count; i++) o.setSlot(i, widened(o.slot(i), todo) as JS);
  }
}

export function allWidened(v: JS): JS {
  const one: (JS | Empty)[] = [v];
  widenAll(one);
  return one[0] as JS;
}

function originOfAll<S extends Narrow | Wide>(text: string, units: S): Origin {
  const parser = new Parser(text, units, true);
  parser.value(0);
  parser.finish();
  return parser.origins[0];
}

/** `InternalizeJSONProperty` */
function revive(text: string, holder: JSObject, key: Key, reviver: JSObject, from: Origin | undefined): JS {
  stackGuard();
  const v = holder.getProp(key);
  const origin = from !== undefined && E.sameValue(from.value, v) ? from : undefined;
  const context = E.newObject();
  if (v instanceof JSObject) {
    const replace = (k: Key, part: Origin | undefined): void => {
      const revived = revive(text, v, k, reviver, part);
      if (revived === undefined) v.delete(k);
      else v.create(k, revived);
    };
    if (E.isArray(v)) {
      const n = E.lengthOf(v);
      for (let i = 0; i < n; i++) replace(E.keyOfInt(i), origin?.parts.at(i));
    } else {
      const parts = new Map<Key, Origin>();
      if (origin !== undefined) for (const part of origin.parts) parts.set(part.key, part);
      for (const k of E.enumerableKeys(v)) replace(k, parts.get(k));
    }
  } else if (origin !== undefined) {
    context.append("source", text.slice(origin.from, origin.to), P.All);
  }
  return E.call3(reviver, holder, E.keyToValue(key), v, context);
}

export function parseAndRevive(text: string, reviver: JSObject): JS {
  const units = unitsOf(text);
  const origin = units instanceof Narrow ? originOfAll(text, units) : originOfAll(text, units);
  return revive(text, E.objectWith("", units instanceof Narrow ? origin.value : allWidened(origin.value)), "", reviver, origin);
}
