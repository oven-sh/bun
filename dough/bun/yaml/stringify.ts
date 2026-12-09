import { EMPTY, TextBuilder, ch, isInt32, stackGuard } from "dough";
import { saturatedU32 } from "../rust/numbers.ts";
import { toStr } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { newError } from "../../engine/host/system.ts";
import {
  ArrayIterator,
  PropertyIterator,
  isArray,
  isBigInt,
  isFunction,
  isNegative,
  isObject,
  isString,
  isSymbol,
  unboxed,
} from "../rust/jsc.ts";

export class Stringifier implements Value {
  constructor(
    readonly builder: TextBuilder,
    public indent: usize,
    /** Columns added by the `- ` prefixes of the enclosing sequence items. */
    public itemOffset: usize,
    /** Keyed by cell address. `known_collection_roots` keeps the keys alive so none gets reused. */
    readonly knownCollections: Map<JS, AnchorAlias>,
    public arrayItemCounter: usize,
    readonly propNames: Map<string, usize>,
    readonly space: Space,
  ) {}

  static init(spaceValue: JS): Stringifier {
    const propNames: Map<string, usize> = new Map<string, usize>();
    // always rename anchors named "root" to avoid collision with
    // root anchor/alias
    const result = propNames.set("root", 0);
    return new Stringifier(new TextBuilder(), 0, 0, new Map<JS, AnchorAlias>(), 0, propNames, spaceInit(spaceValue));
  }

  findAnchorsAndAliases(value: JS, origin: ValueOrigin): void {
    stackGuard();
    const unwrapped = unboxed(value);
    if (unwrapped === null) return;
    if (typeof unwrapped === "number") return;
    if (isBigInt(unwrapped)) throw newError("YAML.stringify cannot serialize BigInt");
    if (typeof unwrapped === "boolean") return;
    if (isString(unwrapped)) return;
    const objectEntry = this.knownCollections.get(unwrapped);
    if (objectEntry !== undefined) {
      if (objectEntry.used) return;
      objectEntry.used = true;
      const name = objectEntry.name;
      if (name.kind !== AnchorAliasNameKind.Root) {
        if (name.kind === AnchorAliasNameKind.ArrayItem) {
          name.value = this.arrayItemCounter;
          this.arrayItemCounter++;
        } else {
          const key = canUsePropNameAsAnchor(name.propName) ? name.propName : "value";
          const nameEntry = this.propNames.get(key);
          name.counter = nameEntry === undefined ? 0 : nameEntry + 1;
          this.propNames.set(key, name.counter);
        }
      }
      return;
    }
    this.knownCollections.set(unwrapped, AnchorAlias.init(origin));
    if (isArray(unwrapped)) {
      const iter = new ArrayIterator(unwrapped);
      for (;;) {
        const item = iter.next();
        if (item === EMPTY) break;
        if (item === undefined || isSymbol(item) || isFunction(item)) continue;
        this.findAnchorsAndAliases(item, { kind: ValueOriginKind.ArrayItem });
      }
      return;
    }
    // const generics: <SKIP_EMPTY_NAME, INCLUDE_VALUE>
    const iter = new PropertyIterator(unwrapped);
    for (;;) {
      const next = iter.next();
      if (next === null) break;
      const [propName, value2] = next;
      if (value2 === undefined || isSymbol(value2) || isFunction(value2)) continue;
      this.findAnchorsAndAliases(value2, { kind: ValueOriginKind.PropValue, value: propName });
    }
  }

  stringify(value: JS): void {
    const unwrapped = unboxed(value);
    this.stringifyUnwrapped(unwrapped, false);
  }

