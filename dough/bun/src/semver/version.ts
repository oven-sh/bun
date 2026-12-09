"use on demand";
import { stripPrefix, utf8Of } from "../../rust/buf.ts";
import { type Bytes, cut, isAsciiAlphanumeric, isAsciiBlank, isAsciiDigit, isAsciiLetter } from "../../rust/bytes.ts";
import { Ref, orNull, orderOf } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, int, letters, load32, load64, store32, store64, u64, wrapU64 } from "dough";
import { trim } from "../bun-alloc/index.ts";
import { ThrownParseIntError, parseUnsigned } from "../bun-core/fmt.ts";
import { ENABLE_ANSI_COLORS_STDOUT } from "../bun-core/output.ts";
import { WHITESPACE_CHARS, order, split } from "../bun-core/string/immutable.ts";
import { idEq, u64Gt, u64Lt, u64Ne, u64TryFromWide } from "../common/answers.ts";
import type { StringBuilder } from "../install/lockfile.ts";
import { ExternalString, STRING_EMPTY, type SemverStringString, SlicedString, loadExternalString, stringInit } from "./index.ts";
import { Wildcard } from "./semver-query.ts";

function loadTag(from: Bytes, at: usize): Tag {
  return new Tag(loadExternalString(from, at), loadExternalString(from, at + 16));
}

export function loadVersionType(from: Bytes, at: usize): VersionType<u32> {
  return new VersionType<u32>(
    /* major */ load32(from, at),
    /* minor */ load32(from, at + 4),
    /* patch */ load32(from, at + 8),
    loadTag(from, at + 16),
  );
}

export function loadVersionTypeU64(from: Bytes, at: usize): VersionType<u64> {
  return new VersionType<u64>(
    /* major */ load64(from, at),
    /* minor */ load64(from, at + 8),
    /* patch */ load64(from, at + 16),
    loadTag(from, at + 24),
  );
}

function u64MAX(): u64 {
  return MAX;
}

function u64ZERO(): u64 {
  return ZERO;
}

export const ZERO: u64 = 0n;
const MAX: u64 = 0xffffffffffffffffn;

function parseAscii(s: Bytes): u64 | null {
  "use inline";
  // None for empty, any non-[0-9] byte, or overflow. Callers rely on
  // the non-digit None case for pre-release identifier ordering
  // (semver identifiers are `[0-9A-Za-z-]+`, so `_` never appears).
  return orNull(() => parseUnsigned<u64>(s, 10, u64TryFromWide), ThrownParseIntError);
}

export class VersionType<T_> implements Value {
  constructor(
    readonly major: T_,
    readonly minor: T_,
    readonly patch: T_,
    readonly tag: Tag,
  ) {}

  withTag(value: Tag): VersionType<T_> {
    "use inline";
    return new VersionType<T_>(this.major, this.minor, this.patch, /* tag */ value);
  }

  withMinor(this: VersionType<u64>, value: u64): VersionType<u64> {
    "use inline";
    return new VersionType<u64>(this.major, /* minor */ value, this.patch, this.tag);
  }

  withPatch(this: VersionType<u64>, value: u64): VersionType<u64> {
    "use inline";
    return new VersionType<u64>(this.major, this.minor, /* patch */ value, this.tag);
  }

  clone(): VersionType<T_> {
    return new VersionType<T_>(this.major, this.minor, this.patch, this.tag);
  }

