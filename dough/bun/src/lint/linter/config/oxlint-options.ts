"use on demand";
"use among threads";
import { Buf, charIn, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, startsWithText, upper } from "../../../../rust/bytes.ts";
import { Ref, failureOf, holdsFor, unreachable } from "../../../../rust/core.ts";
import { Formatter, numberFract, numberIsSignNegative, shownFloat64, withExponent64 } from "../../../../rust/formatting.ts";
import { i64OfFloat, u64OfFloat } from "../../../../rust/integers.ts";
import { at5, positionFrom } from "../../../../rust/lists.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { saturatingAddSignedUsize } from "../../../../rust/rare.ts";
import { debugText, isWhitespaceChar, withoutLeadingThat } from "../../../../rust/texts.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, int, latin1, letters } from "dough";
import { parseDecimal } from "../../../bun-core/fmt.ts";
import { replaceOwned } from "../../../bun-core/index.ts";
import {
  containsChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  split,
  splitOnceChar,
} from "../../../bun-core/string/immutable.ts";
import { u32TryFromTryFrom, u32TryFromWide } from "../../../common/answers.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { OPTIONS } from "./oxlint-fields.ts";
import { syntaxError } from "./rust-regex.ts";
import { SplitWhitespace } from "../../../model/core/str/iter.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { type Json, JsonKind, jsonAsBool, jsonAsStr, jsonClone, jsonEq, jsonGet } from "../../../sema/json.ts";

const CHECK_LOGICAL_ASSIGNMENT_OPERATORS_TABLE: Lasting<Bytes[]> = [letters("always"), letters("never")];
const CHECK_NO_UNUSED_VARS_TABLE: Lasting<Bytes[]> = [letters("all"), letters("local")];
const CHECK_NO_UNUSED_VARS_AFTER_USED_ETC: Lasting<Bytes[]> = [letters("after-used"), letters("all"), letters("none")];
const CHECK_NO_UNUSED_VARS_ALL_ETC: Lasting<Bytes[]> = [letters("all"), letters("none")];
const CHECK_NO_UNUSED_VARS_OFF_ETC: Lasting<Bytes[]> = [letters("off"), letters("suggestion"), letters("fix"), letters("safe-fix")];
const SORT_ORDER: [Bytes, Bytes, Bytes, Bytes] = [letters("none"), letters("all"), letters("multiple"), letters("single")];
const CHECK_SORT_ORDER_TABLE: Lasting<Bytes[]> = [SORT_ORDER[0], SORT_ORDER[1], SORT_ORDER[2], SORT_ORDER[3]];

/** The Rust type's name, minimum and maximum. */
const INTEGERS: Lasting<[string, number, number][]> = [
  ["u8", 0, 255],
  ["u16", 0, 0xffff],
  ["u32", 0, 0xffffffff],
  ["u64", 0, Number(0xffffffffffffffffn)],
  ["usize", 0, Number(0xffffffffffffffffn)],
  ["i32", -0x80000000, 0x7fffffff],
  ["i64", Number(-0x8000000000000000n), Number(0x7fffffffffffffffn)],
];

const INTEGERS_AT_HAND: Inline<Lasting<[string, number, number][]>, 7> = INTEGERS.slice();

const enum TypeKind {
  Any,
  Bool,
  /** Only this value. It's in an untagged enum, so there's no message for the other value. */
  Only,
  Null,
  Str,
  Char,
  Float,
  /** Its index in `INTEGERS`. */
  Integer,
  /** A pattern for Rust's `regex`, with what the rule puts before and after it. */
  Regex,
  Optional,
  /** With the expected-type text, if it isn't "a sequence". */
  Seq,
  /** With the expected-type text, if it isn't "a map". */
  Map,
  /** An enum whose variants have no fields. */
  Enum,
  /** A string that's one of these. Any other string fails with the text, where `$` is replaced by the string. */
  Words,
  Struct,
  /** Trailing elements can be missing. */
  Tuple,
  /** With the message for when no variant matches. */
  Untagged,
  /** The first type that matches, or else the last type's error. */
  OneOf,
  /** The type chosen by the value's kind. A map gets the struct's error, and anything else fails with the text. */
  ByKind,
  /** `memberSyntaxSortOrder` in `sort-imports` */
  SortOrder,
  /** `AllowWarnDeny`, where it isn't a rule's severity. */
  Severity,
  /** `true` matches the type but is rejected with the text. */
  NotTrue,
  /** Checks the first type, then the second. */
  Both,
  /**
   * A number outside the range from the first to the second is rejected with the text. Anything that isn't a number
   * passes.
   */
  Range,
  /**
   * The strings in a list are function names with `*` and `**`, which Jest's rules turn into patterns. An invalid
   * pattern fails with the text, where `$` is replaced by the string, followed by the pattern's error. Everything
   * else passes.
   */
  FunctionNames,
}
type Type =
  | { readonly kind: TypeKind.Any }
  | { readonly kind: TypeKind.Bool }
  | { readonly kind: TypeKind.Only; readonly value: boolean }
  | { readonly kind: TypeKind.Null }
  | { readonly kind: TypeKind.Str }
  | { readonly kind: TypeKind.Char }
  | { readonly kind: TypeKind.Float }
  | { readonly kind: TypeKind.Integer; readonly value: usize }
  | { readonly kind: TypeKind.Regex; readonly first: Pinned<Buf>; readonly second: Pinned<Buf> }
  | { readonly kind: TypeKind.Optional; readonly value: Gc<Ref<Type>> }
  | { readonly kind: TypeKind.Seq; readonly first: Gc<Ref<Type>>; readonly second: Pinned<Buf> | null }
  | { readonly kind: TypeKind.Map; readonly first: Gc<Ref<Type>>; readonly second: Pinned<Buf> | null }
  | { readonly kind: TypeKind.Enum; readonly value: Pinned<Vec<Bytes>> }
  | { readonly kind: TypeKind.Words; readonly first: Pinned<Vec<Bytes>>; readonly second: Pinned<Buf> }
  | { readonly kind: TypeKind.Struct; readonly value: Pinned<Struct> }
  | { readonly kind: TypeKind.Tuple; readonly value: Pinned<Vec<Type>> }
  | { readonly kind: TypeKind.Untagged; readonly first: Pinned<Buf>; readonly second: Pinned<Vec<Type>> }
  | { readonly kind: TypeKind.OneOf; readonly value: Pinned<Vec<Type>> }
  | { readonly kind: TypeKind.ByKind; readonly first: Pinned<Buf>; readonly second: Pinned<Vec<Type>> }
  | { readonly kind: TypeKind.SortOrder }
  | { readonly kind: TypeKind.Severity }
  | { readonly kind: TypeKind.NotTrue; readonly first: Pinned<Buf>; readonly second: Gc<Ref<Type>> }
  | { readonly kind: TypeKind.Both; readonly first: Gc<Ref<Type>>; readonly second: Gc<Ref<Type>> }
  | { readonly kind: TypeKind.Range; readonly first: number; readonly second: number; readonly third: Pinned<Buf> }
  | { readonly kind: TypeKind.FunctionNames; readonly value: Pinned<Buf> };

