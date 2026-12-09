"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiLetter,
  isText,
  lower,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { minU64, toDigit } from "../../../../rust/integers.ts";
import { mappedBytes, powU64 } from "../../../../rust/rare.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters, subarray, u64, wrapU64 } from "dough";
import { immutableLastIndexOfChar, indexOfAny, split, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { ThrownAddrParseError } from "../../../common/records.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { isNewExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { six } from "../../../model/core/net/ip-addr.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const URL_BIT: u32 = bitOfName("URL");

/** Enforce consistent relative URL style. */
export class RelativeUrlStyle implements Value {
  constructor(readonly always: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "relative-url-style", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(options: Lasting<Json[]>): RelativeUrlStyle {
    "use inline";
    return new RelativeUrlStyle(optionsStr(options, 0) === "always");
  }

  start(file: File): true | null {
    return mentionsBit(file, URL_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<RelativeUrlStyle>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.New) return;
    const newExpr = kind.value;
    if (!isNewExpression(newExpr, ["URL"], 2, 2)) return;
    const firstArg = newExpr.args().first(Expr);
    const base = newExpr.args().get(1, Expr);
    if (!(firstArg !== null && base !== null)) return;
    if (base.tag() === ExprTag.Spread || firstArg.isParenthesized()) return;
    const baseString = base.asString();
    const name = baseString !== null && !base.isParenthesized() ? baseString : null;
    const base2 = name !== null ? name.bytes() : null;
    const afterQuote = (firstArg.span().start + 1) >>> 0;
    const dotSlashSpan = Span.new(afterQuote, (afterQuote + 2) >>> 0);
    const firstArgKind = firstArg.kind();
    switch (firstArgKind.kind) {
      case ExprKindTag.String: {
        const url = firstArgKind.value;
        if (this.always) {
          const all = url.bytes();
          if (!(all.length > 0 && (all[0] === 46 || all[0] === 47)) && isSafeToAddDotSlash(url.bytes(), base2)) {
            cx.report(firstArg, ALWAYS)
              .fix(fixer => pinned(fixerInsertBefore(fixer, Span.empty(afterQuote), "./")))
              .drop();
            return;
          }
          return;
        }
        // Checks the source text.
        const rest = stripPrefix(slice(cx.base.file, firstArg.span().shrink(1, 1)), "./");
        if (rest !== null && isSafeToAddDotSlash(rest, base2)) {
          cx.report(firstArg, NEVER)
            .fix(fixer => pinned(fixerRemove(fixer, dotSlashSpan)))
            .drop();
          return;
        }
        return;
      }
      case ExprKindTag.Template: {
        const template = firstArgKind.value;
        if (!this.always && startsWithText(template.raw(0), "./")) {
          const gone = pinned(cx.report(firstArg, NEVER).suggest(REMOVE, fixer => pinned(fixerRemove(fixer, dotSlashSpan))));
          gone.drop();
          return;
        }
        break;
      }
    }
  }
}

const NEVER: Message = Message.new("", "Remove the `./` prefix from the relative URL.");
const ALWAYS: Message = Message.new("", "Add a `./` prefix to the relative URL.");
const REMOVE: Message = Message.new("", "Remove leading `./`");

function isC0ControlOrSpace(byte: u8): boolean {
  return byte <= ch(" ");
}

/** The bytes a URL parser removes anywhere in the input. */
function isTabOrNewline(byte: u8): boolean {
  "use inline";
  if (byte === 9 || byte === 10 || byte === 13) return true;
  return false;
}

function isSchemeByte(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === 43 || byte === 45 || byte === 46;
}

function trimEnd(url: Bytes): Bytes {
  const x = url.length;
  let count = 0;
  for (let i = url.length - 1; i >= 0; i--) {
    if (!isC0ControlOrSpace(url[i])) break;
    count++;
  }
  const end = x - count;
  return end <= url.length ? cut(url, 0, end) : NOTHING;
}

/**
 * True if `url` and `./url` resolve to the same URL against `base`. Without a `base`, they must resolve the same
 * against both `https://example.com/a/b/` and `https://example.com/a/b.html`.
 */
function isSafeToAddDotSlash(url: Bytes, base: Bytes | null): boolean {
  const url2 = trimEnd(url);
  // A control character or space is dropped at the start, but after `./` it's part of the path.
  let found: boolean = true;
  for (const item of url2) {
    if (!isC0ControlOrSpace(item)) break;
    if (!isTabOrNewline(item)) {
      found = false;
      break;
    }
  }
  if (!found) return false;
  let left = url2;
  let first: u8 | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = cut(left2, 1);
    const byte = left2[0];
    if (isTabOrNewline(byte)) continue;
    first = byte;
    break;
  }
  if (first === null || (first !== null && first === ch("#"))) {
    // The URL keeps the last segment of the base's path, and before `#` also its query.
    const it = base !== null ? parseBase(base) : null;
    return it !== null && it.isDirectory && !it.hasQuery;
  }
  if (first !== null && first === ch("?")) {
    const it = base !== null ? parseBase(base) : null;
    return it !== null && it.isDirectory;
  }
  if (first !== null && (first === ch("/") || first === ch("\\"))) return false;
  if (first !== null && isAsciiLetter(first)) {
    // `a:b` has a scheme.
    let found: u8 | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = cut(left2, 1);
      const byte = left2[0];
      if (isTabOrNewline(byte)) continue;
      if (!isSchemeByte(byte)) {
        found = byte;
        break;
      }
    }
    return found !== ch(":");
  }
  return true;
}