  store(this: VersionType<u32>, to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.major) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.minor) >>> 0);
    store32(to, at + 8, (load32(to, at + 8) | this.patch) >>> 0);
    this.tag.store(to, at + 16);
  }

  storeU64(this: VersionType<u64>, to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | this.major);
    store64(to, at + 8, load64(to, at + 8) | this.minor);
    store64(to, at + 16, load64(to, at + 16) | this.patch);
    this.tag.store(to, at + 24);
  }

  static default(): VersionType<u64> {
    return new VersionType<u64>(/* major */ u64ZERO(), /* minor */ u64ZERO(), /* patch */ u64ZERO(), Tag.default());
  }

  migrate(this: VersionType<u32>): VersionType<u64> {
    return new VersionType<u64>(u64(this.major), u64(this.minor), u64(this.patch), new Tag(this.tag.pre, this.tag.build));
  }

  /**
   * node-semver's `semver.coerce(text)`: returns the first thing in `text` that looks like a
   * version, up to its third number. Returns `null` where node-semver returns `null`: nothing
   * looks like a version, or one of the numbers has a leading zero or is above
   * `Number.MAX_SAFE_INTEGER`.
   */
  static coerce(text: Bytes): VersionType<u64> | null {
    let rest = text;
    for (;;) {
      // A number starts where the previous character isn't a digit. A number that's too long
      // is skipped.
      let count = 0;
      for (const item of rest) {
        if (isAsciiDigit(item)) break;
        count++;
      }
      const from = cut(rest, count);
      const at = digits(from);
      const major = cut(from, 0, at);
      const after = cut(from, at);
      if (major.length === 0) return null;
      if (major.length > LONGEST) {
        rest = after;
        continue;
      }
      const minor = part(after);
      const patch = minor !== null ? part(minor[1]) : null;
      const majorNumber = coerceNumber(major);
      if (majorNumber === null) return null;
      const x = minor !== null ? coerceNumber(minor[0]) : 0n;
      if (x === null) return null;
      const x2 = patch !== null ? coerceNumber(patch[0]) : 0n;
      if (x2 === null) return null;
      return new VersionType<u64>(majorNumber, /* minor */ x, /* patch */ x2, Tag.default());
    }
  }

  isZero(this: VersionType<u64>): boolean {
    return idEq(this.patch, u64ZERO()) && idEq(this.minor, u64ZERO()) && idEq(this.major, u64ZERO());
  }

  /**
   * Parses one complete version and nothing else, apart from surrounding whitespace. Rejects
   * ranges, wildcards, missing parts and trailing bytes.
   */
  static parseExact(slicedString: SlicedString): VersionType<u64> | null {
    const trimmed = trim(slicedString.slice, WHITESPACE_CHARS);
    const parsed = pinned(versionTypeParse(slicedString.sub(trimmed)));
    return parsed.valid && parsed.wildcard === Wildcard.None && parsed.len === trimmed.length ? parsed.version.min() : null;
  }

  /**
   * Copies the tag strings into `buf` at `*offset` (advancing it); the
   * returned version's strings are offsets into the whole of `buf`.
   */
  cloneInto(slice: Bytes, buf: Bytes, offset: Ref<usize>): VersionType<T_> {
    return new VersionType<T_>(this.major, this.minor, this.patch, this.tag.cloneInto(slice, buf, offset));
  }

  fmt(this: VersionType<u64>, input: Bytes): VersionFormatterU64 {
    return new VersionFormatterU64(this, input);
  }

  diffFmt(this: VersionType<u64>, other: VersionType<u64>, thisBuf: Bytes, otherBuf: Bytes): DiffFormatter {
    return new DiffFormatter(/* version */ this, thisBuf, other, otherBuf);
  }

  static whichVersionIsDifferent(left: VersionType<u64>, right: VersionType<u64>, leftBuf: Bytes, rightBuf: Bytes): ChangedVersion | null {
    if (u64Ne(left.major, right.major)) return ChangedVersion.Major;
    if (u64Ne(left.minor, right.minor)) return ChangedVersion.Minor;
    if (u64Ne(left.patch, right.patch)) return ChangedVersion.Patch;
    if (left.tag.hasPre() !== right.tag.hasPre()) return ChangedVersion.Pre;
    if (!left.tag.hasPre() && !right.tag.hasPre()) return null;
    if (left.tag.orderPre(right.tag, leftBuf, rightBuf) !== 0) return ChangedVersion.Pre;
    if (left.tag.hasBuild() !== right.tag.hasBuild()) return ChangedVersion.Build;
    if (!left.tag.hasBuild() && !right.tag.hasBuild()) return null;
    if (left.tag.build.order(right.tag.build, leftBuf, rightBuf) !== 0) return ChangedVersion.Build;
    return null;
  }

  append(buf: Bytes, builder: Pinned<StringBuilder>): VersionType<T_> {
    let that: VersionType<T_> = this;
    if (this.tag.hasPre() && !this.tag.pre.isInline()) {
      const next = builder.append<ExternalString, typeof ExternalString>(this.tag.pre.slice(buf), ExternalString);
      that = that.withTag(that.tag.withPre(next));
    }
    if (this.tag.hasBuild() && !this.tag.build.isInline()) {
      const next = builder.append<ExternalString, typeof ExternalString>(this.tag.build.slice(buf), ExternalString);
      that = that.withTag(that.tag.withBuild(next));
    }
    return that;
  }

  eql(this: VersionType<u64>, rhs: VersionType<u64>): boolean {
    return idEq(this.major, rhs.major) && idEq(this.minor, rhs.minor) && idEq(this.patch, rhs.patch) && rhs.tag.eql(this.tag);
  }

  static orderWithoutTag(lhs: VersionType<u64>, rhs: VersionType<u64>): int {
    if (u64Lt(lhs.major, rhs.major)) return -1;
    if (u64Gt(lhs.major, rhs.major)) return 1;
    if (u64Lt(lhs.minor, rhs.minor)) return -1;
    if (u64Gt(lhs.minor, rhs.minor)) return 1;
    if (u64Lt(lhs.patch, rhs.patch)) return -1;
    if (u64Gt(lhs.patch, rhs.patch)) return 1;
    if (lhs.tag.hasPre()) {
      if (!rhs.tag.hasPre()) return -1;
    } else if (rhs.tag.hasPre()) {
      return 1;
    }
    return 0;
  }

  order(this: VersionType<u64>, rhs: VersionType<u64>, lhsBuf: Bytes, rhsBuf: Bytes): int {
    "use inline";
    const orderWithoutTag = VersionType.orderWithoutTag(this, rhs);
    if (orderWithoutTag !== 0) return orderWithoutTag;
    return this.tag.order(rhs.tag, lhsBuf, rhsBuf);
  }

  orderWithoutBuild(this: VersionType<u64>, rhs: VersionType<u64>, lhsBuf: Bytes, rhsBuf: Bytes): int {
    "use inline";
    const orderWithoutTag = VersionType.orderWithoutTag(this, rhs);
    if (orderWithoutTag !== 0) return orderWithoutTag;
    return this.tag.orderWithoutBuild(rhs.tag, lhsBuf, rhsBuf);
  }
}