class Field implements Value {
  constructor(
    readonly name: Bytes,
    readonly ty: Type,
    readonly isRequired: boolean,
    /** It's a field of a struct that's flattened into this one. */
    readonly isFlattened: boolean,
    /** A sequence that the struct is read from has to have an element for it. */
    readonly isNeededInSequence: boolean,
    /** It's an alias of the field this many positions further on. */
    readonly aliasOf: int,
  ) {}

  withIsRequired(value: boolean): Field {
    "use inline";
    return new Field(this.name, this.ty, /* isRequired */ value, this.isFlattened, this.isNeededInSequence, this.aliasOf);
  }

  withIsFlattened(value: boolean): Field {
    "use inline";
    return new Field(this.name, this.ty, this.isRequired, /* isFlattened */ value, this.isNeededInSequence, this.aliasOf);
  }

  withIsNeededInSequence(value: boolean): Field {
    "use inline";
    return new Field(this.name, this.ty, this.isRequired, this.isFlattened, /* isNeededInSequence */ value, this.aliasOf);
  }

  withAliasOf(value: int): Field {
    "use inline";
    return new Field(this.name, this.ty, this.isRequired, this.isFlattened, this.isNeededInSequence, /* aliasOf */ value);
  }

  withTy(value: Type): Field {
    "use inline";
    return new Field(this.name, /* ty */ value, this.isRequired, this.isFlattened, this.isNeededInSequence, this.aliasOf);
  }
}

class Struct implements Value {
  constructor(
    readonly name: Inline<Pinned<Buf>>,
    readonly fields: Inline<Pinned<Vec<Field>>>,
    public ignoresUnknownFields: boolean,
    /** When read from a sequence, it needs an element for every field. */
    public hasNoDefaults: boolean,
    /**
     * Another struct is flattened into it. So it can't be read from a sequence, the other struct's fields are read
     * after its own, and a field only counts as unknown after that.
     */
    public hasFlattened: boolean,
  ) {}

  moved(): Struct {
    return new Struct(this.name.moved(), this.fields.moved(), this.ignoresUnknownFields, this.hasNoDefaults, this.hasFlattened);
  }
}

/** The text after `key` and a space in the table. */
function row(key: Bytes): Bytes | null {
  const start = pinned(concat(letters("\n"), key, letters(" ")));
  const index = indexOf(bytesNear(OPTIONS), start.bytes());
  if (index === null) return null;
  const from = index + start.length;
  if (from > OPTIONS.length) return null;
  const rest = bytesNear(OPTIONS.slice(from, OPTIONS.length));
  const restIndexOfCharUsize = indexOfCharUsize(rest, 10);
  if (restIndexOfCharUsize === null) return null;
  return restIndexOfCharUsize <= rest.length ? cut(rest, 0, restIndexOfCharUsize) : null;
}

/** Returns `MaxLines` for `max-lines` and for `eslint/max-lines`. */
function inPascalCase(key: Bytes): Buf {
  const lastIndex = immutableLastIndexOfChar(key, ch("/"));
  const name = lastIndex !== null ? cut(key, lastIndex + 1) : key;
  const out = pinned(new Buf(name.length));
  const iterator = split(name, letters("-"));
  for (let word = iterator.iteratorNext(); word !== null; word = iterator.iteratorNext()) {
    if (word.length > 0) out.push(upper(word[0]));
    out.add(1 <= word.length ? cut(word, 1) : NOTHING);
  }
  return out.moved();
}

/** Parses the table's notation. See `generate-oxlint-fields.mjs`. */
class Reader implements Value {
  constructor(
    public text: Bytes,
    public at: usize,
    /** The expansion of `&` in a struct's name. */
    readonly rule: Bytes,
  ) {}

  peek(this: Pinned<Reader>): u8 {
    "use inline";
    const at = this.at;
    return at < this.text.length ? this.text[at] : 0;
  }

  next(this: Pinned<Reader>): u8 {
    "use inline";
    this.at++;
    const at = this.at - 1;
    return at < this.text.length ? this.text[at] : 0;
  }

  /** Reads up to the first byte that's in `ends`. */
  until(this: Pinned<Reader>, ends: Bytes): Bytes {
    "use inline";
    const rest = this.at <= this.text.length ? cut(this.text, this.at) : NOTHING;
    const len = indexOfAny(rest, ends) ?? rest.length;
    this.at += len;
    return cut(rest, 0, len);
  }

  /** Reads the number before `end`. */
  number(this: Pinned<Reader>, end: Bytes): number {
    return parseDecimal<u32>(this.until(end), u32TryFromTryFrom, u32TryFromWide) ?? 0;
  }

  /** Reads `"text"`, if that's next. Quotes and backslashes are escaped with a backslash. */
  quoted(this: Pinned<Reader>): Pinned<Buf> | null {
    if (this.peek() !== ch('"')) return null;
    this.at++;
    const text = pinned(new Buf());
    while (this.at < this.text.length) {
      const byte = this.next();
      if (byte === ch('"')) break;
      if (byte === ch("\\")) text.push(this.next());
      else text.push(byte);
    }
    return text;
  }

  /** Reads types up to a `;`. */
  list(this: Pinned<Reader>): Vec<Type> {
    const all = pinned(new Vec<Type>());
    while (this.at < this.text.length && this.peek() !== ch(";")) all.push(this.ty());
    this.at++;
    return all.moved();
  }