  /**
   * `unwrapped` has been through `unwrap_boxed_primitive`. With `after_key` the value
   * follows a block-style mapping key and writes its own separator after the `:`.
   */
  stringifyUnwrapped(unwrapped: JS, afterKey: boolean): void {
    stackGuard();
    if (afterKey && !isObject(unwrapped)) this.builder.addCode(ch(" "));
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
        this.builder.add("-.inf");
      } else if (Math.abs(num) === Infinity) {
        this.builder.add(".inf");
      } else if (Number.isNaN(num)) {
        this.builder.add(".nan");
      } else if (num === 0 && isNegative(num)) {
        this.builder.add("-0");
      } else if (num === 0 && !isNegative(num)) {
        this.builder.add("+0");
      } else {
        this.builder.addNumber(num);
      }
      return;
    }
    if (isBigInt(unwrapped)) throw newError("YAML.stringify cannot serialize BigInt");
    if (typeof unwrapped === "boolean") {
      if (unwrapped === true) {
        this.builder.add("true");
      } else {
        this.builder.add("false");
      }
      return;
    }
    if (isString(unwrapped)) {
      const valueStr = toStr(unwrapped);
      this.appendString(valueStr);
      return;
    }
    const it = this.knownCollections.get(unwrapped);
    const hasAnchor = it !== undefined && it.used;
    // An anchor or alias starts on the line after the key.
    if (hasAnchor && afterKey) {
      afterKey = false;
      this.newline();
    }
    let hasAnchor2: AnchorAlias | null;
    if (hasAnchor) {
      const found = this.knownCollections.get(unwrapped);
      hasAnchor2 = found !== undefined ? found : null;
    } else {
      hasAnchor2 = null;
    }
    if (hasAnchor2 !== null) {
      this.builder.addCode(hasAnchor2.anchored ? ch("*") : ch("&"));
      const name = hasAnchor2.name;
      if (name.kind === AnchorAliasNameKind.Root) {
        this.builder.add("root");
      } else if (name.kind === AnchorAliasNameKind.ArrayItem) {
        const counter = name.value;
        this.builder.add("item");
        this.builder.addNumber(counter);
      } else {
        const { propName, counter: counter2 } = name;
        if (!canUsePropNameAsAnchor(propName)) {
          this.builder.add("value");
          this.builder.addNumber(counter2);
        } else {
          this.builder.add(propName);
          if (counter2 !== 0) this.builder.addNumber(counter2);
        }
      }
      if (hasAnchor2.anchored) return;
      // `anchored` is set before `newline()` (the order is irrelevant to
      // output; doing it here releases the `anchor` borrow first).
      hasAnchor2.anchored = true;
      const space = this.space;
      if (space.kind === SpaceKind.Minified) {
        this.builder.addCode(ch(" "));
      } else {
        this.newline();
      }
    }
    if (isArray(unwrapped)) {
      const iter = new ArrayIterator(unwrapped);
      if (iter.len === 0) {
        if (afterKey) this.builder.addCode(ch(" "));
        this.builder.add("[]");
        return;
      }
      const space = this.space;
      if (space.kind === SpaceKind.Minified) {
        this.builder.addCode(ch("["));
        let first: boolean = true;
        for (;;) {
          const item = iter.next();
          if (item === EMPTY) break;
          if (item === undefined || isSymbol(item) || isFunction(item)) continue;
          if (!first) this.builder.addCode(ch(","));
          first = false;
          this.stringify(item);
        }
        this.builder.addCode(ch("]"));
      } else {
        let first: boolean = true;
        for (;;) {
          const item = iter.next();
          if (item === EMPTY) break;
          if (item === undefined || isSymbol(item) || isFunction(item)) continue;
          if (!first || afterKey) this.newline();
          first = false;
          this.builder.add("- ");
          this.itemOffset += 2;
          this.stringify(item);
          this.itemOffset -= 2;
        }
        if (first) {
          if (afterKey) this.builder.addCode(ch(" "));
          this.builder.add("[]");
        }
      }
      return;
    }
    // const generics: <SKIP_EMPTY_NAME, INCLUDE_VALUE>
    const iter = new PropertyIterator(unwrapped);
    if (iter.len === 0) {
      if (afterKey) this.builder.addCode(ch(" "));
      this.builder.add("{}");
      return;
    }
    const space = this.space;
    if (space.kind === SpaceKind.Minified) {
      this.builder.addCode(ch("{"));
      let first: boolean = true;
      for (;;) {
        const next = iter.next();
        if (next === null) break;
        const [propName, value] = next;
        if (value === undefined || isSymbol(value) || isFunction(value)) continue;
        if (!first) this.builder.addCode(ch(","));
        first = false;
        this.appendString(propName);
        this.builder.add(": ");
        this.stringify(value);
      }
      this.builder.addCode(ch("}"));
    } else {
      let first: boolean = true;
      for (;;) {
        const next = iter.next();
        if (next === null) break;
        const [propName, value] = next;
        if (value === undefined || isSymbol(value) || isFunction(value)) continue;
        if (!first || afterKey) this.newline();
        first = false;
        this.appendString(propName);
        this.builder.addCode(ch(":"));
        this.indent++;
        const propValue = unboxed(value);
        this.stringifyUnwrapped(propValue, true);
        this.indent--;
      }
      if (first) {
        if (afterKey) this.builder.addCode(ch(" "));
        this.builder.add("{}");
      }
    }
  }

  newline(): void {
    const { indent: indentCount, space } = this;
    if (space.kind !== SpaceKind.Minified) {
      if (space.kind === SpaceKind.Number) {
        const spaceNum = space.value;
        const spaceNum2 = spaceNum;
        this.builder.addCode(ch("\n"));
        for (let i = 0; i < indentCount * spaceNum2; i++) this.builder.addCode(ch(" "));
      } else {
        const spaceStr = space.value;
        this.builder.addCode(ch("\n"));
        const clamped = spaceStr.slice(0, 10);
        for (let i = 0; i < indentCount; i++) this.builder.add(clamped);
      }
    }
    const space2 = this.space;
    if (space2.kind !== SpaceKind.Minified) {
      const end = this.itemOffset;
      for (let i = 0; i < end; i++) this.builder.addCode(ch(" "));
      return;
    }
  }

  appendDoubleQuotedString(str: string): void {
    this.builder.addCode(ch('"'));
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      switch (c) {
        case 0:
          this.builder.add("\\0");
          break;
        case 1:
          this.builder.add("\\x01");
          break;
        case 2:
          this.builder.add("\\x02");
          break;
        case 3:
          this.builder.add("\\x03");
          break;
        case 4:
          this.builder.add("\\x04");
          break;
        case 5:
          this.builder.add("\\x05");
          break;
        case 6:
          this.builder.add("\\x06");
          break;
        case 7:
          this.builder.add("\\a");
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
        case 14:
          this.builder.add("\\x0e");
          break;
        case 15:
          this.builder.add("\\x0f");
          break;
        case 16:
          this.builder.add("\\x10");
          break;
        case 17:
          this.builder.add("\\x11");
          break;
        case 18:
          this.builder.add("\\x12");
          break;
        case 19:
          this.builder.add("\\x13");
          break;
        case 20:
          this.builder.add("\\x14");
          break;
        case 21:
          this.builder.add("\\x15");
          break;
        case 22:
          this.builder.add("\\x16");
          break;
        case 23:
          this.builder.add("\\x17");
          break;
        case 24:
          this.builder.add("\\x18");
          break;
        case 25:
          this.builder.add("\\x19");
          break;
        case 26:
          this.builder.add("\\x1a");
          break;
        case 27:
          this.builder.add("\\e");
          break;
        case 28:
          this.builder.add("\\x1c");
          break;
        case 29:
          this.builder.add("\\x1d");
          break;
        case 30:
          this.builder.add("\\x1e");
          break;
        case 31:
          this.builder.add("\\x1f");
          break;
        case 34:
          this.builder.add('\\"');
          break;
        case 92:
          this.builder.add("\\\\");
          break;
        case 0x7f:
          this.builder.add("\\x7f");
          break;
        case 0x85:
          this.builder.add("\\N");
          break;
        case 0xa0:
          this.builder.add("\\_");
          break;
        case 0x2028:
          this.builder.add("\\L");
          break;
        case 0x2029:
          this.builder.add("\\P");
          break;
        default:
          this.builder.addCode(c);
      }
    }
    this.builder.addCode(ch('"'));
  }

  appendString(str: string): void {
    if (stringNeedsQuotes(str)) {
      this.appendDoubleQuotedString(str);
      return;
    }
    this.builder.add(str);
  }
}