/** `MAX_SAFE_COMPONENT_LENGTH` */
const LONGEST: usize = 16;

const MAX_SAFE_INTEGER: u64 = 0x1fffffffffffffn; // (1n << 53) - 1n

function digits(text: Bytes): usize {
  "use inline";
  let count = 0;
  for (const item of text) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  return count;
}

/**
 * Matches `(?:\.(\d{1,16}))?` followed by a non-digit. Returns the digits and the text
 * after them.
 */
function part(text: Bytes): [Bytes, Bytes] | null {
  const text2 = stripPrefix(text, ".");
  if (text2 === null) return null;
  const length = digits(text2);
  return length >= 1 && length <= LONGEST ? [cut(text2, 0, length), cut(text2, length)] : null;
}

function coerceNumber(digits: Bytes): u64 | null {
  if (digits.length >= 2 && digits[0] === ch("0")) return null;
  const ascii = parseAscii(digits);
  return ascii !== null && ascii <= MAX_SAFE_INTEGER ? ascii : null;
}

export function versionTypeParseUtf8(slice: Bytes): ParseResult {
  return versionTypeParse(new SlicedString(slice, slice));
}

/**
 * Modified version of pnpm's `whichVersionIsPinned`
 * https://github.com/pnpm/pnpm/blob/bc0618cf192a9cafd0ab171a3673e23ed0869bbd/packages/which-version-is-pinned/src/index.ts#L9
 *
 * Differences:
 * - It's not used for workspaces
 * - `npm:` is assumed already removed from aliased versions
 * - Invalid input is considered major pinned (important because these strings are coming
 *    from package.json)
 *
 * The goal of this function is to avoid a complete parse of semver that's unused
 */
export function versionTypeWhichVersionIsPinned(input: Bytes): PinnedVersion {
  const version = trim(input, WHITESPACE_CHARS);
  let i: usize;
  let pinned: PinnedVersion;
  block: {
    const end = version.length;
    for (let j = 0; j < end; j++) {
      // vertical tab
      // form feed
      const c = version[j];
      switch (c) {
        case ch(" "):
        case 9:
        case 10:
        case 13:
        case 11:
        case 12:
        case ch("v"):
        case ch("="):
          break;
        default:
          // newlines & whitespace
          // version separators
          i = j;
          switch (c) {
            case ch("~"):
            case ch("^"): {
              // minor
              // patch
              i++;
              const end = version.length;
              for (let k = i; k < end; k++) {
                switch (version[k]) {
                  case 32:
                  case 9:
                  case 10:
                  case 13:
                  case 11:
                  case 12:
                    break;
                  default:
                    // `v` and `=` not included.
                    // `~v==1` would update to `^1.1.0` if versions `1.0.0`, `1.0.1`, `1.1.0`, and `2.0.0` are available
                    // note that `~` changes to `^`
                    i = k;
                    if (c === ch("~")) pinned = PinnedVersion.Minor;
                    else pinned = PinnedVersion.Major;
                    break block;
                }
              }
              // entire version after `~` is whitespace. invalid
              return PinnedVersion.Major;
            }
            case ch("0"):
            case ch("1"):
            case ch("2"):
            case ch("3"):
            case ch("4"):
            case ch("5"):
            case ch("6"):
            case ch("7"):
            case ch("8"):
            case ch("9"):
              pinned = PinnedVersion.Patch;
              break block;
            default:
              // could be invalid, could also be valid range syntax (>=, ...)
              // either way, pin major
              // entire semver is whitespace, `v`, and `=`. Invalid
              return PinnedVersion.Major;
          }
      }
    }
    return PinnedVersion.Major;
  }
  // `pinned` is `.major`, `.minor`, or `.patch`. Check for each version core number:
  // - if major is missing, return `if (pinned == .patch) .major else pinned`
  // - if minor is missing, return `if (pinned == .patch) .minor else pinned`
  // - if patch is missing, return `pinned`
  // - if there's whitespace or non-digit characters between core numbers, return `.major`
  // - if the end is reached, return `pinned`
  // major
  if (i >= version.length || !isAsciiDigit(version[i])) return PinnedVersion.Major;
  let d: u8 = version[i];
  while (isAsciiDigit(d)) {
    i++;
    // at this point the semver is valid so we can return pinned if it ends
    if (i >= version.length) {
      if (pinned === PinnedVersion.Patch) return PinnedVersion.Major;
      return pinned;
    }
    d = version[i];
  }
  if (d !== ch(".")) return PinnedVersion.Major;
  i++;
  if (i >= version.length || !isAsciiDigit(version[i])) return PinnedVersion.Major;
  d = version[i];
  while (isAsciiDigit(d)) {
    i++;
    // patch is done and at input end, valid
    if (i >= version.length) {
      if (pinned === PinnedVersion.Patch) return PinnedVersion.Minor;
      return pinned;
    }
    d = version[i];
  }
  if (d !== ch(".")) return PinnedVersion.Major;
  i++;
  if (i >= version.length || !isAsciiDigit(version[i])) return PinnedVersion.Major;
  d = version[i];
  while (isAsciiDigit(d)) {
    i++;
    if (i >= version.length) return pinned;
    d = version[i];
  }
  // Skip remaining valid pre/build tag characters and whitespace.
  // Does not validate whitespace used inside pre/build tags.
  if (!validPreOrBuildTagCharacter(d) || isAsciiBlank(d)) return PinnedVersion.Major;
  i++;
  if (i >= version.length) return pinned;
  d = version[i];
  while (validPreOrBuildTagCharacter(d) && !isAsciiBlank(d)) {
    i++;
    if (i >= version.length) return pinned;
    d = version[i];
  }
  // We've come across a character that is not valid for tags or is whitespace.
  // Trailing whitespace was trimmed so we can assume there's another range
  return PinnedVersion.Major;
}