  words(this: Pinned<Reader>): Vec<Bytes> {
    const inside = this.until(letters(">"));
    this.at++;
    const iterator = split(inside, letters(","));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.length === 0) continue;
      all.push(next);
    }
    return all.moved();
  }

  structure(this: Pinned<Reader>): Struct {
    const structName = this.until(letters("~!^ )"));
    const rest = stripPrefix(structName, "&");
    const it = pinned(
      new Struct(
        rest !== null ? concat(this.rule, rest) : Buf.of(structName),
        /* fields */ new Vec<Field>(),
        /* ignoresUnknownFields */ false,
        /* hasNoDefaults */ false,
        /* hasFlattened */ false,
      ),
    );
    for (;;) {
      switch (this.next()) {
        case ch("~"):
          it.ignoresUnknownFields = true;
          break;
        case ch("!"):
          it.hasNoDefaults = true;
          break;
        case ch("^"):
          it.hasFlattened = true;
          break;
        case ch(" "): {
          let field: Field = new Field(
            /* name */ this.until(letters("!^+@$:")),
            { kind: TypeKind.Any },
            /* isRequired */ false,
            /* isFlattened */ false,
            /* isNeededInSequence */ false,
            /* aliasOf */ 0,
          );
          outer2: for (;;) {
            switch (this.next()) {
              case ch("!"):
                field = field.withIsRequired(true);
                break;
              case ch("^"):
                field = field.withIsFlattened(true);
                break;
              case ch("+"):
                field = field.withIsNeededInSequence(true);
                break;
              case ch("@"):
                field = field.withAliasOf(field.aliasOf - 1);
                break;
              case ch("$"):
                field = field.withAliasOf(field.aliasOf + 1);
                break;
              default:
                break outer2;
            }
          }
          const next = this.ty();
          field = field.withTy(next);
          it.fields.push(field);
          break;
        }
        default:
          return it.moved();
      }
    }
  }

  ty(this: Pinned<Reader>): Type {
    switch (this.next()) {
      case ch("b"):
        return { kind: TypeKind.Bool };
      case ch("T"):
        return { kind: TypeKind.Only, value: true };
      case ch("F"):
        return { kind: TypeKind.Only, value: false };
      case ch("_"):
        return { kind: TypeKind.Null };
      case ch("s"):
        return { kind: TypeKind.Str };
      case ch("c"):
        return { kind: TypeKind.Char };
      case ch("f"):
        return { kind: TypeKind.Float };
      case ch("n"):
        return { kind: TypeKind.Integer, value: (this.next() - ch("0")) & 255 };
      case ch("r"): {
        const before = this.quoted() ?? pinned(new Buf());
        return { kind: TypeKind.Regex, first: before, second: this.quoted() ?? pinned(new Buf()) };
      }
      case ch("?"):
        return { kind: TypeKind.Optional, value: boxed<Type>(this.ty()) };
      case ch("["): {
        const ty2 = boxed(this.ty());
        this.at++;
        return { kind: TypeKind.Seq, first: ty2, second: this.quoted() };
      }
      case ch("{"): {
        const value = boxed(this.ty());
        this.at++;
        return { kind: TypeKind.Map, first: value, second: this.quoted() };
      }
      case ch("<"): {
        const words = pinned(this.words());
        const text = this.quoted();
        if (text !== null) return { kind: TypeKind.Words, first: words, second: text };
        return { kind: TypeKind.Enum, value: words };
      }
      case ch("("):
        return { kind: TypeKind.Struct, value: this.structure() };
      case ch("#"):
        return { kind: TypeKind.Tuple, value: pinned(this.list()) };
      case ch("|"): {
        const quoted = this.quoted();
        let text: Pinned<Buf>;
        if (quoted !== null) {
          text = quoted;
        } else {
          const name = this.until(letters(" "));
          this.at++;
          text = concat(letters("data did not match any variant of untagged enum "), name);
        }
        return { kind: TypeKind.Untagged, first: text, second: pinned(this.list()) };
      }
      case ch("/"):
        return { kind: TypeKind.OneOf, value: pinned(this.list()) };
      case ch("%"):
        return { kind: TypeKind.ByKind, first: this.quoted() ?? pinned(new Buf()), second: pinned(this.list()) };
      case ch("+"): {
        const first = boxed(this.ty());
        return { kind: TypeKind.Both, first, second: boxed<Type>(this.ty()) };
      }
      case ch("R"): {
        const least = this.number(letters(","));
        this.at++;
        const greatest = this.number(letters('"'));
        return { kind: TypeKind.Range, first: least, second: greatest, third: this.quoted() ?? pinned(new Buf()) };
      }
      case ch("J"):
        return { kind: TypeKind.FunctionNames, value: this.quoted() ?? pinned(new Buf()) };
      case ch("Q"):
        return { kind: TypeKind.SortOrder };
      case ch("A"):
        return { kind: TypeKind.Severity };
      case ch("!"): {
        const text = this.quoted() ?? pinned(new Buf());
        return { kind: TypeKind.NotTrue, first: text, second: boxed<Type>(this.ty()) };
      }
      case ch("="): {
        // A type shared by several rows.
        const name = this.until(letters(";"));
        this.at++;
        const shared = row(concat(letters("="), name).bytes()) ?? letters("*");
        return new Reader(shared, 0, this.rule).ty();
      }
      default:
        return { kind: TypeKind.Any };
    }
  }
}

/**
 * True if serde_json stores it as an integer: it's written without a decimal point or an exponent, and fits in 64
 * bits.
 */
export function isInteger(value: number): boolean {
  "use inline";
  return (
    numberFract(+value) === 0 &&
    !(value === 0 && numberIsSignNegative(+value)) &&
    value >= Number(-0x8000000000000000n) &&
    value < Number(0xffffffffffffffffn)
  );
}

/** Writes it the way serde_json prints it. */
export function writeNumber(out: Pinned<Buf>, value: number): void {
  if (isInteger(value)) {
    const x = value < 0;
    let x2: true | null;
    if (x) {
      out.addText(String(i64OfFloat(value)));
      x2 = true;
    } else {
      out.addText(String(u64OfFloat(value)));
      x2 = true;
    }
    return;
  }
  const scientific = withExponent64(value);
  const [mantissa, exponent] = splitOnceChar(bytesNear(scientific), ch("e")) ?? [letters("0"), letters("0")];
  const isSmall = startsWithText(exponent, "-");
  const digits = stripPrefix(exponent, "-") ?? exponent;
  const size = parseDecimal<u32>(digits, u32TryFromTryFrom, u32TryFromWide) ?? 0;
  if ((isSmall && size <= 5) || (!isSmall && size < 16)) {
    const start = out.length;
    out.addText(shownFloat64(value, null));
    if (!containsChar(cut(out.room, start, out.length), ch("."))) out.addShort(0x302en, 2);
    return;
  }
  const sign = isSmall ? letters("e-") : letters("e+");
  out.add(concat(mantissa, sign, digits).bytes());
}

/** `{:?}` for a `str`. */
export function writeDebug(out: Pinned<Buf>, text: Bytes): void {
  "use inline";
  let x: true | null;
  if (isUtf8(text)) {
    const text2 = latin1(text);
    out.addText(debugText(text2));
    x = true;
  } else {
    out.addText(debugText(latin1(text)));
    x = true;
  }
}

/** Writes a string the way serde_json prints it. */
function writeString(out: Pinned<Buf>, text: Bytes): void {
  out.push(ch('"'));
  for (const byte of text) {
    switch (byte) {
      case ch('"'):
        out.addShort(0x225cn, 2);
        continue;
      case ch("\\"):
        out.addShort(0x5c5cn, 2);
        continue;
      case 8:
        out.addShort(0x625cn, 2);
        continue;
      case 12:
        out.addShort(0x665cn, 2);
        continue;
      case 10:
        out.addShort(0x6e5cn, 2);
        continue;
      case 13:
        out.addShort(0x725cn, 2);
        continue;
      case 9:
        out.addShort(0x745cn, 2);
        continue;
    }
    if (byte < ch(" ")) {
      const how = Formatter.with(1761607712, 4, null);
      out.addShort(0x755cn, 2);
      out.addText(how.number(byte.toString(16), "0x"));
      continue;
    }
    out.push(byte);
  }
  out.push(ch('"'));
}

