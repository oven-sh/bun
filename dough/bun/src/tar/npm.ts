"use on demand";
import { charIn, chars, listed, stripPrefixBytes, utf8Of } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isAsciiDigit, isSame, isText, startsWith } from "../../rust/bytes.ts";
import { isAsciiCode, saturatingAddUsize, stripPrefixOfText } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { saturatingAddU64, unsignedAbsI64 } from "../../rust/integers.ts";
import { either } from "../../rust/lists.ts";
import { lenUtf8Char } from "../../rust/rare.ts";
import { isWhitespaceChar, withoutLeadingThat } from "../../rust/texts.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { ch, i64, int, latin1, letters, u64, wrapU64 } from "dough";
import { sliceToNul } from "../bun-core/index.ts";
import { contains, containsChar, indexOfAny, split, splitOnceChar } from "../bun-core/string/immutable.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { type Utf8Chunk, Utf8Chunks } from "../model/core/str/lossy.ts";
import { unsignedSum } from "../model/tar/header.ts";
import { startsWithId } from "./gzip.ts";
import {
  BLOCK_SIZE,
  CHECKSUM,
  DEVMAJOR,
  DEVMINOR,
  GID,
  MODE,
  MTIME,
  PREFIX,
  SIZE,
  UID,
  USTAR_MAGIC,
  isOctal,
  linkname,
  magic,
  name,
  typeflag as tarHeaderTypeflag,
} from "./header.ts";
import { parseDecimal, parseField } from "./num.ts";

const CLASSIFY_TABLE: Lasting<[usize, usize][]> = [MODE, UID, GID, MTIME];
const CLASSIFY_TABLE_2: Lasting<[usize, usize][]> = [DEVMAJOR, DEVMINOR];
const ATIME: [usize, usize] = [476, 488];
const CTIME: [usize, usize] = [488, 500];
const CLASSIFY_TABLE_3: Lasting<[usize, usize][]> = [ATIME, CTIME];
const ZSTD_MAGIC_TABLE: Bytes = listed([40, 181, 47, 253]);

/** npm ignores an extension header with a longer body. */
export const BODY_LIMIT: i64 = 0x100000n; // 0x400n * 0x400n

/** `Z_DEFAULT_CHUNK` of `node:zlib`. */
export const INFLATED_AT_ONCE: usize = 16 * 0x400;

/** npm takes a block for a zero block whatever is in its checksum field, short of a number. */
const EMPTY_SUM: i64 = 0x100n; // 8n * 32

const ZSTD_MAGIC: Bytes = ZSTD_MAGIC_TABLE;
const OCTAL_DIGITS: Bytes = bytesOf("01234567");

const MAX_SAFE_INTEGER: u64 = 0x1fffffffffffffn; // (1n << 53) - 1n

/** With a NUL here the prefix is over, and two times follow. */
const SHORT_PREFIX_END: usize = PREFIX[0] + 130;

/** npm drops a header that has a base-256 number it cannot hold. */
function numberParses(field: Bytes): boolean {
  if (field.length > 0 && (field[0] === 128 || field[0] === 255)) return unsignedAbsI64(parseField(field)) <= MAX_SAFE_INTEGER;
  if (field.length > 0) {
    const first = field[0];
    return (first & 128) === 0;
  }
  return true;
}

/** npm removes `/\0.* /`, which stops at the end of a line. */
export function endsAtNul(text: Bytes): boolean {
  const from = sliceToNul(text).length;
  const rest = from <= text.length ? cut(text, from) : NOTHING;
  return indexOfAny(rest, letters("\n\r")) === null && !contains(rest, letters("\xe2\x80\xa8")) && !contains(rest, letters("\xe2\x80\xa9"));
}

/** By what npm tells that a package is compressed. */
export function looksCompressed(first: Bytes): boolean {
  "use inline";
  return startsWithId(first) || startsWith(first, ZSTD_MAGIC);
}

/** npm may skip a file that an extension header gives such a link target. */
export function mayPointOutside(target: Bytes): boolean {
  return contains(target, letters(".."));
}

/** The types that an extension header applies to. */
export function takesExtensions(typeflag: u8): boolean {
  "use inline";
  switch (typeflag) {
    case 0:
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 68:
      return true;
    default:
      return false;
  }
}

/** Whether npm is sure to pass over a block whose checksum `header::checksumOk` has refused. */
export function ignoresDamaged(h: Bytes): boolean {
  // npm reads on into the type and the link name.
  const field = cut(h, CHECKSUM[0], CHECKSUM[1] + 4);
  const number = field.length > 0 && field[0] === 128 ? 0 : indexOfAny(field, OCTAL_DIGITS);
  const sum = unsignedSum(h);
  return sum !== EMPTY_SUM && (number === null || parseField(number <= field.length ? cut(field, number) : NOTHING) !== sum);
}