export function versionTypeIsTaggedVersionOnly(input: Bytes): boolean {
  const version = trim(input, WHITESPACE_CHARS);
  // first needs to be a-z
  if (version.length === 0 || !isAsciiLetter(version[0])) return false;
  const end = version.length;
  for (let i = 1; i < end; i++) if (!isAsciiAlphanumeric(version[i])) return false;
  return true;
}

export function versionTypeParse(slicedString: SlicedString): ParseResult {
  const input = slicedString.slice;
  const result = pinned(ParseResult.default());
  let partI: u8 = 0;
  let lastCharI: usize = 0;
  if (input.length === 0) {
    result.valid = false;
    return result.copy();
  }
  let isDone: boolean = false;
  let i: usize = input.length;
  const end = input.length;
  outer: for (let c = 0; c < end; c++) {
    // vertical tab
    // form feed
    switch (input[c]) {
      case ch(" "):
      case 9:
      case 10:
      case 13:
      case 11:
      case 12:
      case ch("v"):
      case ch("="):
        break;
      default:
        // newlines & whitespace
        // version separators
        i = c;
        break outer;
    }
  }
  if (i === input.length) {
    result.valid = false;
    result.wildcard = Wildcard.Major;
    result.len = i;
    return result.copy();
  }
  let partStartI: usize;
  // two passes :(
  outer: while (i < input.length) {
    if (isDone) break;
    const c = input[i];
    switch (c) {
      case ch(" "):
        isDone = true;
        break outer;
      case ch("|"):
      case ch("^"):
      case ch("#"):
      case ch("&"):
      case ch("%"):
      case ch("!"):
        isDone = true;
        i = Math.max(i - 1, 0);
        break outer;
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
        partStartI = i;
        i++;
        while (i < input.length && isAsciiDigit(input[i])) i++;
        lastCharI = i;
        if (partI < 3) {
          const number = versionTypeParseVersionNumber(cut(input, partStartI, lastCharI));
          if (number === null) {
            result.valid = false;
            // A range ignores a number after a wildcard, so keep reading the token.
            if (result.wildcard === Wildcard.None) {
              result.overflow = true;
              isDone = true;
              break outer;
            }
          }
          if (partI === 0) result.version.major = number;
          else if (partI === 1) result.version.minor = number;
          else result.version.patch = number;
          partI = (partI + 1) & 255;
        }
        // `.` is expected only if there are remaining core version numbers
        if (i < input.length && input[i] === ch(".") && partI !== 3) i++;
        break;
      case ch("."):
        result.valid = false;
        isDone = true;
        break outer;
      case ch("-"):
      case ch("+"): {
        // A tag must follow a version number. A `-` needs two numbers before it, so
        // that `1-2` is left to the range parser, which reads it as `1 - 2`.
        const fewestParts = c === ch("+") ? 1 : 2;
        if (partI < fewestParts && result.wildcard === Wildcard.None) {
          result.valid = false;
          isDone = true;
          break outer;
        }
        partStartI = i;
        const tagResult = Tag.parse(slicedString.sub(cut(input, partStartI)));
        result.version.tag = tagResult.tag;
        i += tagResult.len;
        break outer;
      }
      case ch("x"):
      case ch("*"):
      case ch("X"):
        // `2x` and `1.2x` are not `2.x` and `1.2.x`.
        if (i > 0 && isAsciiDigit(input[i - 1])) result.valid = false;
        i++;
        while (i < input.length) {
          const c = input[i];
          if (!(c === 120 || c === 42 || c === 88)) break;
          i++;
        }
        lastCharI = i;
        if (i < input.length && input[i] === 46) i++;
        if (result.wildcard === Wildcard.None) {
          switch (partI) {
            case 0:
              result.wildcard = Wildcard.Major;
              partI = 1;
              break;
            case 1:
              result.wildcard = Wildcard.Minor;
              partI = 2;
              break;
            case 2:
              result.wildcard = Wildcard.Patch;
              partI = 3;
              break;
          }
        }
        break;
      default:
        // Some weirdo npm packages in the wild have a version like "1.0.0rc.1"
        // npm just expects that to work...even though it has no "-" qualifier.
        if (result.wildcard === Wildcard.None && partI >= 2 && isAsciiLetter(c)) {
          partStartI = i;
          const tagResult = Tag.parseWithPreCount(slicedString.sub(cut(input, partStartI)), 1);
          result.version.tag = tagResult.tag;
          i += tagResult.len;
          isDone = true;
          lastCharI = i;
          break outer;
        }
        lastCharI = 0;
        result.valid = false;
        isDone = true;
        break outer;
    }
  }
  if (result.wildcard === Wildcard.None) {
    switch (partI) {
      case 0:
        // Nothing was read, so a valid `Wildcard.Major` is always a written `x`, `X` or `*`.
        result.valid = false;
        result.wildcard = Wildcard.Major;
        break;
      case 1:
        result.wildcard = Wildcard.Minor;
        break;
      case 2:
        result.wildcard = Wildcard.Patch;
        break;
    }
  }
  result.len = i;
  return result.copy();
}

