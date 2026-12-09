"use on demand";
"use among threads";
import { Buf, indexOfChar, oneByte, stripPrefix, stripPrefixBytes, stripSuffix, stripSuffixBytes } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  endsWith,
  endsWithText,
  isAsciiDigit,
  isAsciiGraphic,
  isText,
  kept,
  lower,
  startsWith,
  startsWithText,
  upper,
} from "../../../../rust/bytes.ts";
import { numberClamp, numberFract, usizeOfFloat } from "../../../../rust/formatting.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { lastPositionFrom, positionFrom } from "../../../../rust/lists.ts";
import { isAsciiPunctuation, mappedBytes } from "../../../../rust/rare.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters, rawEquals } from "dough";
import {
  CharacterPattern,
  type Matcher,
  MatcherKind,
  Pattern,
  type ValuesValue,
  ValuesValueKind,
  valueAsNumber,
  valueAsString,
  valueString,
  valueToText,
} from "./values.ts";
import { indexOf, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import { repeat } from "../../../model/alloc/slice.ts";

export function parsePattern(source: Bytes, flags: Bytes): Pattern | null {
  let isGlobal: boolean;
  if (flags.length === 0) isGlobal = false;
  else if (flags.length === 1 && flags[0] === ch("g")) isGlobal = true;
  else return null;
  const literal = pinned(new Buf(source.length));
  let bytes = source;
  for (;;) {
    const left = bytes;
    if (left.length > 0) bytes = left.subarray(1);
    if (left.length === 0) break;
    const byte = left[0];
    switch (byte) {
      case ch("\\"): {
        const left = bytes;
        if (left.length > 0) bytes = left.subarray(1);
        if (left.length === 0) return null;
        const escaped = left[0];
        if (isAsciiPunctuation(escaped)) literal.push(escaped);
        else return null;
        break;
      }
      case ch("^"):
      case ch("$"):
      case ch("."):
      case ch("*"):
      case ch("+"):
      case ch("?"):
      case ch("("):
      case ch(")"):
      case ch("["):
      case ch("{"):
      case ch("|"):
        return null;
      default:
        literal.push(byte);
    }
  }
  if (literal.length === 0) return null;
  return new Pattern(Rc.of<Bytes, Bytes>(literal.bytes()), isGlobal);
}

function parseCharacterPattern(source: Bytes, flags: Bytes): CharacterPattern | null {
  let isGlobal: boolean;
  if (flags.length === 0) isGlobal = false;
  else if (flags.length === 1 && flags[0] === ch("g")) isGlobal = true;
  else return null;
  const delimited = (open: Bytes, close: Bytes): Bytes | null => {
    const rest = stripPrefixBytes(source, open);
    if (rest === null) return null;
    return stripSuffixBytes(rest, close);
  };
  const delimited2 = delimited(letters("["), letters("]"));
  const set = delimited2 !== null && !startsWithText(delimited2, "^") ? delimited2 : null;
  const delimited3 = delimited(letters("("), letters(")"));
  const group = delimited3 !== null && !startsWithText(delimited3, "?") ? delimited3 : null;
  let rest: Bytes = set ?? group ?? source;
  const characters = pinned(new Buf());
  for (;;) {
    let character: u8;
    let length: usize;
    done: {
      if (rest.length >= 2 && rest[0] === ch("\\")) {
        const escaped = rest[1];
        if (isAsciiPunctuation(escaped)) {
          character = escaped;
          length = 2;
          break done;
        }
      }
      if (
        rest.length >= 1 &&
        (rest[0] === ch("\\") ||
          rest[0] === ch("[") ||
          rest[0] === ch("]") ||
          rest[0] === ch("(") ||
          rest[0] === ch(")") ||
          rest[0] === ch("|") ||
          rest[0] === ch("-"))
      )
        return null;
      if (
        rest.length >= 1 &&
        (rest[0] === ch("^") ||
          rest[0] === ch("$") ||
          rest[0] === ch(".") ||
          rest[0] === ch("*") ||
          rest[0] === ch("+") ||
          rest[0] === ch("?") ||
          rest[0] === ch("{") ||
          rest[0] === ch("}")) &&
        set === null
      )
        return null;
      done2: {
        if (rest.length >= 1) {
          const bytesCharacter = rest[0];
          if (isAsciiGraphic(bytesCharacter) || bytesCharacter === ch(" ")) {
            character = bytesCharacter;
            length = 1;
            break done2;
          }
        }
        return null;
      }
    }
    characters.push(character);
    rest = rest.subarray(length);
    if (rest.length === 0) break;
    if (set === null) {
      const prefix = stripPrefix(rest, "|");
      if (prefix === null) return null;
      rest = prefix;
    }
  }
  return new CharacterPattern(Rc.of<Bytes, Bytes>(characters.bytes()), group !== null, isGlobal);
}

export function replaceCharacters(text: Bytes, pattern: CharacterPattern, replacement: Bytes): Pinned<Buf> | null {
  const replaced = pinned(new Buf(text.length));
  let isDone: boolean = false;
  for (const byte of text) {
    if (isDone || indexOfChar(pattern.characters.it.value, byte) === null) {
      replaced.push(byte);
      continue;
    }
    const matched = oneByte(byte);
    let rest = replacement;
    if (pattern.isCaptured) {
      for (;;) {
        const at = indexOf(rest, letters("$1"));
        if (at === null) break;
        const isOther = endsWithText(rest.subarray(0, at), "$");
        if (isOther) return null;
        const at2 = at + 2;
        if (at2 < rest.length && isAsciiDigit(rest[at2])) return null;
        const replacement = expandReplacement(rest.subarray(0, at), matched);
        if (replacement === null) return null;
        replaced.add(replacement.bytes());
        replaced.push(byte);
        rest = rest.subarray(at + 2);
      }
    }
    const buf = expandReplacement(rest, matched);
    if (buf === null) return null;
    replaced.add(buf.bytes());
    isDone = !pattern.isGlobal;
  }
  return replaced;
}

export function parseMatcher(source: Bytes, flags: Bytes): Matcher | null {
  const pattern = parseCharacterPattern(source, flags);
  if (pattern !== null) return { kind: MatcherKind.Characters, value: pattern };
  if (flags.length !== 0) return null;
  if (isText(source, "\\s+")) return { kind: MatcherKind.Blanks };
  const literal = (source: Bytes): Pinned<Rc<Bytes, Bytes>> | null => {
    const pattern = parsePattern(source, NOTHING);
    return pattern !== null ? pattern.literal : null;
  };
  const rest = stripPrefix(source, "^");
  if (rest !== null) {
    const rc = literal(rest);
    return rc !== null ? { kind: MatcherKind.Start, value: rc } : null;
  }
  const suffix = stripSuffix(source, "$");
  if (suffix === null) return null;
  const rc = literal(suffix);
  return rc !== null ? { kind: MatcherKind.End, value: rc } : null;
}

export function isMatch(text: Bytes, matcher: Matcher): boolean | null {
  switch (matcher.kind) {
    case MatcherKind.Start: {
      const literal = matcher.value;
      return startsWith(text, literal.it.value);
    }
    case MatcherKind.End: {
      const literal = matcher.value;
      return endsWith(text, literal.it.value);
    }
    case MatcherKind.Blanks:
      return isAscii(text) ? text.some(x => isBlank(x)) : null;
    case MatcherKind.Characters: {
      const pattern = matcher.value;
      if (pattern.isGlobal) return null;
      const it = matcher.value;
      return text.some(x => indexOfChar(it.characters.it.value, x) !== null);
    }
  }
}

export function splitAtBlanks(text: Bytes): Pinned<Vec<ValuesValue>> | null {
  if (text.length === 0 || !isAscii(text)) return null;
  const parts = pinned(new Vec<ValuesValue>());
  let rest = text;
  for (;;) {
    const at = positionFrom(0, rest.length, i => isBlank(rest[i]));
    if (at === null) break;
    parts.push(valueString(rest.subarray(0, at)));
    rest = trimStart(rest.subarray(at));
  }
  parts.push(valueString(rest));
  return parts;
}

export function findMatches(text: Bytes, literal: Bytes, isGlobal: boolean): Vec<usize> {
  const found = pinned(new Vec<usize>());
  let from: usize = 0;
  while (literal.length !== 0) {
    const at = indexOf(text.subarray(from), literal);
    if (at === null) break;
    found.push(from + at);
    from += at + literal.length;
    if (!isGlobal) break;
  }
  return found.moved();
}

export function expandReplacement(replacement: Bytes, matched: Bytes): Pinned<Buf> | null {
  const expanded = pinned(new Buf(replacement.length));
  let rest = replacement;
  for (;;) {
    const at = indexOfCharUsize(rest, ch("$"));
    if (at === null) break;
    expanded.add(rest.subarray(0, at));
    const at2 = at + 1;
    if (at2 < rest.length && rest[at2] === ch("$")) {
      expanded.push(ch("$"));
    } else if (at2 < rest.length && rest[at2] === ch("&")) {
      expanded.add(matched);
    } else {
      if (
        at2 < rest.length &&
        (rest[at2] === ch("`") || rest[at2] === ch("'") || rest[at2] === ch("<") || (rest[at2] >= ch("0") && rest[at2] <= ch("9")))
      )
        return null;
      expanded.push(ch("$"));
      rest = rest.subarray(at + 1);
      continue;
    }
    rest = rest.subarray(at + 2);
  }
  expanded.add(rest);
  return expanded;
}

export function split(text: Bytes, separator: Bytes): Pinned<Vec<ValuesValue>> | null {
  if (separator.length === 0) {
    if (!isAscii(text)) return null;
    const count = Math.trunc((text.length + 1 - 1) / 1);
    const all = pinned(new Vec<Bytes>());
    all.reserve(count);
    for (let i = 0; i < count; i++) {
      all.push(text.subarray(i * 1, Math.min(i * 1 + 1, text.length)));
    }
    const bytess: Lasting<Bytes[]> | null = all.all();
    if (bytess === null) return null;
    return mappedList<Bytes, ValuesValue>(bytess, item => valueString(item));
  }
  const parts = pinned(new Vec<ValuesValue>());
  let from: usize = 0;
  for (const at of findMatches(text, separator, true).all()) {
    parts.push(valueString(text.subarray(from, at)));
    from = at + separator.length;
  }
  parts.push(valueString(text.subarray(from)));
  return parts;
}

function clamp(index: ValuesValue | null, length: usize, default_: usize, countsFromEnd: boolean): usize | null {
  if (index === null || (index !== null && index.kind === ValuesValueKind.Undefined)) return default_;
  const indexNumber = valueAsNumber(index);
  if (indexNumber === null) return null;
  const number = !rawEquals(indexNumber, indexNumber) ? 0 : Math.trunc(+indexNumber);
  const number2: number = number < 0 && countsFromEnd ? number + length : number;
  return usizeOfFloat(numberClamp(+number2, +0, +length));
}

export function callMethod(text: Pinned<Rc<Bytes, Bytes>>, name: Bytes, args: Lasting<ValuesValue[]>): ValuesValue | null {
  const isAscii2 = isAscii(text.it.value);
  const first = args.length > 0 ? args[0] : null;
  const textOfFirst = (): Pinned<Rc<Bytes, Bytes>> | null => (first !== null ? valueAsString(first) : null);
  let given: Pinned<Rc<Bytes, Bytes>>;
  if (isText(name, "toString") || isText(name, "valueOf")) {
    given = Rc.another(text.it);
  } else if (isText(name, "concat")) {
    const joined = pinned(Buf.of(text.it.value));
    for (const arg of args) {
      const text = valueToText(arg);
      if (text === null) return null;
      joined.add(text.it.value);
    }
    if (!isAscii(joined.bytes())) return null;
    given = Rc.of<Bytes, Bytes>(joined.bytes());
  } else if (isText(name, "toUpperCase") && isAscii2) {
    const buffer = pinned(mappedBytes(text.it.value, upper));
    given = Rc.of<Bytes, Bytes>(buffer.bytes());
  } else if (isText(name, "toLowerCase") && isAscii2) {
    const buffer = pinned(mappedBytes(text.it.value, lower));
    given = Rc.of<Bytes, Bytes>(buffer.bytes());
  } else if (isText(name, "trim") && isAscii2) {
    given = Rc.of<Bytes, Bytes>(kept(trimStart(trimEnd(text.it.value))));
  } else if ((isText(name, "trimStart") || isText(name, "trimLeft")) && isAscii2) {
    given = Rc.of<Bytes, Bytes>(kept(trimStart(text.it.value)));
  } else if ((isText(name, "trimEnd") || isText(name, "trimRight")) && isAscii2) {
    given = Rc.of<Bytes, Bytes>(kept(trimEnd(text.it.value)));
  } else if (isText(name, "slice") && isAscii2) {
    const start = clamp(first, text.it.value.length, 0, true);
    if (start === null) return null;
    const end = clamp(1 < args.length ? args[1] : null, text.it.value.length, text.it.value.length, true);
    if (end === null) return null;
    given = Rc.of<Bytes, Bytes>(kept(text.it.value.subarray(start, Math.max(end, start))));
  } else if (isText(name, "substring") && isAscii2) {
    const start = clamp(first, text.it.value.length, 0, false);
    if (start === null) return null;
    const end = clamp(1 < args.length ? args[1] : null, text.it.value.length, text.it.value.length, false);
    if (end === null) return null;
    given = Rc.of<Bytes, Bytes>(kept(text.it.value.subarray(Math.min(start, end), Math.max(start, end))));
  } else if (isText(name, "substr") && isAscii2) {
    const start = clamp(first, text.it.value.length, 0, true);
    if (start === null) return null;
    const length = clamp(1 < args.length ? args[1] : null, text.it.value.length - start, text.it.value.length - start, false);
    if (length === null) return null;
    given = Rc.of<Bytes, Bytes>(kept(text.it.value.subarray(start, start + length)));
  } else if (isText(name, "charAt") && isAscii2) {
    const index = first !== null ? valueAsNumber(first) : 0;
    if (index === null) return null;
    let x: u8 | null | undefined;
    if (index >= 0 && numberFract(+index) === 0) {
      const at = usizeOfFloat(index);
      x = at < text.it.value.length ? text.it.value[at] : null;
    } else {
      x = undefined;
    }
    if (x === undefined) return null;
    const byte = x;
    given = Rc.of<Bytes, Bytes>(kept(byte !== null ? oneByte(byte) : OF_TEXT_TABLE));
  } else if (isText(name, "repeat") && isAscii2) {
    if (first === null) return null;
    const count = valueAsNumber(first);
    if (count === null) return null;
    const isCount = count >= 0 && numberFract(+count) === 0 && count < 1024;
    if (!isCount) return null;
    const buffer = pinned(repeat(text.it.value, usizeOfFloat(count)));
    given = Rc.of<Bytes, Bytes>(buffer.bytes());
  } else {
    if (isText(name, "indexOf") && isAscii2 && args.length === 1) {
      const rc = textOfFirst();
      if (rc === null) return null;
      const at = find(text.it.value, rc.it.value);
      return { kind: ValuesValueKind.Number, value: at !== null ? (at as number) : -1 };
    }
    if (isText(name, "includes") && isAscii2 && args.length === 1) {
      const rc = textOfFirst();
      if (rc === null) return null;
      return { kind: ValuesValueKind.Boolean, value: find(text.it.value, rc.it.value) !== null };
    }
    if (isText(name, "startsWith") && isAscii2 && args.length === 1) {
      const rc = textOfFirst();
      if (rc === null) return null;
      return { kind: ValuesValueKind.Boolean, value: startsWith(text.it.value, rc.it.value) };
    }
    if (isText(name, "endsWith") && isAscii2 && args.length === 1) {
      const rc = textOfFirst();
      if (rc === null) return null;
      return { kind: ValuesValueKind.Boolean, value: endsWith(text.it.value, rc.it.value) };
    }
    return null;
  }
  return { kind: ValuesValueKind.String, value: given };
}

function find(text: Bytes, searched: Bytes): usize | null {
  "use inline";
  if (searched.length === 0) return 0;
  return indexOf(text, searched);
}

function isBlank(byte: u8): boolean {
  "use inline";
  switch (byte) {
    case 32:
    case 9:
    case 10:
    case 13:
    case 11:
    case 12:
      return true;
    default:
      return false;
  }
}

function trimStart(text: Bytes): Bytes {
  const start = positionFrom(0, text.length, i => !isBlank(text[i]));
  return text.subarray(start ?? text.length);
}

function trimEnd(text: Bytes): Bytes {
  const last = lastPositionFrom(0, text.length, i => !isBlank(text[i]));
  return text.subarray(0, last !== null ? last + 1 : 0);
}
