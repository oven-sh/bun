import { EMPTY, TextBuilder, ch, isInt32, latin1, stackGuard } from "dough";
import { isAsciiAlphanumeric, isAsciiDigit } from "../rust/bytes.ts";
import { toStr } from "../../engine/index.ts";
import type { JS, JSObject } from "../../engine/index.ts";
import { newError } from "../../engine/host/system.ts";
import {
  ArrayIterator,
  PropertyIterator,
  enter,
  isArray,
  isBigInt,
  isDate,
  isDateOrTemporal,
  isFunction,
  isNegative,
  isObject,
  isString,
  isSymbol,
  isoStringOf,
  tomlOfTemporal,
  unboxed,
} from "../rust/jsc.ts";

/**
 * Largest integer a JS number represents exactly; larger integral values
 * must be emitted as TOML floats so they round-trip through any reader.
 */
const MAX_SAFE_INTEGER_F: number = 9007199254740991;

/** How a property value is laid out in the document. */
const enum Layout {
  /** `key = value` on the current table's line block. */
  Keyval,
  /** `[path.key]` section. */
  Table,
  /** `[[path.key]]` section per element. */
  ArrayOfTables,
  Skip,
}

export class Stringifier implements Value {
  constructor(
    readonly builder: TextBuilder,
    readonly visiting: Set<JS>,
    /** Whether any line has been written (controls blank lines before headers). */
    public wrote: boolean,
  ) {}

  stringifyRoot(root: JS): void {
    this.markVisiting(root);
    this.stringifyTableBody(root, null, false);
    this.visiting.delete(root);
  }

  markVisiting(value: JS): void {
    const wasPresent = enter(this.visiting, value);
    if (wasPresent) throw newError("Converting circular structure to TOML");
  }

  /**
   * Decides the layout of one (already unboxed) property value. Reads
   * array elements when classifying arrays.
   */
  layoutOf(value: JS): Layout {
    if (value === undefined || isSymbol(value) || isFunction(value)) return Layout.Skip;
    if (isArray(value)) {
      // An array becomes [[key]] sections when it is non-empty and
      // every element is a plain object; otherwise it is inline.
      const iter = new ArrayIterator(value);
      if (iter.len === 0) return Layout.Keyval;
      for (;;) {
        const item = iter.next();
        if (item === EMPTY) break;
        const item2 = unboxed(item);
        if (!isObject(item2) || isArray(item2) || isDateOrTemporal(item2) || isFunction(item2)) return Layout.Keyval;
      }
      return Layout.ArrayOfTables;
    }
    if (isObject(value) && !isDateOrTemporal(value)) return Layout.Table;
    return Layout.Keyval;
  }

  /**
   * Emits the body of one table: `key = value` lines first, then
   * `[sub.table]` and `[[array.of.tables]]` sections (a keyval after a
   * header would belong to that header, so the order is forced).
   * `own_header` defers `[path]`: a sub-section reached first implies it.
   */
  stringifyTableBody(table: JS, path: Path | null, ownHeader: boolean): void {
    stackGuard();
    let headerPending: boolean = ownHeader;
    // Pass 1: keyvals.
    const iter = new PropertyIterator(table);
    for (;;) {
      const next = iter.next();
      if (next === null) break;
      const [propName, propValue] = next;
      const value = unboxed(propValue);
      if (value === null) throw this.errNullValue(propName);
      if (this.layoutOf(value) !== Layout.Keyval) continue;
      if (headerPending) {
        headerPending = false;
        this.appendHeader(path, false);
      }
      this.appendKeySegment(propName);
      this.builder.add(" = ");
      this.stringifyInlineValue(value);
      this.builder.addCode(ch("\n"));
      this.wrote = true;
    }
    // Pass 2: sections. Values are re-read; an array-of-tables element
    // that is no longer a plain object during emission gets an error.
    const iter2 = new PropertyIterator(table);
    for (;;) {
      const next2 = iter2.next();
      if (next2 === null) break;
      const [propName2, propValue2] = next2;
      const value = unboxed(propValue2);
      const layoutOf = this.layoutOf(value);
      if (layoutOf !== Layout.Keyval && layoutOf !== Layout.Skip) {
        if (layoutOf === Layout.Table) {
          headerPending = false;
          this.markVisiting(value);
          const child = new Path(path, propName2);
          this.stringifyTableBody(value, child, true);
          this.visiting.delete(value);
        } else {
          headerPending = false;
          this.markVisiting(value);
          const child = new Path(path, propName2);
          const items = new ArrayIterator(value);
          for (;;) {
            const item = items.next();
            if (item === EMPTY) break;
            const item2 = unboxed(item);
            if (!isObject(item2) || isArray(item2) || isDateOrTemporal(item2) || isFunction(item2)) throw this.errChanged();
            this.markVisiting(item2);
            this.appendHeader(child, true);
            this.stringifyTableBody(item2, child, false);
            this.visiting.delete(item2);
          }
          this.visiting.delete(value);
        }
      }
    }
    // An empty table is materialized only by its header.
    if (headerPending) this.appendHeader(path, false);
  }