/** `null` when the number is above `T.MAX`. */
function versionTypeParseVersionNumber(input: Bytes): u64 | null {
  "use inline";
  // Callers slice `input` from the first digit to the first non-digit,
  // so every byte is already `b'0'..=b'9'` and the slice is non-empty.
  return parseAscii(input);
}

function validPreOrBuildTagCharacter(c: u8): boolean {
  switch (c) {
    case 45:
    case 43:
    case 46:
    case 65:
    case 66:
    case 67:
    case 68:
    case 69:
    case 70:
    case 71:
    case 72:
    case 73:
    case 74:
    case 75:
    case 76:
    case 77:
    case 78:
    case 79:
    case 80:
    case 81:
    case 82:
    case 83:
    case 84:
    case 85:
    case 86:
    case 87:
    case 88:
    case 89:
    case 90:
    case 97:
    case 98:
    case 99:
    case 100:
    case 101:
    case 102:
    case 103:
    case 104:
    case 105:
    case 106:
    case 107:
    case 108:
    case 109:
    case 110:
    case 111:
    case 112:
    case 113:
    case 114:
    case 115:
    case 116:
    case 117:
    case 118:
    case 119:
    case 120:
    case 121:
    case 122:
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57:
      return true;
    default:
      return false;
  }
}

export class VersionFormatterU64 implements Value {
  constructor(
    readonly version: VersionType<u64>,
    public input: Bytes,
  ) {}

  fmt(this: Pinned<VersionFormatterU64>, writer: Formatter): true | null {
    const self_ = this.version;
    writer.add(`${self_.major}.${self_.minor}.${self_.patch}`);
    if (self_.tag.hasPre()) {
      const pre = self_.tag.pre.slice(this.input);
      writer.add(`-${asUtf8(pre)}`);
    }
    if (self_.tag.hasBuild()) {
      const build = self_.tag.build.slice(this.input);
      writer.add(`+${asUtf8(build)}`);
    }
    return true;
  }
}

class DiffFormatter implements Value {
  constructor(
    readonly version: VersionType<u64>,
    public buf: Bytes,
    readonly other: VersionType<u64>,
    readonly otherBuf: Bytes,
  ) {}