/** `isSpaced` puts spaces where `serde_json::to_string_pretty` has line breaks. */
function writeValue(out: Pinned<Buf>, value: Json, isSpaced: boolean): void {
  if (!isSafeToRecurse(init())) return;
  let open: Bytes;
  let comma: Bytes;
  let colon: Bytes;
  if (isSpaced) {
    open = letters(" ");
    comma = letters(", ");
    colon = letters(": ");
  } else {
    open = NOTHING;
    comma = letters(",");
    colon = letters(":");
  }
  switch (value.kind) {
    case JsonKind.Null:
      out.addShort(0x6c6c756en, 4);
      return;
    case JsonKind.Bool:
      if (value.value as boolean) {
        out.addShort(0x65757274n, 4);
        return;
      }
      if (!(value.value as boolean)) {
        out.addShort(0x65736c6166n, 5);
        return;
      }
      unreachable();
    case JsonKind.Number:
      writeNumber(out, value.value as number);
      return;
    case JsonKind.String:
      writeString(out, (value.value as Pinned<Buf>).bytes());
      return;
    case JsonKind.Array: {
      if (value.value.length === 0) {
        out.addShort(0x5d5bn, 2);
        return;
      }
      const items = value.value;
      out.push(ch("["));
      const all = items.all();
      for (let at = 0; at < all.length; at++) {
        const item = all[at];
        out.add(at === 0 ? open : comma);
        writeValue(out, item, isSpaced);
      }
      out.add(open);
      out.push(ch("]"));
      return;
    }
    case JsonKind.Object: {
      const entries = value.value;
      if (entries.length === 0) {
        out.addShort(0x7d7bn, 2);
        return;
      }
      const entries2 = value.value;
      out.push(ch("{"));
      const all = entries2.all();
      for (let at = 0; at < all.length; at++) {
        const [key, item] = all[at];
        out.add(at === 0 ? open : comma);
        writeString(out, key.bytes());
        out.add(colon);
        writeValue(out, item, isSpaced);
      }
      out.add(open);
      out.push(ch("}"));
      return;
    }
  }
}

/**
 * `value` the way oxlint shows what it received: pretty-printed, then with every run of whitespace collapsed to one
 * space, even inside strings.
 */
function displayedValue(value: Json): Buf {
  const printed = pinned(new Buf());
  writeValue(printed, value, true);
  const bytes = printed.bytes();
  if (!isUtf8(bytes)) return printed.moved();
  const text = latin1(bytes);
  let iterator: SplitWhitespace = new SplitWhitespace(text);
  const words = pinned(new Vec<Bytes>());
  for (;;) {
    const rest = withoutLeadingThat(iterator.value, a => {
      return isWhitespaceChar(a);
    });
    let found: [usize, u32] | null = null;
    for (let next: usize = 0; next < rest.length;) {
      const at = next;
      const char = charIn(rest, at);
      next = at + char[1];
      const item = char[0];
      if (isWhitespaceChar(item)) {
        found = [at, item];
        break;
      }
    }
    const end = found !== null ? found[0] : rest.length;
    const word = rest.slice(0, end);
    const rest2 = rest.slice(end);
    iterator = iterator.withValue(rest2);
    if (end <= 0) break;
    words.push(bytesNear(word));
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const word of words.all()) {
    if (!isFirst) buf.push(ch(" "));
    isFirst = false;
    buf.add(word);
  }
  return buf.moved();
}

/** `value` as serde_json prints it on one line. */
export function compact(value: Json): Buf {
  "use inline";
  const printed = pinned(new Buf());
  writeValue(printed, value, false);
  return printed.moved();
}

/** serde's `Unexpected`, as serde_json prints it. */
function unexpected(value: Json): Buf {
  const out = pinned(new Buf());
  switch (value.kind) {
    case JsonKind.Null:
      out.addShort(0x6c6c756en, 4);
      break;
    case JsonKind.Bool: {
      const it = value.value;
      out.addText("boolean `");
      out.addText(String(it));
      out.push(96);
      break;
    }
    case JsonKind.Number: {
      const it = value.value;
      out.add(isInteger(it) ? letters("integer `") : letters("floating point `"));
      writeNumber(out, it);
      out.push(ch("`"));
      break;
    }
    case JsonKind.String: {
      const it = value.value;
      out.addShort(0x20676e69727473n, 7);
      writeDebug(out, it.bytes());
      break;
    }
    case JsonKind.Array:
      out.addShort(0x65636e6575716573n, 8);
      break;
    case JsonKind.Object:
      out.addShort(0x70616dn, 3);
      break;
  }
  return out.moved();
}

/** serde's `invalidType` */
export function wrongType(value: Json, expected: Bytes): Buf {
  "use inline";
  const found = pinned(unexpected(value));
  return concat(letters("invalid type: "), found.bytes(), letters(", expected "), expected);
}

function invalidType(value: Json, expected: Bytes): void {
  throw new ThrownVecU8(wrongType(value, expected));
}

function tooLong(len: usize): void {
  "use inline";
  throw new ThrownVecU8(Buf.ofText(`invalid length ${len}, expected fewer elements in array`));
}

/** serde's `OneOf`. `none` is the text for an empty list of names. */
function expectedOneOf(names: Lasting<Bytes[]>, none: string): Buf {
  const names2 = mappedList<Bytes, Pinned<Buf>>(names, item => concat(letters("`"), item, letters("`")));
  if (names2.length === 0) return Buf.ofText(none);
  if (names2.length === 1) {
    const one = names2.room[0];
    return concat(letters("expected "), one.bytes());
  }
  if (names2.length === 2) {
    const one = names2.room[0];
    const other = names2.room[1];
    return concat(letters("expected "), one.bytes(), letters(" or "), other.bytes());
  }
  const bufs = names2.all();
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const buf2 of bufs) {
    if (!isFirst) buf.addShort(0x202cn, 2);
    isFirst = false;
    buf.add(buf2.bytes());
  }
  return concat(letters("expected one of "), buf.bytes());
}