class Base implements Value {
  constructor(
    /** The path ends with a `/`. */
    readonly isDirectory: boolean,
    readonly hasQuery: boolean,
  ) {}
}

/**
 * `null` if it isn't a URL, or if it's one that a relative URL can't be resolved against. Non-ASCII host names aren't
 * validated.
 */
function parseBase(base: Bytes): Base | null {
  const base2 = trimEnd(base);
  const base3 = pinned(new Buf());
  let skips = true;
  for (const item of base2) {
    if (skips && isC0ControlOrSpace(item)) continue;
    skips = false;
    if (isTabOrNewline(item)) continue;
    base3.push(item);
  }
  const parts = splitOnceChar(base3.bytes(), ch(":"));
  if (parts === null) return null;
  const [scheme, rest] = parts;
  if (scheme.length === 0) return null;
  if (!isAsciiLetter(scheme[0]) || !scheme.every(x => isSchemeByte(x))) return null;
  const scheme2 = pinned(mappedBytes(scheme, lower));
  const isFile = isText(scheme2.bytes(), "file");
  const isSpecial =
    isFile ||
    isText(scheme2.bytes(), "http") ||
    isText(scheme2.bytes(), "https") ||
    isText(scheme2.bytes(), "ws") ||
    isText(scheme2.bytes(), "wss") ||
    isText(scheme2.bytes(), "ftp");
  let count = 0;
  for (const item of rest) {
    if (!(item === ch("/") || (isSpecial && item === ch("\\")))) break;
    count++;
  }
  // After `https:` any number of slashes, even none, comes before the host.
  const beforeAuthority: usize | null = isSpecial && !isFile ? count : count >= 2 ? 2 : null;
  let pathAndMore: Bytes;
  if (beforeAuthority !== null) {
    if (beforeAuthority > rest.length) return null;
    const after = cut(rest, beforeAuthority);
    let count = 0;
    for (const item of after) {
      if (!(!(item === ch("/") || (isSpecial && item === ch("\\"))) && !(item === 63 || item === 35))) break;
      count++;
    }
    if (count > after.length) return null;
    const authority = cut(after, 0, count);
    const after2 = cut(after, count);
    if (validateAuthority(authority, isSpecial, isFile) === null) return null;
    pathAndMore = after2;
  } else {
    if (beforeAuthority === null && count === 0 && !isFile) return null;
    pathAndMore = rest;
  }
  const to = indexOfAny(pathAndMore, letters("?#")) ?? pathAndMore.length;
  if (to > pathAndMore.length) return null;
  const path = cut(pathAndMore, 0, to);
  const x = path.length;
  let count2 = 0;
  for (let i = path.length - 1; i >= 0; i--) {
    const it = path[i];
    if (!!(it === ch("/") || (isSpecial && it === ch("\\")))) break;
    count2++;
  }
  const from = x - count2;
  if (from > path.length) return null;
  const lastSegment = cut(path, from);
  const buffer = pinned(mappedBytes(lastSegment, lower));
  const isDots =
    (buffer.length === 1 && buffer.room[0] === ch(".")) ||
    isText(buffer.bytes(), "..") ||
    isText(buffer.bytes(), "%2e") ||
    isText(buffer.bytes(), ".%2e") ||
    isText(buffer.bytes(), "%2e.") ||
    isText(buffer.bytes(), "%2e%2e");
  const at = path.length;
  return new Base(
    path.length === 0 ? isSpecial : lastSegment.length === 0 || isDots,
    at < pathAndMore.length && pathAndMore[at] === ch("?"),
  );
}