  fmt(this: Pinned<DiffFormatter>, writer: Formatter): true | null {
    if (!ENABLE_ANSI_COLORS_STDOUT[0]) {
      // print normally if no colors
      const formatter = pinned(new VersionFormatterU64(this.version, this.buf));
      return formatter.fmt(writer);
    }
    const diff = VersionType.whichVersionIsDifferent(this.version, this.other, this.buf, this.otherBuf) ?? ChangedVersion.None;
    switch (diff) {
      case ChangedVersion.Major:
        writer.add(`\u001b[0m\u001b[1m\u001b[31m${this.version.major}.${this.version.minor}.${this.version.patch}`);
        break;
      case ChangedVersion.Minor:
        if (idEq(this.version.major, u64ZERO())) {
          writer.add(`\u001b[2m${this.version.major}.\u001b[0m\u001b[1m\u001b[31m${this.version.minor}.${this.version.patch}`);
        } else {
          writer.add(`\u001b[2m${this.version.major}.\u001b[0m\u001b[1m\u001b[33m${this.version.minor}.${this.version.patch}`);
        }
        break;
      case ChangedVersion.Patch:
        if (idEq(this.version.major, u64ZERO()) && idEq(this.version.minor, u64ZERO())) {
          writer.add(`\u001b[2m${this.version.major}.${this.version.minor}.\u001b[0m\u001b[1m\u001b[31m${this.version.patch}`);
        } else {
          writer.add(`\u001b[2m${this.version.major}.${this.version.minor}.\u001b[0m\u001b[1m\u001b[32m${this.version.patch}`);
        }
        break;
      default:
        writer.add(`\u001b[2m${this.version.major}.${this.version.minor}.${this.version.patch}`);
        break;
    }
    // might be pre or build. loop through all characters, and insert <red> on
    // first diff.
    let setColor: boolean = false;
    if (this.version.tag.hasPre()) {
      if (this.other.tag.hasPre()) {
        const pre = this.version.tag.pre.slice(this.buf);
        const otherPre = this.other.tag.pre.slice(this.otherBuf);
        let first: boolean = true;
        for (let i = 0; i < pre.length; i++) {
          const c = pre[i];
          if (!setColor && !(i < otherPre.length && otherPre[i] === c)) {
            setColor = true;
            writer.add("\u001b[0m\u001b[1m\u001b[31m");
          }
          if (first) {
            first = false;
            writer.add(utf8Of(ch("-")));
          }
          writer.add(utf8Of(c));
        }
      } else {
        writer.add(`\u001b[0m\u001b[1m\u001b[31m-${formatted(f => this.version.tag.pre.fmt(this.buf).fmt(f))}`);
        setColor = true;
      }
    }
    if (this.version.tag.hasBuild()) {
      if (this.other.tag.hasBuild()) {
        const build = this.version.tag.build.slice(this.buf);
        const otherBuild = this.other.tag.build.slice(this.otherBuf);
        let first: boolean = true;
        for (let i = 0; i < build.length; i++) {
          const c = build[i];
          if (!setColor && !(i < otherBuild.length && otherBuild[i] === c)) {
            setColor = true;
            writer.add("\u001b[0m\u001b[1m\u001b[31m");
          }
          if (first) {
            first = false;
            writer.add(utf8Of(ch("+")));
          }
          writer.add(utf8Of(c));
        }
      } else {
        if (!setColor) writer.add("\u001b[0m\u001b[1m\u001b[31m");
        writer.add(`+${formatted(f => this.version.tag.build.fmt(this.buf).fmt(f))}`);
      }
    }
    writer.add("\u001b[0m");
    return true;
  }
}

export const enum ChangedVersion {
  Major,
  Minor,
  Patch,
  Pre,
  Build,
  None,
}

export const enum PinnedVersion {
  Major,
  Minor,
  Patch,
}

export class PartialU64 implements Value {
  constructor(
    public major: u64 | null,
    public minor: u64 | null,
    public patch: u64 | null,
    public tag: Tag,
  ) {}

  copy(): PartialU64 {
    return new PartialU64(this.major, this.minor, this.patch, this.tag);
  }

  static default(): PartialU64 {
    return new PartialU64(/* major */ null, /* minor */ null, /* patch */ null, Tag.default());
  }

  min(this: Pinned<PartialU64>): VersionType<u64> {
    return new VersionType<u64>(this.major ?? u64ZERO(), this.minor ?? u64ZERO(), this.patch ?? u64ZERO(), this.tag);
  }

  max(this: Pinned<PartialU64>): VersionType<u64> {
    return new VersionType<u64>(this.major ?? u64MAX(), this.minor ?? u64MAX(), this.patch ?? u64MAX(), this.tag);
  }
}

export class Tag implements Value {
  constructor(
    readonly pre: ExternalString,
    readonly build: ExternalString,
  ) {}

  withPre(value: ExternalString): Tag {
    "use inline";
    return new Tag(value, this.build);
  }

  withBuild(value: ExternalString): Tag {
    "use inline";
    return new Tag(this.pre, value);
  }

  store(to: Bytes, at: usize): void {
    this.pre.store(to, at);
    this.build.store(to, at + 16);
  }