/** Checks the variant that `value` selects. `value` has to be a string, or a map with one key whose value is `null`. */
function checkEnum(variants: Lasting<Bytes[]>, value: Json): void {
  let name: Bytes;
  let content: Json | null;
  if (value.kind === JsonKind.String) {
    name = value.value.bytes();
    content = null;
  } else if (value.kind === JsonKind.Object) {
    const entries = value.value;
    if (entries.length === 1) {
      const entriesName = entries.room[0][0];
      const entriesContent = entries.room[0][1];
      name = entriesName.bytes();
      content = entriesContent;
    } else {
      throw new ThrownVecU8(Buf.ofText("invalid value: map, expected map with a single key"));
    }
  } else {
    invalidType(value, letters("string or map"));
    return;
  }
  if (!variants.some(other => isSame(other, name))) {
    const known = pinned(expectedOneOf(variants, "there are no variants"));
    throw new ThrownVecU8(concat(letters("unknown variant `"), name, letters("`, "), known.bytes()));
  }
  if (content === null || (content !== null && content.kind === JsonKind.Null)) return;
  invalidType(content, letters("unit"));
}

function checkStruct(it: Pinned<Struct>, value: Json): void {
  if (value.kind === JsonKind.Array) {
    const items = value.value;
    if (!it.hasFlattened) {
      // A sequence is read field by field.
      const all = it.fields.all();
      let count = 0;
      for (const at of all) {
        if (at.aliasOf !== 0) continue;
        const i = count++;
        if (i < items.length) {
          const item = items.room[i];
          oxlintOptionsCheck(at.ty, item);
        } else if (i >= items.length && (it.hasNoDefaults || at.isNeededInSequence)) {
          const fields = it.fields.all();
          let count = 0;
          for (const field of fields) {
            if (field.aliasOf !== 0) continue;
            count++;
          }
          const elements = count === 1 ? "element" : "elements";
          const text = pinned(Buf.ofText(`invalid length ${i}, expected `));
          text.add(concat(letters("struct "), it.name.bytes()).bytes());
          text.addText(` with ${count} ${elements}`);
          throw new ThrownVecU8(text);
        }
      }
      const x = items.length;
      const fields = it.fields.all();
      let count2 = 0;
      for (const field of fields) {
        if (field.aliasOf !== 0) continue;
        count2++;
      }
      if (x > count2) {
        tooLong(items.length);
        return;
      }
      return;
    }
  }
  if (value.kind !== JsonKind.Object) {
    invalidType(value, concat(letters("struct "), it.name.bytes()).bytes());
    return;
  }
  const entries = value.value;
  const seen = pinned(new Vec<usize>());
  const all: Lasting<boolean[]> = [false, true];
  for (const isFlattened of all) {
    const bufs = entries.all();
    for (const [key, item] of bufs) {
      const key2 = key.bytes();
      const fields = it.fields.all();
      const at = positionFrom(0, fields.length, i => isSame(fields[i].name, key2));
      if (at === null) {
        if (it.ignoresUnknownFields || it.hasFlattened) continue;
        const names = mappedList<Field, Bytes>(it.fields.all(), item => item.name);
        const known = pinned(expectedOneOf(names.all(), "there are no fields"));
        throw new ThrownVecU8(concat(letters("unknown field `"), key.bytes(), letters("`, "), known.bytes()));
      }
      const field = it.fields.room[at];
      if (field.isFlattened !== isFlattened) continue;
      const at2 = saturatingAddSignedUsize(at, field.aliasOf);
      if (seen.all().includes(at2)) {
        const name = at2 < it.fields.length ? it.fields.room[at2].name : field.name;
        throw new ThrownVecU8(concat(letters("duplicate field `"), name, letters("`")));
      }
      seen.push(at2);
      oxlintOptionsCheck(field.ty, item);
    }
    if (!it.hasFlattened) break;
  }
  if (it.hasFlattened && !it.ignoresUnknownFields) {
    const found =
      entries.all().find(item => {
        const key = item[0].bytes();
        const fields = it.fields.all();
        return positionFrom(0, fields.length, i => isSame(fields[i].name, key)) === null;
      }) ?? null;
    if (found !== null) {
      const key = found[0];
      throw new ThrownVecU8(concat(letters("unknown field `"), key.bytes(), letters("`")));
    }
  }
  const fields = it.fields.all();
  let found: [usize, Field] | null = null;
  for (let item = 0; item < fields.length; item++) {
    const field = fields[item];
    if (field.isRequired && !seen.all().includes(item)) {
      found = [item, field];
      break;
    }
  }
  if (found !== null) {
    const field = found[1];
    throw new ThrownVecU8(concat(letters("missing field `"), field.name, letters("`")));
  }
}

function checkSortOrder(value: Json): void {
  if (value.kind !== JsonKind.Array) {
    invalidType(value, letters("a sequence"));
    return;
  }
  const items = value.value;
  for (const item of items.all()) checkEnum(CHECK_SORT_ORDER_TABLE, item);
  if (items.length !== 4) {
    const text = `memberSyntaxSortOrder must contain exactly 4 kinds, got ${items.length}`;
    throw new ThrownVecU8(Buf.ofText(text));
  }
  let found: boolean = true;
  for (const item of CHECK_SORT_ORDER_TABLE) {
    const itemsFound = items.all().some(item2 => {
      let buf: Pinned<Buf> | null;
      if (item2.kind === JsonKind.Object) {
        const entries = item2.value;
        buf = entries.length > 0 ? entries.room[0][0].clone() : null;
      } else {
        const str = jsonAsStr(item2);
        buf = str !== null ? Buf.of(str) : null;
      }
      return buf !== null && isSame(buf.bytes(), item);
    });
    if (!itemsFound) {
      found = false;
      break;
    }
  }
  if (found) return;
  throw new ThrownVecU8(Buf.ofText("memberSyntaxSortOrder must contain 4 unique kinds, but duplicates were found"));
}

/**
 * oxlint's `convertPattern`: `a.*.b*` is `a`, any name, and a name that starts with `b`. `**` matches any number of
 * names.
 */
function patternOfFunctionName(name: Bytes): Buf {
  const iterator = split(name, letters("."));
  const parts = pinned(new Vec<Pinned<Buf>>());
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    parts.push(isText(part, "**") ? Buf.ofText("[a-z\\d\\.]*") : replaceOwned(part, letters("*"), letters("[a-z\\d]*")));
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) buf.addShort(0x2e5cn, 2);
    isFirst = false;
    buf.add(part.bytes());
  }
  return concat(letters("(?ui)^"), buf.bytes(), letters("(\\.|$)"));
}