/** `user:password@host:port` */
function validateAuthority(authority: Bytes, isSpecial: boolean, isFile: boolean): true | null {
  if (isFile) {
    const isDriveLetter = authority.length === 2 && (authority[1] === ch(":") || authority[1] === ch("|")) && isAsciiLetter(authority[0]);
    // `file://C:/` has no host.
    return authority.length === 0 || isDriveLetter || isValidDomain(authority) || null;
  }
  const credentialsEnd = immutableLastIndexOfChar(authority, ch("@"));
  let bytes: Bytes | null;
  if (credentialsEnd !== null) {
    const from = credentialsEnd + 1;
    bytes = from <= authority.length ? cut(authority, from) : null;
  } else {
    bytes = null;
  }
  const hostAndPort = bytes ?? authority;
  const bracketed = stripPrefix(hostAndPort, "[");
  let host: Bytes | null;
  let port: Bytes | null;
  if (bracketed !== null) {
    const parts = splitOnceChar(bracketed, ch("]"));
    if (parts === null) return null;
    const [address, after] = parts;
    let result: Wide | null;
    try {
      if (!isUtf8(address)) return null;
      const wide = six(bytesNear(latin1(address)));
      if (wide === null) throw new ThrownAddrParseError(0);
      result = wide;
    } catch (e) {
      if (!(e instanceof ThrownAddrParseError)) throw e;
      result = null;
    }
    if (result === null) return null;
    let bytes: Bytes | null;
    if (after.length === 0) {
      bytes = null;
    } else {
      const rest = stripPrefix(after, ":");
      if (rest === null) return null;
      bytes = rest;
    }
    host = null;
    port = bytes;
  } else {
    const parts = splitOnceChar(hostAndPort, ch(":"));
    if (parts !== null) {
      const [partsHost, partsPort] = parts;
      host = partsHost;
      port = partsPort;
    } else {
      host = hostAndPort;
      port = null;
    }
  }
  const all = port ?? NOTHING;
  let sum: u32 | null = 0;
  for (const item of all) {
    if (sum === null) break;
    sum = isAsciiDigit(item) ? Math.min(((Math.imul(sum, 10) >>> 0) + ((item - ch("0")) & 255)) >>> 0, 0x10000) : null;
  }
  if (sum === null) return null;
  let isValidHost: boolean;
  if (host === null) {
    isValidHost = true;
  } else if (host !== null && host.length === 0) {
    isValidHost = !isSpecial && credentialsEnd === null && port === null;
  } else if (host !== null && isSpecial) {
    isValidHost = isValidDomain(host);
  } else {
    if (host === null) unreachable();
    isValidHost = !host.some(x => isForbiddenHostCodePoint(x));
  }
  return sum < 0x10000 && isValidHost ? true : null;
}

function isForbiddenHostCodePoint(byte: u8): boolean {
  switch (byte) {
    case 0:
    case 9:
    case 10:
    case 13:
    case 32:
    case 35:
    case 47:
    case 58:
    case 60:
    case 62:
    case 63:
    case 64:
    case 91:
    case 92:
    case 93:
    case 94:
    case 124:
      return true;
    default:
      return false;
  }
}

function isValidDomain(host: Bytes): boolean {
  const decoded = pinned(new Buf(host.length));
  let rest = host;
  while (rest.length > 0) {
    const byte = rest[0];
    const after = cut(rest, 1);
    let escaped: [u32, u32] | null = null;
    if (after.length >= 2) {
      const high = after[0];
      const low = after[1];
      if (byte === ch("%")) {
        const digit = toDigit(high, 16);
        const lowDigit = toDigit(low, 16);
        escaped = digit !== null && lowDigit !== null ? [digit, lowDigit] : null;
      }
    }
    decoded.push(escaped !== null ? ((Math.imul(escaped[0], 16) >>> 0) + escaped[1]) & 255 : byte);
    rest = escaped !== null ? (2 <= after.length ? cut(after, 2) : NOTHING) : after;
  }
  return !decoded.bytes().some(x => isForbiddenHostCodePoint(x) || x <= 31 || x === 37 || x === 127) && isValidIfIpv4(decoded.bytes());
}

/** A host whose last part is a number must be an IPv4 address. */
function isValidIfIpv4(host: Bytes): boolean {
  const iterator = split(stripSuffix(host, ".") ?? host, letters("."));
  const parts = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) parts.push(next);
  if (parts.length === 0) return true;
  const last = parts.room[parts.length - 1];
  const others = subarray(parts.room, 0, parts.length - 1);
  const endsInANumber = (last.length !== 0 && last.every(x => isAsciiDigit(x))) || parse(last) !== null;
  if (!endsInANumber) return true;
  let holds: boolean =
    parts.length <= 4 &&
    others.every(x => {
      const parse2 = parse(x);
      return parse2 !== null && parse2 <= 255n;
    });
  if (holds) {
    const lastParse = parse(last);
    holds = lastParse !== null && lastParse < powU64(0x100n, (5 - parts.length) >>> 0);
  }
  return holds;
}

function parse(part: Bytes): u64 | null {
  if (part.length === 0) return null;
  let digits: Bytes;
  let radix: u32;
  if (part.length >= 2 && part[0] === ch("0") && (part[1] === ch("x") || part[1] === ch("X"))) {
    const digits2 = cut(part, 2);
    digits = digits2;
    radix = 16;
  } else {
    done2: {
      if (part.length >= 1 && part[0] === ch("0")) {
        const digits2 = cut(part, 1);
        if (digits2.length !== 0) {
          digits = digits2;
          radix = 8;
          break done2;
        }
      }
      digits = part;
      radix = 10;
    }
  }
  const radix2 = radix;
  let sum: u64 | null = 0n;
  for (const digit of digits) {
    if (sum === null) break;
    const f = (all: u64, digit: u8): u64 | null => {
      const digit2 = toDigit(digit, radix2);
      if (digit2 === null) return null;
      return minU64(wrapU64(wrapU64(all * u64(radix2)) + u64(digit2)), 0x200000000n);
    };
    sum = f(sum, digit);
  }
  return sum;
}