const enum SpaceKind {
  Minified,
  Number,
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

class AnchorAlias {
  constructor(
    public anchored: boolean,
    public used: boolean,
    public name: AnchorAliasName,
  ) {}

  static init(origin: ValueOrigin): AnchorAlias {
    return new AnchorAlias(
      false,
      false,
      origin.kind === ValueOriginKind.Root
        ? { kind: AnchorAliasNameKind.Root }
        : origin.kind === ValueOriginKind.ArrayItem
          ? { kind: AnchorAliasNameKind.ArrayItem, value: 0 }
          : { kind: AnchorAliasNameKind.PropValue, propName: origin.value, counter: 0 },
    );
  }
}

const enum AnchorAliasNameKind {
  Root,
  ArrayItem,
  PropValue,
}
type AnchorAliasName =
  | { readonly kind: AnchorAliasNameKind.Root }
  | { readonly kind: AnchorAliasNameKind.ArrayItem; value: usize }
  | { readonly kind: AnchorAliasNameKind.PropValue; propName: string; counter: usize };

const enum ValueOriginKind {
  Root,
  ArrayItem,
  PropValue,
}
type ValueOrigin =
  | { readonly kind: ValueOriginKind.Root }
  | { readonly kind: ValueOriginKind.ArrayItem }
  | { readonly kind: ValueOriginKind.PropValue; readonly value: string };

/**
 * Can this property name be emitted verbatim as an anchor/alias name?
 * Anchor names can't be quoted or escaped, so only unambiguously safe characters
 * are reused; anything else falls back to a generated `value<counter>` name.
 */
function canUsePropNameAsAnchor(str: string): boolean {
  if (str.length === 0) return false;
  for (let i = 0; i < str.length; i++) {
    const charAt = str.charCodeAt(i);
    if (
      (charAt < 48 || charAt > 57) &&
      (charAt < 65 || charAt > 90) &&
      (charAt < 97 || charAt > 122) &&
      charAt !== 45 &&
      charAt !== 46 &&
      charAt !== 95
    )
      return false;
  }
  return !matchesGeneratedAnchorName(str);
}

/** `value0`, `item12`, `root1`, ... — names that could duplicate a generated anchor name. */
function matchesGeneratedAnchorName(str: string): boolean {
  nextPrefix: for (const prefix of PREFIXES) {
    if (str.length <= prefix.length) continue;
    for (let i = 0; i < prefix.length; i++) {
      const byte = prefix.charCodeAt(i);
      if (str.charCodeAt(i) !== byte) continue nextPrefix;
    }
    for (let i = prefix.length; i < str.length; i++) {
      const charAt = str.charCodeAt(i);
      if (charAt < 48 || charAt > 57) continue nextPrefix;
    }
    return true;
  }
  return false;
}

const PREFIXES: string[] = ["value", "item", "root"];

function stringNeedsQuotes(str: string): boolean {
  if (str.length === 0) return true;
  const charAt = str.charCodeAt(str.length - 1);
  if (charAt === 32 || charAt === 9 || charAt === 10 || charAt === 13 || charAt === 58) return true;
  const charAt2 = str.charCodeAt(0);
  if (
    charAt2 === 38 ||
    charAt2 === 42 ||
    charAt2 === 63 ||
    charAt2 === 124 ||
    charAt2 === 45 ||
    charAt2 === 60 ||
    charAt2 === 62 ||
    charAt2 === 33 ||
    charAt2 === 37 ||
    charAt2 === 64 ||
    charAt2 === 58 ||
    charAt2 === 44 ||
    charAt2 === 91 ||
    charAt2 === 93 ||
    charAt2 === 123 ||
    charAt2 === 125 ||
    charAt2 === 35 ||
    charAt2 === 39 ||
    charAt2 === 34 ||
    charAt2 === 96 ||
    charAt2 === 32 ||
    charAt2 === 9 ||
    charAt2 === 10 ||
    charAt2 === 13 ||
    charAt2 === 0xfeff
  )
    return true;
  for (const keyword of KEYWORDS) if (str === keyword) return true;
  let i: usize = 0;
  while (i < str.length) {
    const charAt3 = str.charCodeAt(i);
    switch (charAt3) {
      case 123:
      case 125:
      case 91:
      case 93:
      case 44:
        return true;
      case 58:
        if (i + 1 < str.length) {
          const charAt4 = str.charCodeAt(i + 1);
          if (charAt4 === 32 || charAt4 === 9 || charAt4 === 10 || charAt4 === 13) return true;
        }
        i++;
        break;
      case 35:
      case 96:
      case 39:
        return true;
      case 45:
        if (i + 2 < str.length && str.charCodeAt(i + 1) === 0x2d && str.charCodeAt(i + 2) === 0x2d) {
          if (i + 3 >= str.length) return true;
          const charAt4 = str.charCodeAt(i + 3);
          if (
            charAt4 === 32 ||
            charAt4 === 9 ||
            charAt4 === 13 ||
            charAt4 === 10 ||
            charAt4 === 91 ||
            charAt4 === 93 ||
            charAt4 === 123 ||
            charAt4 === 125 ||
            charAt4 === 44
          )
            return true;
        }
        if (i === 0 && stringIsNumber(str)) return true;
        i++;
        break;
      case 46:
        if (i + 2 < str.length && str.charCodeAt(i + 1) === 0x2e && str.charCodeAt(i + 2) === 0x2e) {
          if (i + 3 >= str.length) return true;
          const charAt4 = str.charCodeAt(i + 3);
          if (
            charAt4 === 32 ||
            charAt4 === 9 ||
            charAt4 === 13 ||
            charAt4 === 10 ||
            charAt4 === 91 ||
            charAt4 === 93 ||
            charAt4 === 123 ||
            charAt4 === 125 ||
            charAt4 === 44
          )
            return true;
        }
        if (i === 0 && stringIsNumber(str)) return true;
        i++;
        break;
      default:
        if (charAt3 >= 48 && charAt3 <= 57) {
          if (i === 0 && stringIsNumber(str)) return true;
          i++;
        } else if (charAt3 === 43) {
          // Leading '+' followed by digits/dot parses as a positive number.
          if (i === 0 && stringIsNumber(str)) return true;
          i++;
        } else {
          if (
            charAt3 <= 31 ||
            charAt3 === 34 ||
            charAt3 === 0x7f ||
            charAt3 === 0x85 ||
            charAt3 === 0xa0 ||
            charAt3 === 0x2028 ||
            charAt3 === 0x2029
          )
            return true;
          i++;
        }
    }
  }
  return false;
}

const KEYWORDS: Gc<string[]> = [
  "true",
  "True",
  "TRUE",
  "false",
  "False",
  "FALSE",
  "yes",
  "Yes",
  "YES",
  "no",
  "No",
  "NO",
  "on",
  "On",
  "ON",
  "off",
  "Off",
  "OFF",
  "n",
  "N",
  "y",
  "Y",
  "null",
  "Null",
  "NULL",
  "~",
  ".inf",
  ".Inf",
  ".INF",
  ".nan",
  ".NaN",
  ".NAN",
];

/**
 * Returns true when `str` would be parsed back as a number by `YAML.parse`.
 *
 * This mirrors the rules in `src/parsers/yaml.rs`'s `try_resolve_number` /
 * `is_core_schema_number`:
 * - Optional leading sign, optionally followed by `.inf`/`.Inf`/`.INF`.
 * - Otherwise either an integer (`[0-9]+` / `0x…` / `0o…`) or a float
 *   matching §10.2.1.4 `[-+]? ( . [0-9]+ | [0-9]+ ( . [0-9]* )? ) ([eE][-+]?[0-9]+)?`.
 *   The parser-side gate now rejects non-conforming float-like tokens
 *   (e.g. `"1+5"`, `"1e"`, `"."`) so this mirror should err on the side of
 *   *quoting* whenever a token *might* parse as a number.
 */
function stringIsNumber(str: string): boolean {
  const len = str.length;
  if (len === 0) return false;
  let i: usize = 0;
  // Optional leading sign.
  const first = str.charCodeAt(0);
  const signed = first === 0x2b || first === 0x2d;
  if (signed) {
    i = 1;
    if (i >= len) return false;
    // Signed special floats: "+.inf", "+.Inf", "+.INF" (and the '-' variants).
    // The parser also rejects ".nan" after a sign, so we only check ".inf" here.
    if (str.charCodeAt(i) === 0x2e && isInfSuffix(str, i)) return true;
  }
  let base: Base = Base.Dec;
  if (i + 1 < len && str.charCodeAt(i) === 0x30) {
    const charAt = str.charCodeAt(i + 1);
    if (charAt === 120 || charAt === 88) {
      base = Base.Hex;
      i += 2;
      if (i >= len) return false;
    } else if (charAt === 111 || charAt === 79) {
      base = Base.Oct;
      i += 2;
      if (i >= len) return false;
    }
  }
  // Scan the rest. Track the minimal state the parser uses to decide validity.
  let sawDot: boolean = false;
  let sawExp: boolean = false;
  let sawMinusAfterSign: boolean = false;
  while (i < len) {
    const c = str.charCodeAt(i);
    if (c < 48 || c > 57) {
      if ((c >= 97 && c <= 100) || c === 102 || (c >= 65 && c <= 68) || c === 70) {
        if (base !== Base.Hex) return false;
      } else if (c === 101 || c === 69) {
        if (base === Base.Dec) {
          if (sawExp) return false;
          sawExp = true;
        }
      } else if (c === 46) {
        if (sawDot || base !== Base.Dec) return false;
        sawDot = true;
      } else if (c === 43) {
        if (base === Base.Hex) return false;
      } else if (c === 45) {
        // Parser rule: at most one '-' after the leading sign.
        if (sawMinusAfterSign) return false;
        sawMinusAfterSign = true;
      } else {
        return false;
      }
    }
    i++;
  }
  return true;
}

const enum Base {
  Dec,
  Hex,
  Oct,
}

/**
 * True if the three chars after position `i` (which is a `.`) spell "inf", "Inf",
 * or "INF" — the suffix the YAML parser accepts after a signed `.` to mean
 * +/- infinity. Over-matches `+.infX` etc., which is harmless for the quoting
 * decision.
 */
function isInfSuffix(str: string, i: usize): boolean {
  if (i + 4 > str.length) return false;
  const a = str.charCodeAt(i + 1);
  const b = str.charCodeAt(i + 2);
  const c = str.charCodeAt(i + 3);
  return (a === 0x69 && b === 0x6e && c === 0x66) || (a === 0x49 && b === 0x6e && c === 0x66) || (a === 0x49 && b === 0x4e && c === 0x46);
}

export function stringifyYaml(value: JS, space: JS): string {
  const stringifier = Stringifier.init(space);
  stringifier.findAnchorsAndAliases(value, { kind: ValueOriginKind.Root });
  stringifier.stringify(value);
  return stringifier.builder.finish();
}