/** Returns serde's error if `value` isn't a `ty`. */
function oxlintOptionsCheck(ty: Type, value: Json): void {
  arm: {
    switch (ty.kind) {
      case TypeKind.Any:
        return;
      case TypeKind.Bool:
        if (value.kind === JsonKind.Bool) return;
        invalidType(value, letters("a boolean"));
        return;
      case TypeKind.Null:
        if (value.kind === JsonKind.Null) return;
        invalidType(value, letters("unit"));
        return;
      case TypeKind.Optional: {
        if (value.kind === JsonKind.Null) return;
        const inner = ty.value;
        oxlintOptionsCheck(inner.value, value);
        return;
      }
      case TypeKind.Str:
        if (value.kind === JsonKind.String) return;
        break arm;
      case TypeKind.Float:
        if (value.kind === JsonKind.Number) return;
        invalidType(value, letters("f64"));
        return;
      case TypeKind.Only: {
        const wanted = ty.value;
        if (jsonAsBool(value) === wanted) return;
        invalidType(value, letters("a boolean"));
        return;
      }
      case TypeKind.Char:
        if (value.kind === JsonKind.String) {
          const text = value.value;
          const bytes = text.bytes();
          if (isUtf8(bytes)) {
            const text = latin1(bytes);
            let count = 0;
            for (let next: usize = 0; next < text.length;) {
              next = next + charIn(text, next)[1];
              count++;
            }
            if (count === 1) return;
          }
          const out = pinned(Buf.ofText("invalid value: string "));
          writeDebug(out, text.bytes());
          out.addText(", expected a character");
          throw new ThrownVecU8(out);
        }
        invalidType(value, letters("a character"));
        return;
      case TypeKind.Integer: {
        const at = ty.value;
        const [name, least, greatest] = at < 7 ? INTEGERS_AT_HAND[at] : INTEGERS[3];
        if (value.kind === JsonKind.Number) {
          const it = value.value;
          if (isInteger(it) && it >= least && it <= greatest) return;
        }
        if (value.kind === JsonKind.Number) {
          const it = value.value;
          if (isInteger(it)) {
            const out = pinned(Buf.ofText("invalid value: integer `"));
            writeNumber(out, it);
            out.add(concat(letters("`, expected "), bytesNear(name)).bytes());
            throw new ThrownVecU8(out);
          }
        }
        invalidType(value, bytesNear(name));
        return;
      }
      case TypeKind.Regex:
        if (value.kind === JsonKind.String) {
          const { first: prefix, second: suffix } = ty;
          const patternText = value.value;
          const pattern = pinned(concat(prefix.bytes(), patternText.bytes(), suffix.bytes()));
          const error = syntaxError(pattern.bytes());
          if (error !== null) throw new ThrownVecU8(error);
          return;
        }
        break arm;
      case TypeKind.Words:
        if (value.kind === JsonKind.String) {
          const { first: words, second: text } = ty;
          const word = value.value;
          if (words.all().some(other => isSame(other, word.bytes()))) return;
          throw new ThrownVecU8(replaceOwned(text.bytes(), letters("$"), word.bytes()));
        }
        break arm;
      case TypeKind.Seq: {
        if (value.kind === JsonKind.Array) {
          const item = ty.first;
          for (const item2 of value.value.all()) oxlintOptionsCheck(item.value, item2);
          return;
        }
        const expected = ty.second;
        invalidType(value, expected !== null ? expected.bytes() : letters("a sequence"));
        return;
      }
      case TypeKind.Map: {
        if (value.kind === JsonKind.Object) {
          const item = ty.first;
          const entries = value.value;
          for (const entry of entries.all()) oxlintOptionsCheck(item.value, entry[1]);
          return;
        }
        const expected = ty.second;
        invalidType(value, expected !== null ? expected.bytes() : letters("a map"));
        return;
      }
      case TypeKind.Enum: {
        const variants = ty.value;
        checkEnum(variants.all(), value);
        return;
      }
      case TypeKind.Struct:
        checkStruct(ty.value, value);
        return;
      case TypeKind.Tuple:
        if (value.kind === JsonKind.Array) {
          const types = ty.value;
          const items = value.value;
          const all = types.all();
          const jsons = items.all();
          const count = Math.min(all.length, jsons.length);
          for (let i = 0; i < count; i++) oxlintOptionsCheck(all[i], jsons[i]);
          if (items.length > types.length) {
            tooLong(items.length);
            return;
          }
          return;
        }
        invalidType(value, letters("a tuple"));
        return;
      case TypeKind.Untagged: {
        const { first: text, second: variants } = ty;
        if (variants.all().some(item => !(failureOf(() => oxlintOptionsCheck(item, value), ThrownVecU8) instanceof ThrownVecU8))) return;
        throw new ThrownVecU8(text.clone());
      }
      case TypeKind.OneOf: {
        const types = ty.value;
        let last: true | ThrownVecU8 = true;
        for (const ty of types.all()) {
          last = failureOf(() => oxlintOptionsCheck(ty, value), ThrownVecU8);
          if (!(last instanceof ThrownVecU8)) break;
        }
        if (last instanceof ThrownVecU8) throw last;
        return;
      }
      case TypeKind.ByKind: {
        const { first: text, second: types } = ty;
        for (const ty of types.all()) {
          if (ty.kind === TypeKind.Struct && value.kind === JsonKind.Object) {
            oxlintOptionsCheck(ty, value);
            return;
          }
          if (ty.kind !== TypeKind.Struct && !(failureOf(() => oxlintOptionsCheck(ty, value), ThrownVecU8) instanceof ThrownVecU8)) return;
        }
        throw new ThrownVecU8(text.clone());
      }
      case TypeKind.SortOrder:
        checkSortOrder(value);
        return;
      case TypeKind.Severity:
        if (value.kind === JsonKind.String) {
          const it = value.value;
          if (
            isText(it.bytes(), "allow") ||
            isText(it.bytes(), "off") ||
            isText(it.bytes(), "warn") ||
            isText(it.bytes(), "deny") ||
            isText(it.bytes(), "error")
          )
            return;
          const out = pinned(Buf.ofText("invalid value: string "));
          writeDebug(out, it.bytes());
          out.addText(", expected `allow`, `off`, `warn`, `deny` or `error`");
          throw new ThrownVecU8(out);
        }
        if (value.kind === JsonKind.Number) {
          const it = value.value;
          if (isInteger(it) && it >= 0) {
            if (it <= 2) return;
            const out = pinned(Buf.ofText("invalid value: integer `"));
            writeNumber(out, it);
            out.addText("`, expected `0`, `1` or `2`");
            throw new ThrownVecU8(out);
          }
        }
        throw new ThrownVecU8(Buf.ofText("data did not match any variant of untagged enum Repr"));
      case TypeKind.Both: {
        const { first, second } = ty;
        oxlintOptionsCheck(first.value, value);
        oxlintOptionsCheck(second.value, value);
        return;
      }
      case TypeKind.Range:
        if (value.kind === JsonKind.Number) {
          const { first: least, second: greatest, third: text } = ty;
          const it = value.value;
          if (!(it >= least && it <= greatest)) throw new ThrownVecU8(text.clone());
        }
        return;
      case TypeKind.FunctionNames:
        if (value.kind === JsonKind.Array) {
          const text = ty.value;
          for (const item of value.value.all()) {
            const name = jsonAsStr(item);
            if (name === null) continue;
            const why = syntaxError(patternOfFunctionName(name).bytes());
            if (why !== null) {
              const error = pinned(new Buf());
              const bufs: Lasting<Pinned<Buf>[]> = [replaceOwned(text.bytes(), letters("$"), name), why];
              for (const buf of bufs) error.add(buf.bytes());
              throw new ThrownVecU8(error);
            }
          }
          return;
        }
        return;
      case TypeKind.NotTrue: {
        const { first: text, second: inner } = ty;
        oxlintOptionsCheck(inner.value, value);
        if (value.kind === JsonKind.Bool && value.value) throw new ThrownVecU8(text.clone());
        return;
      }
    }
    unreachable();
  }
  invalidType(value, letters("a string"));
}