  static default(): Tag {
    return new Tag(ExternalString.default2(), ExternalString.default2());
  }

  orderPre(rhs: Tag, lhsBuf: Bytes, rhsBuf: Bytes): int {
    const lhsStr = this.pre.slice(lhsBuf);
    const rhsStr = rhs.pre.slice(rhsBuf);
    // 1. split each by '.', iterating through each one looking for integers
    // 2. compare as integers, or if not possible compare as string
    // 3. whichever is greater is the greater one
    //
    // 1.0.0-canary.0.0.0.0.0.0 < 1.0.0-canary.0.0.0.0.0.1
    const lhsItr = split(lhsStr, letters("."));
    const rhsItr = split(rhsStr, letters("."));
    for (;;) {
      const lhsPart = lhsItr.next();
      const rhsPart = rhsItr.next();
      if (lhsPart === null && rhsPart === null) return 0;
      // if right is null, left is greater than.
      if (rhsPart === null) return 1;
      // if left is null, left is less than.
      if (lhsPart === null) return -1;
      const lhsUint = parseAscii(lhsPart);
      const rhsUint = parseAscii(rhsPart);
      // a part that doesn't parse as an integer is greater than a part that does
      // https://github.com/npm/node-semver/blob/816c7b2cbfcb1986958a290f941eddfd0441139e/internal/identifiers.js#L12
      if (lhsUint !== null && rhsUint === null) return -1;
      if (lhsUint === null && rhsUint !== null) return 1;
      if (lhsUint === null && rhsUint === null) {
        // continue to the next part
        const notEqual = order(lhsPart, rhsPart);
        if (notEqual === 0) continue;
        return notEqual;
      }
      const notEqual = orderOf(lhsUint!, rhsUint!);
      if (notEqual === 0) continue;
      return notEqual;
    }
  }

  order(rhs: Tag, lhsBuf: Bytes, rhsBuf: Bytes): int {
    if (!this.pre.isEmpty() && !rhs.pre.isEmpty()) return this.orderPre(rhs, lhsBuf, rhsBuf);
    const preOrder = this.pre.order(rhs.pre, lhsBuf, rhsBuf);
    if (preOrder !== 0) return preOrder;
    return this.build.order(rhs.build, lhsBuf, rhsBuf);
  }

  orderWithoutBuild(rhs: Tag, lhsBuf: Bytes, rhsBuf: Bytes): int {
    if (!this.pre.isEmpty() && !rhs.pre.isEmpty()) return this.orderPre(rhs, lhsBuf, rhsBuf);
    return this.pre.order(rhs.pre, lhsBuf, rhsBuf);
  }

  /**
   * Copies `pre`/`build` into `buf` at `*offset` (advancing it); the
   * returned strings are offsets into the whole of `buf`.
   */
  cloneInto(slice: Bytes, buf: Bytes, offset: Ref<usize>): Tag {
    const s = this.pre;
    let pre: SemverStringString;
    if (s.isInline()) {
      pre = s.value;
    } else {
      const bytes = s.slice(slice);
      const start = offset.value;
      offset.value += bytes.length;
      buf.set(bytes, start);
      pre = stringInit(buf, cut(buf, start, offset.value));
    }
    const s2 = this.build;
    let build: SemverStringString;
    if (s2.isInline()) {
      build = s2.value;
    } else {
      const bytes = s2.slice(slice);
      const start = offset.value;
      offset.value += bytes.length;
      buf.set(bytes, start);
      build = stringInit(buf, cut(buf, start, offset.value));
    }
    return new Tag(new ExternalString(pre, this.pre.hash), new ExternalString(build, this.build.hash));
  }

  hasPre(): boolean {
    return !this.pre.isEmpty();
  }

  hasBuild(): boolean {
    return !this.build.isEmpty();
  }

  eql(rhs: Tag): boolean {
    return this.pre.hash === rhs.pre.hash;
  }

  static parse(slicedString: SlicedString): TagResult {
    return Tag.parseWithPreCount(slicedString, 0);
  }