  /**
   * One value on the right-hand side of `=` (or inside an inline
   * array/table). `value` is already unboxed.
   */
  stringifyInlineValue(value: JS): void {
    stackGuard();
    if (typeof value === "boolean") {
      this.builder.add(value === true ? "true" : "false");
      return;
    }
    if (typeof value === "number") {
      this.appendNumber(value);
      return;
    }
    if (isBigInt(value)) throw newError("TOML.stringify cannot serialize BigInt");
    if (isString(value)) {
      const str = toStr(value);
      this.appendBasicQuoted(str);
      return;
    }
    if (isDate(value)) {
      this.appendDatetime(value);
      return;
    }
    if (isDateOrTemporal(value)) {
      this.builder.add(tomlOfTemporal(value));
      return;
    }
    if (isArray(value)) {
      this.markVisiting(value);
      this.builder.addCode(ch("["));
      const iter = new ArrayIterator(value);
      let first: boolean = true;
      for (;;) {
        const item = iter.next();
        if (item === EMPTY) break;
        if (!first) this.builder.add(", ");
        first = false;
        const item2 = unboxed(item);
        if (item2 === null || item2 === undefined || isSymbol(item2) || isFunction(item2)) throw this.errInArray(item2);
        this.stringifyInlineValue(item2);
      }
      this.builder.addCode(ch("]"));
      this.visiting.delete(value);
      return;
    }
    // A plain object inside an inline context becomes an inline table.
    this.markVisiting(value);
    const iter = new PropertyIterator(value);
    let first: boolean = true;
    for (;;) {
      const next = iter.next();
      if (next === null) break;
      const [propName, value2] = next;
      const propValue = unboxed(value2);
      if (propValue === undefined || isSymbol(propValue) || isFunction(propValue)) continue;
      if (propValue === null) throw this.errNullValue(propName);
      this.builder.add(first ? "{ " : ", ");
      first = false;
      this.appendKeySegment(propName);
      this.builder.add(" = ");
      this.stringifyInlineValue(propValue);
    }
    this.builder.add(first ? "{}" : " }");
    this.visiting.delete(value);
  }

  /**
   * `[a.b.c]` or `[[a.b.c]]`, preceded by a blank line when the document
   * already has content.
   */
  appendHeader(path: Path | null, arrayOfTables: boolean): void {
    if (this.wrote) this.builder.addCode(ch("\n"));
    this.builder.add(arrayOfTables ? "[[" : "[");
    if (path !== null) this.appendPath(path);
    this.builder.add(arrayOfTables ? "]]\n" : "]\n");
    this.wrote = true;
  }

  /**
   * Walks the chain. The caller holds one checked `stringify_table_body`
   * frame per link, so recursing here would double that depth.
   */
  appendPath(path: Path): void {
    const chain: string[] = [];
    let next: Path | null = path;
    while (next !== null) {
      const link: Path = next;
      chain.push(link.key);
      next = link.parent;
    }
    for (let at = chain.length - 1; at >= 0; at--) {
      const i = chain.length - 1 - at;
      const key = chain[at];
      if (i > 0) this.builder.addCode(ch("."));
      this.appendKeySegment(key);
    }
  }

  appendKeySegment(name: string): void {
    if (isBareKey(name)) {
      this.builder.add(name);
      return;
    }
    appendBasicQuotedTo(this.builder, name);
  }

  appendBasicQuoted(str: string): void {
    appendBasicQuotedTo(this.builder, str);
  }

  appendNumber(value: JS): void {
    if (isInt32(value)) {
      this.builder.addInt((value as number) | 0);
      return;
    }
    const num = value as number;
    if (Number.isNaN(num)) {
      this.builder.add("nan");
      return;
    }
    if (Math.abs(num) === Infinity) {
      this.builder.add(num < 0 ? "-inf" : "inf");
      return;
    }
    if (num === 0) {
      // A double-encoded zero (is_int32 is an encoding check, not a
      // value check); only the negative sign needs float form.
      this.builder.add(isNegative(num) ? "-0.0" : "0");
      return;
    }
    this.builder.addNumber(num);
    // Integral doubles beyond the safe range print as bare digits, which
    // a TOML reader would treat as an (out-of-range) integer; mark them
    // as floats. At 1e21 and above the repr already has an exponent.
    if (num % 1 === 0 && Math.abs(num) > MAX_SAFE_INTEGER_F && Math.abs(num) < 1e21) {
      this.builder.add(".0");
      return;
    }
  }