/** Returns serde's error if `value` doesn't match `notation`, which is written like a type in the table. */
export function checkAs(notation: Bytes, value: Json): void {
  "use inline";
  oxlintOptionsCheck(new Reader(notation, 0, NOTHING).ty(), value);
}

/** `logical-assignment-operators` checks the shape of its options itself. */
function checkLogicalAssignmentOperators(options: Lasting<Json[]>): void {
  let mode: Json;
  let more: Json | null;
  if (options.length === 1 && options[0].kind === JsonKind.String) {
    const optionsMode = options[0];
    mode = optionsMode;
    more = null;
  } else if (options.length === 2 && options[0].kind === JsonKind.String && options[1].kind === JsonKind.Object) {
    const optionsMode = options[0];
    const optionsMore = options[1];
    mode = optionsMode;
    more = optionsMore;
  } else {
    throw new ThrownVecU8(Buf.ofText('expected [], ["always"], ["never"], or ["always", options]'));
  }
  checkEnum(CHECK_LOGICAL_ASSIGNMENT_OPERATORS_TABLE, mode);
  if (more === null) return;
  if (more !== null) {
    const str = jsonAsStr(mode);
    if (str !== null && isText(str, "never")) throw new ThrownVecU8(Buf.ofText('options object is only valid with "always"'));
  }
  if (more === null) unreachable();
  checkAs(letters("(L enforceForIfStatements:b)"), more);
}

/** `no-unused-vars` reads its options by hand, in this order. */
function checkNoUnusedVars(option: Json): void {
  const word = (name: string, value: Json, known: Lasting<Bytes[]>, takesBooleans: boolean): void => {
    switch (value.kind) {
      case JsonKind.String: {
        const text = value.value;
        if (known.some(other => isSame(other, text.bytes()))) return;
        const text2 = value.value;
        const known2 = pinned(new Buf());
        let isFirst = true;
        for (const item of known) {
          if (!isFirst) known2.addShort(0x20726f20n, 4);
          isFirst = false;
          known2.add(item);
        }
        const bytess: Lasting<Bytes[]> = [letters("Expected  or "), known2.bytes(), letters(", got "), text2.bytes()];
        const vec = pinned(new Vec<Bytes>());
        vec.pushAll(letters("Invalid '"), bytesNear(name), letters("' option for no-unused-vars: "));
        vec.add(bytess);
        const error = pinned(new Buf());
        for (const item of vec.all()) error.add(item);
        throw new ThrownVecU8(error);
      }
      case JsonKind.Bool:
        if (takesBooleans) return;
        break;
    }
    const all: Lasting<Bytes[]> = [letters("Expected a string, got "), compact(value).bytes()];
    const vec = pinned(new Vec<Bytes>());
    vec.pushAll(letters("Invalid '"), bytesNear(name), letters("' option for no-unused-vars: "));
    vec.add(all);
    const error = pinned(new Buf());
    for (const item of vec.all()) error.add(item);
    throw new ThrownVecU8(error);
  };
  const vars = CHECK_NO_UNUSED_VARS_TABLE;
  switch (option.kind) {
    case JsonKind.Null:
      return;
    case JsonKind.String:
      word("vars", option, vars, false);
      return;
    case JsonKind.Object:
      break;
    default: {
      const all = pinned(compact(option));
      const bytess: Lasting<Bytes[]> = [letters("Expected a string or an object, got "), all.bytes()];
      const vec = pinned(new Vec<Bytes>());
      vec.pushAll(letters("Invalid '"), letters("vars"), letters("' option for no-unused-vars: "));
      vec.add(bytess);
      const error = pinned(new Buf());
      for (const item of vec.all()) error.add(item);
      throw new ThrownVecU8(error);
    }
  }
  const steps: Lasting<[string, Lasting<Bytes[]>, boolean][]> = [
    ["vars", vars, false],
    ["varsIgnorePattern", [], false],
    ["args", CHECK_NO_UNUSED_VARS_AFTER_USED_ETC, false],
    ["argsIgnorePattern", [], false],
    ["caughtErrors", CHECK_NO_UNUSED_VARS_ALL_ETC, true],
    ["caughtErrorsIgnorePattern", [], false],
    ["destructuredArrayIgnorePattern", [], false],
  ];
  for (const [name, known, takesBooleans] of steps) {
    const value = jsonGet(option, bytesNear(name));
    if (value !== null) {
      if (value !== null && known.length === 0) {
        const pattern = jsonAsStr(value);
        const why = pattern !== null ? syntaxError(pattern) : null;
        if (why !== null) {
          const all: Lasting<Bytes[]> = [why.bytes()];
          const vec = pinned(new Vec<Bytes>());
          vec.pushAll(letters("Invalid '"), bytesNear(name), letters("' option for no-unused-vars: "));
          vec.add(all);
          const error = pinned(new Buf());
          for (const item of vec.all()) error.add(item);
          throw new ThrownVecU8(error);
        }
      } else {
        if (value === null) unreachable();
        word(name, value, known, takesBooleans);
      }
    }
  }
  const fixes = CHECK_NO_UNUSED_VARS_OFF_ETC;
  const all: Lasting<string[]> = ["fix.imports", "fix.variables"];
  for (const name of all) {
    const key: Bytes = 4 <= name.length ? bytesNear(name.slice(4, name.length)) : NOTHING;
    const json = jsonGet(option, letters("fix"));
    const value = json !== null ? jsonGet(json, key) : null;
    if (value !== null) {
      if (value !== null && value.kind === JsonKind.String) {
        word(name, value, fixes, false);
      } else {
        const compact2 = pinned(compact(value));
        const bytess: Lasting<Bytes[]> = [letters("Expected a boolean or string, got "), compact2.bytes()];
        const vec = pinned(new Vec<Bytes>());
        vec.pushAll(letters("Invalid '"), bytesNear(name), letters("' option for no-unused-vars: "));
        vec.add(bytess);
        const error = pinned(new Buf());
        for (const item of vec.all()) error.add(item);
        throw new ThrownVecU8(error);
      }
    }
  }
}