  static parseWithPreCount(slicedString: SlicedString, initialPreCount: u32): TagResult {
    const input = slicedString.slice;
    let buildCount: u32 = 0;
    let preCount: u32 = initialPreCount;
    outer: for (const c of input) {
      switch (c) {
        case ch(" "):
          break outer;
        case ch("+"):
          buildCount = (buildCount + 1) >>> 0;
          break;
        case ch("-"):
          preCount = (preCount + 1) >>> 0;
          break;
      }
    }
    if (buildCount === 0 && preCount === 0) return new TagResult(Tag.default(), 0);
    let result = TagResult.default();
    // Common case: no allocation is necessary.
    let state = State.None;
    let start: usize = 0;
    let i: usize = 0;
    outer: while (i < input.length) {
      const c = input[i];
      switch (c) {
        case ch("+"):
          // qualifier  ::= ( '-' pre )? ( '+' build )?
          if (state === State.Pre || ((state as State) === State.None && initialPreCount > 0)) {
            const next = slicedString.sub(cut(input, start, i)).external();
            result = result.withTag(result.tag.withPre(next));
          }
          if (state !== State.Build) {
            state = State.Build;
            start = i + 1;
          }
          break;
        case ch("-"):
          // Inside a prerelease or build metadata, `-` is an identifier character.
          if (state === State.None) {
            state = State.Pre;
            start = i + 1;
          }
          break;
        case ch("a"):
        case ch("b"):
        case ch("c"):
        case ch("d"):
        case ch("e"):
        case ch("f"):
        case ch("g"):
        case ch("h"):
        case ch("i"):
        case ch("j"):
        case ch("k"):
        case ch("l"):
        case ch("m"):
        case ch("n"):
        case ch("o"):
        case ch("p"):
        case ch("q"):
        case ch("r"):
        case ch("s"):
        case ch("t"):
        case ch("u"):
        case ch("v"):
        case ch("w"):
        case ch("x"):
        case ch("y"):
        case ch("z"):
        case ch("A"):
        case ch("B"):
        case ch("C"):
        case ch("D"):
        case ch("E"):
        case ch("F"):
        case ch("G"):
        case ch("H"):
        case ch("I"):
        case ch("J"):
        case ch("K"):
        case ch("L"):
        case ch("M"):
        case ch("N"):
        case ch("O"):
        case ch("P"):
        case ch("Q"):
        case ch("R"):
        case ch("S"):
        case ch("T"):
        case ch("U"):
        case ch("V"):
        case ch("W"):
        case ch("X"):
        case ch("Y"):
        case ch("Z"):
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
        case ch("."):
          break;
        default:
          // only continue if character is a valid pre/build tag character
          // https://semver.org/#spec-item-9
          switch (state) {
            case State.None:
              break;
            case State.Pre: {
              const next = slicedString.sub(cut(input, start, i)).external();
              result = result.withTag(result.tag.withPre(next));
              state = State.None;
              break;
            }
            default: {
              const next = slicedString.sub(cut(input, start, i)).external();
              result = result.withTag(result.tag.withBuild(next));
              state = State.None;
              break;
            }
          }
          // @truncate
          result = result.withLen(i >>> 0);
          break outer;
      }
      i++;
    }
    if (state === State.None && initialPreCount > 0) {
      state = State.Pre;
      start = 0;
    }
    switch (state) {
      case State.None:
        break;
      case State.Pre: {
        // a pre can contain multiple consecutive tags
        // checking for "-" prefix is not enough, as --canary.67e7966.0 is a valid tag
        // a build can contain multiple consecutive tags
        const next = slicedString.sub(cut(input, start, i)).external();
        result = result.withTag(result.tag.withPre(next));
        break;
      }
      default: {
        const next = slicedString.sub(cut(input, start, i)).external();
        result = result.withTag(result.tag.withBuild(next));
        break;
      }
    }
    // @truncate
    result = result.withLen(i >>> 0);
    return result;
  }
}

/** `-0`, the lowest prerelease. For example, node-semver's `^1.2.3` is `>=1.2.3 <2.0.0-0`. */
export const TAG_ZERO_PRE: Tag = new Tag(
  new ExternalString([wrapU64(u64(ch("0")) << 0n)], 0xb8f8325b21a8a1e5n),
  new ExternalString(STRING_EMPTY, 0n),
);

const enum State {
  None,
  Pre,
  Build,
}

class TagResult implements Value {
  constructor(
    readonly tag: Tag,
    readonly len: u32,
  ) {}

  withTag(value: Tag): TagResult {
    "use inline";
    return new TagResult(value, this.len);
  }

  withLen(value: u32): TagResult {
    "use inline";
    return new TagResult(this.tag, value);
  }

  static default(): TagResult {
    return new TagResult(Tag.default(), 0);
  }
}

export class ParseResult implements Value {
  constructor(
    public wildcard: Wildcard,
    public valid: boolean,
    /** A number before any wildcard is above `T.MAX`. The range parser reads this, not `valid`. */
    public overflow: boolean,
    readonly version: Inline<Pinned<PartialU64>>,
    /**
     * Where parsing stopped. It's shorter than the input if trailing bytes aren't part of the
     * version.
     */
    public len: u32,
  ) {}

  copy(): ParseResult {
    return new ParseResult(this.wildcard, this.valid, this.overflow, this.version.copy(), this.len);
  }

  static default(): ParseResult {
    "use inline";
    return new ParseResult(Wildcard.None, /* valid */ true, /* overflow */ false, /* version */ PartialU64.default(), /* len */ 0);
  }
}