  /**
   * A JS Date as a TOML offset date-time (`1979-05-27T07:32:00.999Z`).
   * A TOML offset date-time is RFC 3339, which the 24-byte
   * `YYYY-MM-DDTHH:mm:ss.sssZ` form of `Date.prototype.toISOString` is.
   */
  appendDatetime(value: JS): void {
    const buf: Inline<Uint8Array, 64> = new Uint8Array(64);
    const iso = isoStringOf(value);
    if (iso === null) throw newError("TOML.stringify cannot serialize an invalid Date");
    // The expanded-year form (leading `+`/`-`) has a 6-digit year, which
    // TOML's 4-digit `date-fullyear` cannot carry.
    if (!isAsciiDigit(iso[0])) throw newError("TOML.stringify cannot serialize a Date outside years 0000-9999");
    let end: usize = 23;
    while (end > 20 && iso[end - 1] === ch("0")) end--;
    if (end === 20) end = 19;
    this.builder.add(latin1(iso.subarray(0, end)));
    this.builder.addCode(ch("Z"));
  }

  errNullValue(key: string): JSObject {
    return newError(`TOML cannot represent null (key '${key}'); remove the key or use a sentinel value`);
  }

  errInArray(value: JS): JSObject {
    const what = value === null ? "null" : value === undefined ? "undefined" : isSymbol(value) ? "a symbol" : "a function";
    return newError(`TOML cannot represent ${what} in an array`);
  }

  errChanged(): JSObject {
    return newError("TOML.stringify cannot serialize a value that changed during serialization");
  }
}

/**
 * Header path of the table being emitted: a parent-linked chain of
 * iterator-borrowed keys on the `stringify_table_body` recursion stack.
 */
class Path {
  constructor(
    readonly parent: Path | null,
    readonly key: string,
  ) {}
}

function isBareKey(name: string): boolean {
  if (name.length === 0) return false;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    let ok = false;
    if (c < 0x80) {
      const b = c & 0xff;
      if (isAsciiAlphanumeric(b) || b === ch("-") || b === ch("_")) ok = true;
    }
    if (!ok) return false;
  }
  return true;
}

/**
 * TOML basic string with escapes. Unpaired surrogates become U+FFFD, the
 * same USVString conversion `TOML.parse` applies to its string input.
 */
function appendBasicQuotedTo(builder: TextBuilder, str: string): void {
  builder.addCode(ch('"'));
  const len = str.length;
  let i: usize = 0;
  while (i < len) {
    const c = str.charCodeAt(i);
    switch (c) {
      case 8:
        builder.add("\\b");
        break;
      case ch("\t"):
        builder.add("\\t");
        break;
      case ch("\n"):
        builder.add("\\n");
        break;
      case 12:
        builder.add("\\f");
        break;
      case ch("\r"):
        builder.add("\\r");
        break;
      case ch('"'):
        builder.add('\\"');
        break;
      case ch("\\"):
        builder.add("\\\\");
        break;
      default:
        if (c <= 31 || c === 0x7f) {
          builder.add("\\u00");
          builder.addCode("0123456789abcdef".charCodeAt((c >> 4) & 0xff & 15));
          builder.addCode("0123456789abcdef".charCodeAt(c & 0xff & 15));
        } else if (c >= 0xd800 && c <= 0xdbff) {
          found: {
            if (i + 1 < len) {
              const charAt = str.charCodeAt(i + 1);
              if (charAt >= 0xdc00 && charAt <= 0xdfff) {
                builder.addCode(c);
                builder.addCode(str.charCodeAt(i + 1));
                i++;
                break found;
              }
            }
            builder.addCode(0xfffd);
          }
        } else if (c >= 0xdc00 && c <= 0xdfff) {
          builder.addCode(0xfffd);
        } else {
          builder.addCode(c);
        }
    }
    i++;
  }
  builder.addCode(ch('"'));
}

export function stringifyToml(value: JS): string {
  const root = unboxed(value);
  if (!isObject(root) || isArray(root) || isDateOrTemporal(root))
    throw newError("TOML.stringify expects an object at the top level (a TOML document is a table)");
  const stringifier = new Stringifier(new TextBuilder(), new Set<JS>(), false);
  stringifier.stringifyRoot(root);
  return stringifier.builder.finish();
}