/** The extra checks that `no-restricted-properties` runs on an entry after deserializing it. */
function checkRestrictedProperty(entry: Json): void {
  const at = 0 as usize;
  const value = entry.kind === JsonKind.Array ? (at < entry.value.length ? entry.value.room[at] : null) : jsonGet(entry, at5(NAMES, at));
  const object2 = value !== null && !jsonEq(value, { kind: JsonKind.Null });
  const at2 = 1 as usize;
  const entryValue =
    entry.kind === JsonKind.Array ? (at2 < entry.value.length ? entry.value.room[at2] : null) : jsonGet(entry, at5(NAMES, at2));
  const property = entryValue !== null && !jsonEq(entryValue, { kind: JsonKind.Null });
  const at3 = 3 as usize;
  const value2 =
    entry.kind === JsonKind.Array ? (at3 < entry.value.length ? entry.value.room[at3] : null) : jsonGet(entry, at5(NAMES, at3));
  const allowObjects = value2 !== null && !jsonEq(value2, { kind: JsonKind.Null });
  const at4 = 4 as usize;
  const value3 =
    entry.kind === JsonKind.Array ? (at4 < entry.value.length ? entry.value.room[at4] : null) : jsonGet(entry, at5(NAMES, at4));
  const allowProperties = value3 !== null && !jsonEq(value3, { kind: JsonKind.Null });
  let propertyError: Bytes;
  if (!object2 && !property) propertyError = letters("expected either `object` or `property`");
  else if (object2 && !property && allowObjects) propertyError = letters("`allowObjects` requires `property`");
  else if (object2 && property && allowObjects) propertyError = letters("`allowObjects` cannot be used with `object`");
  else if (!object2 && property && allowProperties) propertyError = letters("`allowProperties` requires `object`");
  else if (object2 && property && allowProperties) propertyError = letters("`allowProperties` cannot be used with `property`");
  else return;
  throw new ThrownVecU8(Buf.of(propertyError));
}

const NAMES: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
  letters("object"),
  letters("property"),
  letters("message"),
  letters("allowObjects"),
  letters("allowProperties"),
];

/**
 * oxlint's error for the `options` of the rule that `oxlintRuleKey` writes as `key`: the lines below "Invalid
 * configuration for rule". `null` if it accepts them.
 */
export function optionsError(key: Bytes, options: Lasting<Json[]>): Pinned<Buf> | null {
  if (options.length === 0) return null;
  const first = options[0];
  const keyRow = row(key);
  const bytes: [u8, Bytes] | null = keyRow !== null ? (keyRow.length > 0 ? [keyRow[0], cut(keyRow, 1)] : null) : null;
  if (bytes === null) return Buf.ofText("  This rule does not accept configuration options.");
  const [how, text] = bytes;
  const rule = pinned(inPascalCase(key));
  const at = 0 as usize;
  const rule2 = rule.bytes();
  const ty = new Reader(text, at, rule2).ty();
  let checked: true | ThrownVecU8;
  switch (how) {
    case ch("f"):
    case ch("F"):
      // The first option.
      // The second.
      // All of them.
      checked = failureOf(() => oxlintOptionsCheck(ty, first), ThrownVecU8);
      break;
    case ch("S"):
      try {
        if (1 < options.length) oxlintOptionsCheck(ty, options[1]);
        checked = true;
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        checked = e;
      }
      break;
    case ch("w"):
    case ch("W"):
      checked = failureOf(
        () => oxlintOptionsCheck(ty, { kind: JsonKind.Array, value: pinned(vecOf(options.map(x => jsonClone(x)))) }),
        ThrownVecU8,
      );
      break;
    case ch("P"): {
      if (ty.kind !== TypeKind.Seq) return null;
      const item = ty.first;
      try {
        for (const option of options) {
          oxlintOptionsCheck(item.value, option);
          checkRestrictedProperty(option);
        }
        checked = true;
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        checked = e;
      }
      break;
    }
    case ch("E"): {
      // One of two, or both.
      if (ty.kind !== TypeKind.Tuple) return null;
      const types = ty.value;
      if (types.length !== 2) return null;
      const one = types.room[0];
      const other = types.room[1];
      done: {
        if (options.length === 1) {
          const only = options[0];
          const result = failureOf(() => oxlintOptionsCheck(one, only), ThrownVecU8);
          if (
            !(result instanceof ThrownVecU8) ||
            holdsFor(
              failureOf(() => oxlintOptionsCheck(other, only), ThrownVecU8),
              checked => !(checked instanceof ThrownVecU8),
            )
          ) {
            checked = true;
            break done;
          }
        }
        if (options.length === 1) {
          checked = new ThrownVecU8(Buf.ofText("Expected configuration to match either the first or second tuple type"));
        } else if (options.length === 2) {
          const first = options[0];
          const second = options[1];
          try {
            const which = "first";
            const checked2 = failureOf(() => oxlintOptionsCheck(one, first), ThrownVecU8);
            try {
              if (checked2 instanceof ThrownVecU8) throw checked2;
            } catch (e) {
              if (!(e instanceof ThrownVecU8)) throw e;
              const start = `Error deserializing ${which} tuple element: `;
              throw new ThrownVecU8(concat(bytesNear(start), e.error.bytes()));
            }
            const which2 = "second";
            const checked3 = failureOf(() => oxlintOptionsCheck(other, second), ThrownVecU8);
            try {
              if (checked3 instanceof ThrownVecU8) throw checked3;
            } catch (e) {
              if (!(e instanceof ThrownVecU8)) throw e;
              const start = `Error deserializing ${which2} tuple element: `;
              throw new ThrownVecU8(concat(bytesNear(start), e.error.bytes()));
            }
            checked = true;
          } catch (e) {
            if (!(e instanceof ThrownVecU8)) throw e;
            checked = e;
          }
        } else {
          checked = new ThrownVecU8(Buf.ofText("Expected at most 2 elements in the configuration array"));
        }
      }
      break;
    }
    case ch("L"):
      checked = failureOf(() => checkLogicalAssignmentOperators(options), ThrownVecU8);
      break;
    case ch("U"):
      checked = failureOf(() => checkNoUnusedVars(first), ThrownVecU8);
      break;
    default:
      return null;
  }
  let why: Pinned<Buf> | null;
  try {
    if (checked instanceof ThrownVecU8) throw checked;
    why = null;
  } catch (e) {
    if (!(e instanceof ThrownVecU8)) throw e;
    why = e.error;
  }
  if (why === null) return null;
  return how === ch("f")
    ? concat(letters("  "), why.bytes(), letters("\n  received config: `"), displayedValue(first).bytes(), letters("`"))
    : how === ch("w") || how === ch("L")
      ? concat(
          letters("  "),
          why.bytes(),
          letters(", received `"),
          displayedValue({ kind: JsonKind.Array, value: vecOf<Json>(options.map(x => jsonClone(x))) }).bytes(),
          letters("`"),
        )
      : concat(letters("  "), why.bytes());
}