export const enum Header {
  Plain,
  /** npm passes over it, and looks for the next header in its body. */
  Ignored,
  /** As `Header.Ignored`, for want of a target. Go writes this for one with no ASCII in it. */
  LinkWithoutTarget,
  /** Has a link name, as tar-stream writes in front of a link. `Header.Ignored` to npm 10.9.2 and older. */
  PaxOfLink,
  Ambiguous,
}

/** `named`: an extension header has given the path. */
export function classify(h: Bytes, named: boolean): Header {
  const typeflag = tarHeaderTypeflag(h);
  const size = cut(h, SIZE[0], SIZE[1]);
  const checksum = cut(h, CHECKSUM[0], CHECKSUM[1]);
  const ustar = isSame(magic(h), USTAR_MAGIC);
  const shortPrefix = h[SHORT_PREFIX_END] === 0;
  const prefix = !ustar ? OF_TEXT_TABLE : ustar && shortPrefix ? cut(h, PREFIX[0], SHORT_PREFIX_END) : cut(h, PREFIX[0], PREFIX[1]);
  const hasName = sliceToNul(name(h)).length !== 0;
  const hasLink = sliceToNul(linkname(h)).length !== 0;
  const hasPrefix = sliceToNul(prefix).length !== 0;
  let holds: boolean =
    typeflag !== ch("N") &&
    checksum.length > 0 &&
    (checksum[checksum.length - 1] === 32 || checksum[checksum.length - 1] === 0) &&
    isOctal(checksum) &&
    indexOfAny(checksum, OCTAL_DIGITS) !== null &&
    (isOctal(size) || (size.length > 0 && size[0] === 128 && numberParses(size)));
  if (holds) {
    const all: Lasting<Bytes[]> = [name(h), linkname(h), prefix];
    holds = all.every(x => endsAtNul(x));
  }
  const readsAlike = holds && (hasPrefix ? hasName || typeflag === ch("5") : shortPrefix || !ustar);
  if (!readsAlike) return Header.Ambiguous;
  const parses = (fields: Lasting<[usize, usize][]>): boolean => {
    const field = ([from, to]: [usize, usize]): Bytes => {
      return from <= to && to <= 512 ? cut(h, from, to) : NOTHING;
    };
    return fields.every(x => numberParses(field(x)));
  };
  const accepted =
    parseField(checksum) === unsignedSum(h) &&
    parses(CLASSIFY_TABLE) &&
    (!ustar || parses(CLASSIFY_TABLE_2)) &&
    (!ustar || !shortPrefix || parses(CLASSIFY_TABLE_3)) &&
    (hasName || hasPrefix || (named && takesExtensions(typeflag)));
  if (!accepted) return Header.Ignored;
  if ((typeflag === ch("1") || typeflag === ch("2")) && !hasLink) return Header.LinkWithoutTarget;
  if (typeflag === ch("1") || typeflag === ch("2") || !hasLink) return Header.Plain;
  if (typeflag === ch("x")) return Header.PaxOfLink;
  if (typeflag === ch("g")) return Header.Ambiguous;
  return Header.Ignored;
}

export class Pax implements Value {
  constructor(
    readonly path: Bytes | null,
    readonly size: i64 | null,
    /** Other number fields of a header. */
    readonly replacesNumbers: boolean,
    /** See `mayPointOutside`. */
    readonly linkMayPointOutside: boolean,
  ) {}

  withReplacesNumbers(value: boolean): Pax {
    "use inline";
    return new Pax(this.path, this.size, /* replacesNumbers */ value, this.linkMayPointOutside);
  }

  withLinkMayPointOutside(value: boolean): Pax {
    "use inline";
    return new Pax(this.path, this.size, this.replacesNumbers, /* linkMayPointOutside */ value);
  }

  withSize(value: i64 | null): Pax {
    "use inline";
    return new Pax(this.path, /* size */ value, this.replacesNumbers, this.linkMayPointOutside);
  }

  withPath(value: Bytes | null): Pax {
    "use inline";
    return new Pax(/* path */ value, this.size, this.replacesNumbers, this.linkMayPointOutside);
  }

  static default(): Pax {
    return new Pax(/* path */ null, /* size */ null, /* replacesNumbers */ false, /* linkMayPointOutside */ false);
  }
}

/** npm decodes a body in the pieces it arrives in. Only the first block is sure to be one piece. */
function mayBeCut(text: Bytes, offset: usize): boolean {
  "use inline";
  const whole = Math.max(BLOCK_SIZE - offset, 0);
  return whole <= text.length && !isAscii(cut(text, whole));
}

/** Whether a piece ends within a character of `text`, which is at `position` in an archive that npm has all of. */
export function isCut(text: Bytes, position: u64): boolean {
  const toNext: u64 = wrapU64(0n - position) % u64(INFLATED_AT_ONCE);
  // A character starts at most three bytes before its last one.
  const from = int(toNext);
  const end = text.length;
  let found: boolean = false;
  for (let item = from; item < end; item += INFLATED_AT_ONCE) {
    const f = (at: usize): Utf8Chunk | null => {
      const from2 = Math.max(at - 3, 0);
      const to = at + 1;
      if (!(from2 <= to && to <= text.length)) return null;
      const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(cut(text, from2, to));
      let sum: Utf8Chunk | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) sum = next;
      return sum;
    };
    const last = f(item);
    if (last === null) continue;
    const invalid = last.invalid;
    if (
      invalid.length === 0
        ? !chars(latin1(last.valid).slice(-4))
            .slice(-1)
            .some(c => isAsciiCode(c))
        : invalid.length > 1
    ) {
      found = true;
      break;
    }
  }
  return found;
}

/** `parseInt(line, 10)`, if that is a length. */
function parseInt(line: Bytes): i64 | null {
  const isSpace = (c: u32): boolean => (isWhitespaceChar(c) && c !== 133) || c === 65279;
  const utf8Chunks = new Utf8Chunks(line).next();
  if (utf8Chunks === null) return null;
  const text = withoutLeadingThat(latin1(utf8Chunks.valid), isSpace);
  const digits = bytesOf(stripPrefixOfText(text, utf8Of(ch("+"))) ?? text);
  if (digits.length === 0) return null;
  return isAsciiDigit(digits[0]) ? parseDecimal(digits) : null;
}

/** npm takes each line for a record. `null` for a path or a size that there is no telling what it makes of. */
export function readPax(body: Bytes, position: u64): Pax | null {
  let pax = Pax.default();
  let offset: usize = 0;
  const iterator = split(body, letters("\n"));
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const lineMayBeCut = mayBeCut(line, offset);
    const isCut2 = lineMayBeCut && isCut(line, saturatingAddU64(position, u64(offset)));
    offset = saturatingAddUsize(saturatingAddUsize(offset, line.length), 1);
    const iterator2: Pinned<Utf8Chunks> = new Utf8Chunks(line);
    let sum: usize = 0;
    for (let chunk = iterator2.next(); chunk !== null; chunk = iterator2.next()) {
      const parts: [string, string] = chunk.invalid.length === 0 ? [latin1(chunk.valid), ""] : [latin1(chunk.valid), "\xef\xbf\xbd"];
      for (const item of [parts[0], parts[1]] as const) sum += item.length;
    }
    const whole = i64(saturatingAddUsize(sum, 1));
    const claimed = parseInt(line);
    if (claimed === null) continue;
    // A character that is cut takes more bytes.
    if (claimed < whole || (claimed > whole && !lineMayBeCut)) continue;
    const length = bytesOf(String(claimed));
    // The key starts as many characters in as the length and a space take, whatever they are.
    let record = line;
    const end = length.length + 1;
    for (let i = 0; i < end; i++) {
      const chunk = new Utf8Chunks(record).next();
      if (chunk === null) break;
      const text = latin1(chunk.valid);
      let first: u32 | null = null;
      for (let next: usize = 0; next < text.length;) {
        const char = charIn(text, next);
        next = next + char[1];
        first = char[0];
        break;
      }
      const skip = first !== null ? lenUtf8Char(first) : chunk.invalid.length;
      record = skip <= record.length ? cut(record, skip) : NOTHING;
    }
    const [key, target] = splitOnceChar(record, ch("=")) ?? [record, NOTHING];
    if (!(isText(key, "path") || isText(key, "size"))) {
      if (isText(key, "uid") || isText(key, "gid") || isText(key, "mtime") || isText(key, "atime") || isText(key, "ctime")) {
        pax = pax.withReplacesNumbers(true);
        continue;
      }
      if (isText(key, "linkpath")) {
        const more = mayPointOutside(target);
        pax = pax.withLinkMayPointOutside(either(pax.linkMayPointOutside, more));
        continue;
      }
      continue;
    }
    let holds: boolean = claimed > whole || isCut2;
    if (!holds) {
      const rest = stripPrefixBytes(line, length);
      if (rest === null) return null;
      holds = !(rest.length > 0 && rest[0] === ch(" "));
    }
    if (holds || target.length === 0) return null;
    const isNumber = target.every(x => isAsciiDigit(x));
    if (isText(key, "size")) {
      const x = isNumber ? parseDecimal(target) : null;
      if (x === null) return null;
      pax = pax.withSize(x);
    } else {
      if (isNumber || !isUtf8(target) || containsChar(target, 0)) return null;
      pax = pax.withPath(target);
    }
  }
  return pax;
}

// From src/tar/npm.rs:
// Where npm's tar reader would take a package for something else than [`crate::Reader`] does.
// https://github.com/isaacs/node-tar/tree/v7.5.19/src
