"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiHexDigit, isAsciiLetter, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, failureOf, holdsFor, orNull } from "../../rust/core.ts";
import { displayed } from "../../rust/formatting.ts";
import { isSameInAnyCase } from "../../rust/highway.ts";
import { positionFrom } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import type { Url } from "../../url/url.ts";
import { addressOfBytes, ch, letters, load16, subarray, u64 } from "dough";
import { SliceCursor, trim, trimRight } from "../bun-alloc/index.ts";
import { type CoreError, ThrownErrorError } from "../bun-core/error.ts";
import { HostFormatter, ThrownParseIntError, hexPairValue, parseInt, sliceCursorWriteAll } from "../bun-core/fmt.ts";
import { eqlAnyCaseInsensitiveAscii, replaceChar } from "../bun-core/index.ts";
import { isIpAddress } from "../bun-core/ip-address.ts";
import {
  firstNonAscii,
  immutableIndexOfChar,
  indexOfCharUsize,
  split,
  splitOnceChar,
  toAsciiHexValue,
} from "../bun-core/string/immutable.ts";
import { type CoreString, Tag, stringViewBorrowUtf8 } from "../bun-core/string/index.ts";
import { StringPointer, print, vecWriteAll, writeByte } from "../bun-core/util.ts";
import { arrayBitSetInitEmpty_204832, arrayBitSetIsSet, arrayBitSetSet } from "../collections/bit-set.ts";
import { u16TryFromTryFrom, u16TryFromWide } from "../common/answers.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import type { EncodedSlice } from "../model/core/string.ts";
import {
  URL__encodedPassword,
  URL__encodedUsername,
  URL__fragmentIdentifier,
  URL__getFileURLString,
  URL__getHref,
  URL__getHrefJoin,
  URL__hasOpaquePath,
  URL__host,
  URL__hostname,
  URL__href,
  URL__originLength,
  URL__password,
  URL__pathname,
  URL__port,
  URL__protocol,
  URL__query,
  URL__setFragmentIdentifier,
  URL__setHost,
  URL__setPassword,
  URL__setPathname,
  URL__setQuery,
  URL__setUsername,
  URL__username,
  parsedFromStringWithBase,
} from "../model/url/whatwg.ts";
import { withoutLeadingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { ErrorKind, ThrownUrlErrorError, type UrlErrorError, errorFrom as errorErrorFrom } from "./error.ts";
import { hash } from "../wyhash/index.ts";

const HAS_SPECIAL_SCHEME_TABLE: Lasting<Bytes[]> = [
  letters("http"),
  letters("https"),
  letters("ws"),
  letters("wss"),
  letters("ftp"),
  letters("file"),
];

/** Ranges into the route name after its `/` and the pathname after its leading slashes. */
export class RouteParamParam implements Value {
  constructor(
    readonly name: StringPointer,
    readonly value: StringPointer,
  ) {}
}

/**
 * Percent-encodes the URL, punycode-encodes the hostname, and returns the normalized
 * href. If parsing fails, the returned String's tag is `Dead`.
 */
export function hrefFromString(str: CoreString): CoreString {
  return URL__getHref(str, false);
}

export function join(base: CoreString, relative: CoreString): CoreString {
  return URL__getHrefJoin(base, relative, false);
}

/** `join`, serialized with the URL Standard's *exclude fragment* flag. */
export function joinWithoutFragment(base: CoreString, relative: CoreString): CoreString {
  return URL__getHrefJoin(base, relative, true);
}

export function fileUrlFromString(str: CoreString): CoreString {
  return URL__getFileURLString(str);
}

/**
 * Returns the origin (`scheme://host[:port]`) prefix of `slice` as a borrowed
 * subslice, or `null` if `slice` does not parse as a valid WHATWG URL.
 *
 * Backed by `WTF::URL.pathStart()` via `URL__originLength` (BunString.cpp).
 */
export function originFromSlice(slice: Bytes): Bytes | null {
  // A valid URL will not have non-ASCII bytes in its origin, so it suffices
  // to hand C++ only the leading ASCII prefix (latin1-safe).
  const firstNonAscii2 = firstNonAscii(slice) ?? slice.length;
  const len = URL__originLength(slice, firstNonAscii2);
  if (len === 0 || len > firstNonAscii2) return null;
  return cut(slice, 0, len);
}

/** The URL fragment (the part after `#`), excluding the leading '#'. */
export function urlFragmentIdentifier(self: Url): EncodedSlice {
  return URL__fragmentIdentifier(self);
}

/** Without the leading '?'. */
export function urlQuery(self: Url): EncodedSlice {
  return URL__query(self);
}

export function urlProtocol(self: Url): EncodedSlice {
  return URL__protocol(self);
}

export function urlHref(self: Url): CoreString {
  return URL__href(self);
}

/** Percent-decoded. */
export function urlUsername(self: Url): CoreString {
  return URL__username(self);
}

/** Percent-decoded. */
export function urlPassword(self: Url): CoreString {
  return URL__password(self);
}

export function urlEncodedUsername(self: Url): EncodedSlice {
  return URL__encodedUsername(self);
}

export function urlEncodedPassword(self: Url): EncodedSlice {
  return URL__encodedPassword(self);
}

export function urlHasOpaquePath(self: Url): boolean {
  return URL__hasOpaquePath(self);
}

/**
 * The host WITHOUT the port (JS `hostname`).
 *
 * ```text
 * URL("http://example.com:8080").host() => "example.com"
 * ```
 */
export function urlHost(self: Url): EncodedSlice {
  return URL__host(self);
}

/**
 * The host WITH the port (JS `host`).
 *
 * ```text
 * URL("http://example.com:8080").hostname() => "example.com:8080"
 * ```
 */
export function urlHostname(self: Url): CoreString {
  return URL__hostname(self);
}

/** `u32::MAX` if the port is not set; otherwise within `u16` range. */
export function urlPort(self: Url): u32 {
  return URL__port(self);
}

export function urlPathname(self: Url): EncodedSlice {
  return URL__pathname(self);
}

export function parsedFromString(str: CoreString): Url | null {
  return parsedFromStringWithBase(str, null);
}

export function parsedFromUtf8(input: Bytes): Url | null {
  return parsedFromString(stringViewBorrowUtf8(input));
}

export function parsedSetUsername(self: Ref<Url>, value: EncodedSlice): void {
  URL__setUsername(self, value);
}

export function parsedSetPassword(self: Ref<Url>, value: EncodedSlice): void {
  URL__setPassword(self, value);
}

/** False if `value` is no host. */
export function parsedSetHost(self: Ref<Url>, value: EncodedSlice): boolean {
  return URL__setHost(self, value);
}

export function parsedSetPathname(self: Ref<Url>, value: EncodedSlice): void {
  URL__setPathname(self, value);
}

export function parsedSetQuery(self: Ref<Url>, value: EncodedSlice): void {
  URL__setQuery(self, value);
}

export function parsedSetFragmentIdentifier(self: Ref<Url>, value: EncodedSlice): void {
  URL__setFragmentIdentifier(self, value);
}

/** Where the authority ends, which is where the search for the `@` of the userinfo stops. */
export const enum AuthorityEnd {
  /** `/`, `?`, `#`, and a `\` in a special scheme. For a string that something else reads too. */
  LikeNewURL,
  /** `/`, `?` or `#`, so a `\` stays userinfo. Only for a string this parser alone reads. */
  SlashQueryOrHash,
}

export class URL implements Value {
  constructor(
    public hash: Bytes,
    /** hostname, but with a port — `localhost:3000` */
    public host: Bytes,
    /** hostname does not have a port — `localhost` */
    public hostname: Bytes,
    public href: Bytes,
    public origin: Bytes,
    public password: Bytes,
    public pathname: Bytes,
    public path: Bytes,
    public port: Bytes,
    public protocol: Bytes,
    public search: Bytes,
    public username: Bytes,
    /** The rule `parse` used, so `href_without_userinfo` cuts the same bytes. */
    public authorityEnd: AuthorityEnd,
  ) {}

  become(this: Pinned<URL>, other: URL): void {
    this.hash = other.hash;
    this.host = other.host;
    this.hostname = other.hostname;
    this.href = other.href;
    this.origin = other.origin;
    this.password = other.password;
    this.pathname = other.pathname;
    this.path = other.path;
    this.port = other.port;
    this.protocol = other.protocol;
    this.search = other.search;
    this.username = other.username;
    this.authorityEnd = other.authorityEnd;
  }

  moved(): URL {
    return new URL(
      this.hash,
      this.host,
      this.hostname,
      this.href,
      this.origin,
      this.password,
      this.pathname,
      this.path,
      this.port,
      this.protocol,
      this.search,
      this.username,
      this.authorityEnd,
    );
  }

  clone(this: Pinned<URL>): URL {
    return new URL(
      this.hash,
      this.host,
      this.hostname,
      this.href,
      this.origin,
      this.password,
      this.pathname,
      this.path,
      this.port,
      this.protocol,
      this.search,
      this.username,
      this.authorityEnd,
    );
  }

  static default(): URL {
    "use inline";
    return new URL(
      /* hash */ NOTHING,
      /* host */ NOTHING,
      /* hostname */ NOTHING,
      /* href */ NOTHING,
      /* origin */ NOTHING,
      /* password */ NOTHING,
      /* pathname */ letters("/"),
      /* path */ letters("/"),
      /* port */ NOTHING,
      /* protocol */ NOTHING,
      /* search */ NOTHING,
      /* username */ NOTHING,
      AuthorityEnd.LikeNewURL,
    );
  }

  /**
   * Detach the borrow-checker lifetime from a `URL`.
   *
   * Centralized helper for the self-referential pattern where a `URL`
   * borrows from a buffer that the caller is about to move into a sibling
   * field on the same struct (e.g. `self.url = URL::parse(&buf);
   * self.redirect = buf;`). All slices in `URL` are `(ptr, len)` views, so
   * the value is bitwise unchanged — only the borrow-checker tag widens.
   */
  eraseLifetime(this: Pinned<URL>): URL {
    "use inline";
    // Field-by-field reconstruction — every slice is `(ptr, len)`, so the
    // value is bitwise unchanged; only the borrow-checker tag widens.
    // `d` stays `unsafe fn` so a safe-signature wrapper does not hide the
    // lifetime-widen; the outer fn carries `#[allow(unsafe_op_in_unsafe_fn)]`
    // so the dozen call sites below need no per-line `unsafe { }`.
    return new URL(
      this.hash,
      this.host,
      this.hostname,
      this.href,
      this.origin,
      this.password,
      this.pathname,
      this.path,
      this.port,
      this.protocol,
      this.search,
      this.username,
      this.authorityEnd,
    );
  }

  static fromString(input: CoreString): OwnedURL | ThrownUrlErrorError {
    const href = hrefFromString(input);
    if (href.tag === Tag.Dead) return new ThrownUrlErrorError({ kind: ErrorKind.InvalidURL });
    const buffer = pinned(href.toOwnedSlice());
    return new OwnedURL(buffer.bytes());
  }

  displayProtocol(this: Pinned<URL>): Bytes {
    if (this.protocol.length !== 0) return this.protocol;
    const port = this.getPort();
    if (port !== null) {
      if (port === 443) return letters("https");
    }
    return letters("http");
  }

  isHttps(this: Pinned<URL>): boolean {
    return isSameInAnyCase(this.protocol, letters("https"), true);
  }

  isHttp(this: Pinned<URL>): boolean {
    return isSameInAnyCase(this.protocol, letters("http"), true);
  }

  /** The schemes WHATWG calls special: a `\` ends the authority of these, as a `/` does. */
  hasSpecialScheme(this: Pinned<URL>): boolean {
    return eqlAnyCaseInsensitiveAscii(this.protocol, HAS_SPECIAL_SCHEME_TABLE);
  }

  backslashEndsAuthority(this: Pinned<URL>, end: AuthorityEnd): boolean {
    "use inline";
    return end === AuthorityEnd.LikeNewURL && this.hasSpecialScheme();
  }

  /** The one definition of where an authority ends, for the userinfo, the host and the port. */
  static endsAuthority(byte: u8, backslashEndsIt: boolean): boolean {
    "use inline";
    return byte === 47 || byte === 63 || byte === 35 || (backslashEndsIt && byte === ch("\\"));
  }

  /** The last `@` of the authority of `afterScheme`, the text after `scheme://`. */
  userinfoEnd(this: Pinned<URL>, afterScheme: Bytes, end: AuthorityEnd): usize | null {
    const backslashEndsIt = this.backslashEndsAuthority(end);
    let lastAt: usize | null = null;
    // One pass over the authority, which is short.
    for (let i = 0; i < afterScheme.length; i++) {
      const byte = afterScheme[i];
      if (URL.endsAuthority(byte, backslashEndsIt)) break;
      if (byte === ch("@")) lastAt = i as usize | null;
    }
    return lastAt;
  }

  displayHostname(this: Pinned<URL>): Bytes {
    "use inline";
    if (this.hostname.length !== 0) return this.hostname;
    return letters("localhost");
  }

  s3Path(this: Pinned<URL>): Bytes {
    "use inline";
    if (this.protocol.length !== 0 && this.href.length > this.protocol.length + 2) return cut(this.href, this.protocol.length + 2);
    return this.href;
  }

  displayHost(this: Pinned<URL>): HostFormatter {
    return new HostFormatter(
      this.host.length !== 0 ? this.host : this.displayHostname(),
      this.port.length !== 0 ? this.getPort() : null,
      this.isHttps(),
    );
  }

  /** The URL without its userinfo, ending in exactly one `/`: `http://host/`, `http://host/npm/`. */
  hrefWithoutAuth(this: Pinned<URL>): Bytes {
    const proto = this.displayProtocol();
    const path = trim(this.pathname, letters("/"));
    const buf = pinned(new Buf(proto.length + 3 + this.host.length + 1 + path.length + 1));
    buf.add(proto);
    buf.addShort(0x2f2f3an, 3);
    // bun_core::io::Write on Vec<u8> is infallible.
    failureOf(() => print(buf, displayed(this.displayHost())), ThrownErrorError);
    buf.push(ch("/"));
    if (path.length !== 0) {
      buf.add(path);
      buf.push(ch("/"));
    }
    return buf.bytes();
  }

  hasHttpLikeProtocol(this: Pinned<URL>): boolean {
    "use inline";
    return this.isHttp() || this.isHttps();
  }

  getPort(this: Pinned<URL>): u16 | null {
    "use inline";
    return orNull(() => parseInt<u16>(this.port, 10, u16TryFromTryFrom, u16TryFromWide), ThrownParseIntError);
  }

  getPortAuto(this: Pinned<URL>): u16 {
    return this.getPort() ?? this.getDefaultPort();
  }

  getDefaultPort(this: Pinned<URL>): u16 {
    "use inline";
    if (this.isHttps()) return 443;
    return 80;
  }

  isIpAddress(this: Pinned<URL>): boolean {
    return isIpAddress(this.hostname);
  }

  /** A URL without a port uses its scheme's default port. */
  hasValidPort(this: Pinned<URL>): boolean {
    "use inline";
    return this.port.length === 0 || (this.getPort() ?? 0) > 0;
  }

  isEmpty(this: Pinned<URL>): boolean {
    return this.href.length === 0;
  }

  isAbsolute(this: Pinned<URL>): boolean {
    "use inline";
    return this.hostname.length !== 0 && this.pathname.length !== 0;
  }

  /** Writes the URL of the file at `path`, which is relative to what `prefix` serves. */
  joinWrite(this: Pinned<URL>, writer: Pinned<Buf>, prefix: Bytes, path: Bytes): true | ThrownUrlErrorError {
    const joined = pinned(GenericPath.fromU8(cowDeref_U8s(replaceChar(prefix, ch("\\"), ch("/")))));
    joined.extendFromSlice(withoutLeadingSep(path));
    const normalized = pinned(GenericPath.fromU8(letters("/")));
    normalized.pushInside(joined.asSlice());
    const normalized2 = pinned(normalized.intoPortable());
    try {
      vecWriteAll(writer, this.origin);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownUrlErrorError(errorErrorFrom(e.error));
    }
    // In a URL `\` is a separator.
    const iterator = split(normalized2.asSlice(), letters("\\"));
    let count = 0;
    for (let part = iterator.next(); part !== null; part = iterator.next()) {
      const i = count++;
      if (i > 0) {
        try {
          vecWriteAll(writer, letters("%5C"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownUrlErrorError(errorErrorFrom(e.error));
        }
      }
      try {
        vecWriteAll(writer, part);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownUrlErrorError(errorErrorFrom(e.error));
      }
    }
    return true;
  }

  /** Reads the authority as `new URL()` reads it. See `URL.parseSingleReader` for the other rule. */
  static parse(base: Bytes): URL {
    return URL.parseWith(base, AuthorityEnd.LikeNewURL);
  }

  /** `parse` for a string this parser alone reads, where a `\` before the `@` is userinfo. */
  static parseSingleReader(base: Bytes): URL {
    return URL.parseWith(base, AuthorityEnd.SlashQueryOrHash);
  }

  static parseWith(base: Bytes, authorityEnd: AuthorityEnd): URL {
    if (base.length === 0) return URL.default();
    const url = pinned(
      new URL(
        /* hash */ NOTHING,
        /* host */ NOTHING,
        /* hostname */ NOTHING,
        /* href */ base,
        /* origin */ NOTHING,
        /* password */ NOTHING,
        /* pathname */ letters("/"),
        /* path */ letters("/"),
        /* port */ NOTHING,
        /* protocol */ NOTHING,
        /* search */ NOTHING,
        /* username */ NOTHING,
        authorityEnd,
      ),
    );
    let offset: u32 = 0;
    switch (base[0]) {
      case ch("@"): {
        const more = url.parsePassword(cut(base, offset)) ?? 0;
        offset = (offset + more) >>> 0;
        const urlMore = url.parseHost(cut(base, offset)) ?? 0;
        offset = (offset + urlMore) >>> 0;
        break;
      }
      case ch("["): {
        // Bare bracketed IPv6 host, e.g. the `[::1]:4873/` left of an .npmrc
        // `//[::1]:4873/:_authToken` key once its `//` is stripped.
        const more = url.parseHost(base) ?? 0;
        offset = (offset + more) >>> 0;
        break;
      }
      case ch("/"):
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
      case ch("-"):
      case ch("_"):
      case ch(":"): {
        const isProtocolRelative = startsWithText(base, "//");
        if (isProtocolRelative) {
          offset = (offset + 2) >>> 0;
        } else {
          const more = url.parseProtocol(cut(base, offset)) ?? 0;
          offset = (offset + more) >>> 0;
        }
        const isRelativePath = !isProtocolRelative && base[0] === ch("/");
        if (!isRelativePath) {
          // Without a protocol it's ambiguous whether a colon is a port or a username,
          // see https://github.com/oven-sh/bun/issues/1390. With one, the userinfo is
          // what precedes the last `@` of the authority.
          if (offset > 0) {
            const rest = cut(base, offset);
            const at = url.userinfoEnd(rest, authorityEnd);
            if (at !== null) {
              const userinfo = cut(rest, 0, at);
              const [lhs, partsLhs] = splitOnceChar(userinfo, ch(":")) ?? [userinfo, NOTHING];
              url.username = lhs;
              url.password = partsLhs;
              const x = at + 1;
              offset = (offset + x) >>> 0;
            }
          }
          const more = url.parseHost(cut(base, offset)) ?? 0;
          offset = (offset + more) >>> 0;
        }
        break;
      }
    }
    url.origin = cut(base, 0, offset);
    let hashOffset: u32 = 0xffffffff;
    if (offset > base.length) return url.moved();
    const pathOffset = offset;
    let canUpdatePath: boolean = true;
    if (base.length > offset + 1 && base[offset] === ch("/") && offset !== base.length) {
      url.path = cut(base, offset);
      url.pathname = url.path;
    }
    // The fragment starts at the first `#`, so a `?` after it is part of
    // the fragment, not the start of the query.
    const hash = immutableIndexOfChar(cut(base, offset), ch("#"));
    const beforeHash = hash !== null ? cut(base, offset, offset + hash) : cut(base, offset);
    const q = immutableIndexOfChar(beforeHash, ch("?"));
    if (q !== null) {
      offset = (offset + q) >>> 0;
      url.path = cut(base, pathOffset, pathOffset + q);
      canUpdatePath = false;
      url.search = cut(base, offset);
    }
    const hash2 = immutableIndexOfChar(cut(base, offset), ch("#"));
    if (hash2 !== null) {
      offset = (offset + hash2) >>> 0;
      hashOffset = offset;
      if (canUpdatePath) url.path = cut(base, pathOffset, pathOffset + hash2);
      url.hash = cut(base, offset);
      if (url.search.length !== 0) url.search = cut(url.search, 0, url.search.length - url.hash.length);
    }
    if (base.length > pathOffset && base[pathOffset] === ch("/") && offset > 0) {
      if (url.search.length !== 0) {
        url.pathname = cut(base, pathOffset, Math.min(Math.min(offset + url.search.length, base.length), hashOffset));
      } else if (hashOffset < 0xffffffff) {
        url.pathname = cut(base, pathOffset, hashOffset);
      }
      url.origin = cut(base, 0, pathOffset);
    }
    if (url.path.length > 1) {
      const trimmed = trim(url.path, letters("/"));
      if (trimmed.length > 1) {
        const ptrDiff = addressOfBytes(trimmed) - addressOfBytes(url.path);
        const start = Math.min(Math.max(ptrDiff, 1) - 1, hashOffset);
        url.path = cut(url.path, start);
      } else {
        url.path = letters("/");
      }
    } else {
      url.path = letters("/");
    }
    if (url.pathname.length === 0) url.pathname = letters("/");
    while (url.pathname.length > 1 && load16(url.pathname, 0) === SLASH_SLASH) url.pathname = cut(url.pathname, 1);
    // Only the right side: a protocol-relative origin keeps its leading `//`.
    url.origin = trimRight(url.origin, letters("/ ?#"));
    return url.moved();
  }

  parseProtocol(this: Pinned<URL>, str: Bytes): u32 | null {
    if (str.length < 3) return null;
    const end = str.length;
    for (let i = 0; i < end; i++) {
      const c = str[i];
      if (c === ch("/") || c === ch("?") || c === ch("%")) return null;
      if (c === ch(":")) {
        if (i + 3 <= str.length && str[i + 1] === ch("/") && str[i + 2] === ch("/")) {
          this.protocol = cut(str, 0, i);
          // RFC 3986 §3.1: only behind `ALPHA *( ALPHA / DIGIT / "+" / "-" / "." )` is there an authority.
          let isScheme: boolean = this.protocol.length > 0 && isAsciiLetter(this.protocol[0]);
          if (isScheme) {
            const all = this.protocol;
            let found: boolean = true;
            for (const item of all) {
              let holds: boolean;
              switch (item) {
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
                case 43:
                case 45:
                case 46:
                  holds = true;
                  break;
                default:
                  holds = false;
              }
              if (!holds) {
                found = false;
                break;
              }
            }
            isScheme = found;
          }
          return isScheme ? i + 3 : null;
        }
      }
    }
    return null;
  }

  parsePassword(this: Pinned<URL>, str: Bytes): u32 | null {
    // reset it
    this.password = NOTHING;
    if (str.length < 1) return null;
    const end = str.length;
    for (let i = 0; i < end; i++) {
      const c = str[i];
      if (c === ch("@")) {
        // we found a password, everything before this point in the slice is a password
        this.password = cut(str, 0, i);
        return i + 1;
      }
      if (c === ch("?") || c === ch("/")) return null;
    }
    // if we reach a slash or "?", there's no password
    return null;
  }

  parseHost(this: Pinned<URL>, str: Bytes): u32 | null {
    let i: u32 = 0;
    const backslashEndsIt = this.backslashEndsAuthority(this.authorityEnd);
    // reset it
    this.host = NOTHING;
    this.hostname = NOTHING;
    this.port = NOTHING;
    // if starts with "[" so its IPV6
    if (str.length !== 0 && str[0] === ch("[")) {
      i = 1;
      let ipv6I: u32 | null = null;
      let colonI: u32 | null = null;
      while (i < str.length) {
        ipv6I = ipv6I === null && str[i] === ch("]") ? i : ipv6I;
        colonI = ipv6I !== null && colonI === null && str[i] === ch(":") ? i : colonI;
        if (URL.endsAuthority(str[i], backslashEndsIt)) break;
        i = (i + 1) >>> 0;
      }
      this.host = cut(str, 0, i);
      // hostname includes "[" and "]"
      if (ipv6I !== null) this.hostname = cut(str, 0, ipv6I + 1);
      if (colonI !== null) this.port = cut(str, colonI + 1, i);
    } else {
      // look for the first "/" or "?"
      // if we have a slash or "?", anything before that is the host
      // anything before the colon is the hostname
      // anything after the colon but before the slash is the port
      // the origin is the scheme before the slash
      let colonI: u32 | null = null;
      while (i < str.length) {
        colonI = colonI === null && str[i] === ch(":") ? i : colonI;
        if (URL.endsAuthority(str[i], backslashEndsIt)) break;
        i = (i + 1) >>> 0;
      }
      this.host = cut(str, 0, i);
      if (colonI !== null) {
        this.hostname = cut(str, 0, colonI);
        this.port = cut(str, colonI + 1, i);
      } else {
        this.hostname = cut(str, 0, i);
      }
    }
    return i;
  }
}

/**
 * An owning URL — holds the normalized `href` buffer that the borrowed
 * `URL<'_>` view slices into; `Drop` frees it.
 */
export class OwnedURL implements Value {
  constructor(readonly href: Bytes) {}

  clone(): OwnedURL {
    return new OwnedURL(kept(this.href));
  }

  static default(): OwnedURL {
    return new OwnedURL(NOTHING);
  }

  /**
   * Borrow as a parsed `URL` view. All slices in the returned `URL` borrow
   * `this.href`.
   */
  url(): URL {
    return URL.parse(this.href);
  }

  /**
   * Construct from an already-normalized href buffer (the tail of
   * `URL.fromString` after `toOwnedSlice`). Exposed so out-of-crate
   * producers can build an `OwnedURL` without the `href` field being
   * public.
   */
  static fromHref(href: Bytes): OwnedURL {
    return new OwnedURL(href);
  }
}

function d(s: Bytes): Bytes {
  return s;
}

const SLASH_SLASH: u16 = load16(letters("//"), 0);

class UrlParam implements Value {
  constructor(
    readonly name: StringPointer,
    readonly nameHash: u64,
    readonly value: StringPointer,
  ) {}
}

/** QueryString array-backed hash table that does few allocations and preserves the original order */
export class QueryStringMap implements Value {
  constructor(
    /** Borrowed only when `init` found nothing to decode. */
    readonly slice: Cow<Bytes, Pinned<Buf>>,
    readonly list: Pinned<Vec<UrlParam>>,
  ) {}

  getNameCount(): usize {
    return this.list.length;
  }

  iter(): UrlIterator {
    return UrlIterator.init(this);
  }

  str(ptr: StringPointer): Bytes {
    "use inline";
    return cut(cowDeref_U8s(this.slice), ptr.offset, ptr.offset + ptr.length);
  }

  static initWithScanner(scanner: Pinned<CombinedScanner>): QueryStringMap | null {
    const list = pinned(new Vec<UrlParam>());
    let estimatedStrLen: usize = 0;
    let count: usize = 0;
    let nothingNeedsDecoding: boolean = true;
    for (let result = scanner.pathname.next(); result !== null; result = scanner.pathname.next()) {
      if (result.nameNeedsDecoding || result.valueNeedsDecoding) nothingNeedsDecoding = false;
      estimatedStrLen += result.name.length + result.value.length;
      count++;
    }
    // We should not call initWithScanner when there are no path params
    while (count < MAX_QUERY_STRING_PARAMS) {
      const result = scanner.query.next();
      if (result === null) break;
      if (result.nameNeedsDecoding || result.valueNeedsDecoding) nothingNeedsDecoding = false;
      estimatedStrLen += result.name.length + result.value.length;
      count++;
    }
    if (count === 0) return null;
    list.reserve(Math.min(count, MAX_QUERY_STRING_PARAMS));
    scanner.reset();
    // this over-allocates
    // TODO: refactor this to support multiple slices instead of copying the whole thing
    const buf = pinned(new Buf(estimatedStrLen));
    let bufWriterPos: u32 = 0;
    for (let result = scanner.pathname.next(); result !== null; result = scanner.pathname.next()) {
      if (list.length >= MAX_QUERY_STRING_PARAMS) break;
      let name = result.name;
      let value = result.value;
      const nameSlice = result.rawName(scanner.pathname.routename);
      name = name.withLength(nameSlice.length);
      name = name.withOffset(bufWriterPos);
      buf.add(nameSlice);
      bufWriterPos = (bufWriterPos + nameSlice.length) >>> 0;
      const nameHash = hash(nameSlice);
      const valueSlice = result.rawValue(scanner.pathname.pathname);
      value = value.withLength(valueSlice.length);
      value = value.withOffset(bufWriterPos);
      buf.add(valueSlice);
      bufWriterPos = (bufWriterPos + value.length) >>> 0;
      list.push(new UrlParam(name, nameHash, value));
    }
    const routeParameterBegin = list.length;
    for (let result = scanner.query.next(); result !== null; result = scanner.query.next()) {
      if (list.length >= MAX_QUERY_STRING_PARAMS) break;
      let name = result.name;
      let value = result.value;
      let nameHash: u64;
      if (result.nameNeedsDecoding) {
        let n: u32 | ThrownDecodeError;
        try {
          n = percentEncodingDecode(buf, cut(scanner.query.queryString, name.offset, name.offset + name.length), vecWriteAll);
        } catch (e) {
          if (!(e instanceof ThrownDecodeError)) throw e;
          n = e;
        }
        if (n instanceof ThrownDecodeError) {
          buf.truncate(bufWriterPos);
          continue;
        }
        name = name.withLength(n);
        name = name.withOffset(bufWriterPos);
        bufWriterPos = (bufWriterPos + name.length) >>> 0;
        nameHash = hash(cut(buf.room, name.offset, name.offset + name.length));
        const all = list.all();
        const index = positionFrom(0, all.length, i => all[i].nameHash === nameHash);
        if (index !== null) {
          if (index < routeParameterBegin) continue;
          name = list.room[index].name;
        }
      } else {
        nameHash = hash(result.rawName(scanner.query.queryString));
        const all = list.all();
        const index = positionFrom(0, all.length, i => all[i].nameHash === nameHash);
        if (index !== null) {
          // query string parameters should not override route parameters
          // see https://nextjs.org/docs/routing/dynamic-routes
          if (index < routeParameterBegin) continue;
          name = list.room[index].name;
        } else {
          let n: u32 | ThrownDecodeError;
          try {
            n = percentEncodingDecode(buf, cut(scanner.query.queryString, name.offset, name.offset + name.length), vecWriteAll);
          } catch (e) {
            if (!(e instanceof ThrownDecodeError)) throw e;
            n = e;
          }
          if (n instanceof ThrownDecodeError) {
            buf.truncate(bufWriterPos);
            continue;
          }
          name = name.withLength(n);
          name = name.withOffset(bufWriterPos);
          bufWriterPos = (bufWriterPos + name.length) >>> 0;
        }
      }
      let n: u32 | ThrownDecodeError;
      try {
        n = percentEncodingDecode(buf, cut(scanner.query.queryString, value.offset, value.offset + value.length), vecWriteAll);
      } catch (e) {
        if (!(e instanceof ThrownDecodeError)) throw e;
        n = e;
      }
      if (n instanceof ThrownDecodeError) {
        buf.truncate(bufWriterPos);
        continue;
      }
      value = value.withLength(n);
      value = value.withOffset(bufWriterPos);
      bufWriterPos = (bufWriterPos + value.length) >>> 0;
      list.push(new UrlParam(name, nameHash, value));
    }
    return new QueryStringMap({ kind: CowKind.Owned, value: buf }, list);
  }

  static init(queryString: Bytes): QueryStringMap | null {
    const list = pinned(new Vec<UrlParam>());
    let scanner: Pinned<Scanner> = Scanner.init(queryString);
    let count: usize = 0;
    let estimatedStrLen: usize = 0;
    let nothingNeedsDecoding: boolean = true;
    while (count < MAX_QUERY_STRING_PARAMS) {
      const result = scanner.next();
      if (result === null) break;
      if (result.nameNeedsDecoding || result.valueNeedsDecoding) nothingNeedsDecoding = false;
      estimatedStrLen += result.name.length + result.value.length;
      count++;
    }
    if (count === 0) return null;
    scanner = Scanner.init(queryString);
    list.reserve(count);
    if (nothingNeedsDecoding) {
      scanner = Scanner.init(queryString);
      for (let result: ScannerResult | null = scanner.next(); result !== null; result = scanner.next()) {
        if (list.length >= MAX_QUERY_STRING_PARAMS) break;
        const { name, value } = result;
        const nameHash = hash(result.rawName(queryString));
        list.push(new UrlParam(name, nameHash, value));
      }
      return new QueryStringMap({ kind: CowKind.Borrowed, value: queryString }, list);
    }
    const buf = pinned(new Buf(estimatedStrLen));
    let bufWriterPos: u32 = 0;
    // Re-slice per iteration to avoid holding a borrow across push().
    for (let result: ScannerResult | null = scanner.next(); result !== null; result = scanner.next()) {
      if (list.length >= MAX_QUERY_STRING_PARAMS) break;
      let name = result.name;
      let value = result.value;
      let nameHash: u64;
      if (result.nameNeedsDecoding) {
        let n: u32 | ThrownDecodeError;
        try {
          n = percentEncodingDecode(buf, cut(queryString, name.offset, name.offset + name.length), vecWriteAll);
        } catch (e) {
          if (!(e instanceof ThrownDecodeError)) throw e;
          n = e;
        }
        if (n instanceof ThrownDecodeError) {
          buf.truncate(bufWriterPos);
          continue;
        }
        name = name.withLength(n);
        name = name.withOffset(bufWriterPos);
        bufWriterPos = (bufWriterPos + name.length) >>> 0;
        nameHash = hash(cut(buf.room, name.offset, name.offset + name.length));
      } else {
        nameHash = hash(result.rawName(queryString));
        const all = list.all();
        const index = positionFrom(0, all.length, i => all[i].nameHash === nameHash);
        if (index !== null) {
          name = list.room[index].name;
        } else {
          let n: u32 | ThrownDecodeError;
          try {
            n = percentEncodingDecode(buf, cut(queryString, name.offset, name.offset + name.length), vecWriteAll);
          } catch (e) {
            if (!(e instanceof ThrownDecodeError)) throw e;
            n = e;
          }
          if (n instanceof ThrownDecodeError) {
            buf.truncate(bufWriterPos);
            continue;
          }
          name = name.withLength(n);
          name = name.withOffset(bufWriterPos);
          bufWriterPos = (bufWriterPos + name.length) >>> 0;
        }
      }
      let n: u32 | ThrownDecodeError;
      try {
        n = percentEncodingDecode(buf, cut(queryString, value.offset, value.offset + value.length), vecWriteAll);
      } catch (e) {
        if (!(e instanceof ThrownDecodeError)) throw e;
        n = e;
      }
      if (n instanceof ThrownDecodeError) {
        buf.truncate(bufWriterPos);
        continue;
      }
      value = value.withLength(n);
      value = value.withOffset(bufWriterPos);
      bufWriterPos = (bufWriterPos + value.length) >>> 0;
      list.push(new UrlParam(name, nameHash, value));
    }
    return new QueryStringMap({ kind: CowKind.Owned, value: buf }, list);
  }
}

/**
 * Hard cap on parsed query-string parameters, enforced in `init` /
 * `initWithScanner` so the fixed-size `VisitedMap` bitset is never indexed
 * out of bounds.
 */
const MAX_QUERY_STRING_PARAMS: usize = 0x800;

class UrlIterator implements Value {
  constructor(
    public i: usize,
    readonly map: QueryStringMap,
    readonly visited: Inline<Lasting<u64[]>, 32>,
  ) {}

  static init(map: QueryStringMap): UrlIterator {
    "use inline";
    return new UrlIterator(0, map, arrayBitSetInitEmpty_204832().slice());
  }

  next(this: Pinned<UrlIterator>, target: Lasting<Bytes[]>): IteratorResult | null {
    while (this.i < this.map.list.length && arrayBitSetIsSet(this.visited, this.i, 32)) this.i++;
    if (this.i >= this.map.list.length) return null;
    const list = this.map.list;
    const hash = list.room[this.i].nameHash;
    const nameSlice = list.room[this.i].name;
    const name = this.map.str(nameSlice);
    target[0] = this.map.str(list.room[this.i].value);
    arrayBitSetSet(this.visited, this.i, 32);
    this.i++;
    const remainder = subarray(list.room, this.i, list.length);
    let targetI: usize = 1;
    let currentI: usize = 0;
    for (;;) {
      const nextIndex = positionFrom(currentI, remainder.length, i => remainder[i].nameHash === hash);
      if (nextIndex === null) break;
      const realI = currentI + nextIndex + this.i;
      arrayBitSetSet(this.visited, realI, 32);
      target[targetI] = this.map.str(remainder[currentI + nextIndex].value);
      targetI++;
      currentI += nextIndex + 1;
      if (targetI >= target.length) return new IteratorResult(name, subarray(target, 0, targetI));
      if (realI + 1 >= this.map.list.length) return new IteratorResult(name, subarray(target, 0, targetI));
    }
    return new IteratorResult(name, subarray(target, 0, targetI));
  }
}

export class IteratorResult implements Value {
  constructor(
    readonly name: Bytes,
    readonly values: Lasting<Bytes[]>,
  ) {}
}

export const enum DecodeErrorKind {
  DecodingError,
  Write,
}
export type DecodeError =
  { readonly kind: DecodeErrorKind.DecodingError } | { readonly kind: DecodeErrorKind.Write; readonly value: CoreError };

function decodeErrorFrom(e: CoreError): DecodeError {
  return { kind: DecodeErrorKind.Write, value: e };
}

export function errorFrom(e: DecodeError): UrlErrorError {
  "use inline";
  if (e.kind === DecodeErrorKind.DecodingError) return { kind: ErrorKind.DecodingError };
  const inner = e.value;
  return { kind: ErrorKind.Core, value: inner };
}

function percentEncodingDecode<U>(writer: U, input: Bytes, writeAll: (sliceCursor: U, bytes: Bytes) => void): u32 {
  return percentEncodingDecodeFaultTolerant<U, false>(writer, input, false, writeAll);
}

/**
 * Decode percent-encoded input into allocated memory.
 * Caller owns the returned slice.
 */
export function percentEncodingDecodeAlloc(input: Bytes): Bytes {
  "use inline";
  // Allocate enough space - decoded will be at most input.len bytes
  const buf = pinned(new Buf(input.length));
  // errdefer allocator.free(buf) — Vec drops automatically on error
  const len = percentEncodingDecode(buf, input, vecWriteAll);
  buf.truncate(len);
  return buf.bytes();
}

/**
 * Decode percent-encoded `input` into the caller-provided `out` buffer.
 * Returns number of bytes written. `out.len()` must be >= `input.len()`.
 */
export function percentEncodingDecodeInto(out: Bytes, input: Bytes): u32 {
  "use inline";
  const w = SliceCursor.new(out);
  return percentEncodingDecode(w, input, sliceCursorWriteAll);
}

/** WHATWG percent-decode, which cannot fail: a `%` that no two hex digits follow stays. */
export function percentEncodingDecodeLenientAlloc(input: Bytes): Bytes {
  const out = pinned(new Buf(input.length));
  let rest = input;
  for (;;) {
    const percent = indexOfCharUsize(rest, ch("%"));
    if (percent === null) break;
    out.add(cut(rest, 0, percent));
    rest = cut(rest, percent);
    if (rest.length >= 3 && rest[0] === ch("%")) {
      const hi = rest[1];
      const lo = rest[2];
      const byte = hexPairValue(hi, lo);
      if (byte !== null) {
        out.push(byte);
        rest = cut(rest, 3);
        continue;
      }
    }
    out.push(ch("%"));
    rest = cut(rest, 1);
  }
  out.add(rest);
  return out.bytes();
}

export function percentEncodingDecodeFaultTolerant<W, FAULT_TOLERANT extends Exact<boolean>>(
  writer: W,
  input: Bytes,
  faultTolerant: FAULT_TOLERANT,
  writeAll: (sliceCursor: W, bytes: Bytes) => void,
): u32 {
  let i: usize = 0;
  let written: u32 = 0;
  // unlike JavaScript's decodeURIComponent, we are not handling invalid surrogate pairs
  // we are assuming the input is valid ascii
  while (i < input.length) {
    if (input[i] === ch("%")) {
      if (faultTolerant) {
        if (!(i + 3 <= input.length && isAsciiHexDigit(input[i + 1]) && isAsciiHexDigit(input[i + 2]))) {
          // i do not feel good about this
          // create-react-app's public/index.html uses %PUBLIC_URL% in various tags
          // This is an invalid %-encoded string, intended to be swapped out at build time by webpack-html-plugin
          // We don't process HTML, so rewriting this URL path won't happen
          // But we want to be a little more fault tolerant here than just throwing up an error for something that works in other tools
          // So we just skip over it
          if (i + 11 < input.length && isText(cut(input, i + 1, i + 1 + 11), "PUBLIC_URL%")) {
            i += 12;
            continue;
          }
          throw new ThrownDecodeError({ kind: DecodeErrorKind.DecodingError });
        }
      } else if (!(i + 3 <= input.length && isAsciiHexDigit(input[i + 1]) && isAsciiHexDigit(input[i + 2]))) {
        throw new ThrownDecodeError({ kind: DecodeErrorKind.DecodingError });
      }
      try {
        writeByte(writer, ((toAsciiHexValue(input[i + 1]) << 4) & 255) | toAsciiHexValue(input[i + 2]), writeAll);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        throw new ThrownDecodeError(decodeErrorFrom(e.error));
      }
      i += 3;
      written = (written + 1) >>> 0;
      continue;
    }
    const start = i;
    i++;
    // scan ahead assuming .write_all is faster than .write_byte one at a time
    while (i < input.length && input[i] !== ch("%")) i++;
    try {
      writeAll(writer, cut(input, start, i));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      throw new ThrownDecodeError(decodeErrorFrom(e.error));
    }
    const x = i - start;
    written = (written + x) >>> 0;
  }
  return written;
}

class ScannerResult implements Value {
  constructor(
    readonly nameNeedsDecoding: boolean,
    readonly valueNeedsDecoding: boolean,
    readonly name: StringPointer,
    readonly value: StringPointer,
  ) {}

  rawName(queryString: Bytes): Bytes {
    "use inline";
    if (this.name.length > 0) return cut(queryString, this.name.offset, this.name.offset + this.name.length);
    return NOTHING;
  }

  rawValue(queryString: Bytes): Bytes {
    "use inline";
    if (this.value.length > 0) return cut(queryString, this.value.offset, this.value.offset + this.value.length);
    return NOTHING;
  }
}

export class CombinedScanner implements Value {
  constructor(
    readonly query: Inline<Pinned<Scanner>>,
    readonly pathname: Inline<Pinned<PathnameScanner>>,
  ) {}

  static init(queryString: Bytes, pathname: Bytes, routename: Bytes, urlParams: Lasting<RouteParamParam[]>): CombinedScanner {
    "use inline";
    return new CombinedScanner(Scanner.init(queryString), PathnameScanner.init(pathname, routename, urlParams));
  }

  reset(this: Pinned<CombinedScanner>): void {
    "use inline";
    this.query.reset();
    this.pathname.reset();
  }
}

class PathnameScanner implements Value {
  constructor(
    public params: Lasting<RouteParamParam[]>,
    readonly pathname: Bytes,
    readonly routename: Bytes,
    public i: usize,
  ) {}

  isDone(this: Pinned<PathnameScanner>): boolean {
    return this.params.length <= this.i;
  }

  reset(this: Pinned<PathnameScanner>): void {
    this.i = 0;
  }

  static init(pathname: Bytes, routename: Bytes, params: Lasting<RouteParamParam[]>): PathnameScanner {
    return new PathnameScanner(params, pathname, routename, /* i */ 0);
  }

  next(this: Pinned<PathnameScanner>): ScannerResult | null {
    if (this.isDone()) return null;
    const param = this.params[this.i];
    const { name, value } = param;
    this.i++;
    return new ScannerResult(/* nameNeedsDecoding */ false, /* valueNeedsDecoding */ false, name, value);
  }
}

class Scanner implements Value {
  constructor(
    public queryString: Bytes,
    public i: usize,
    readonly start: usize,
  ) {}

  static init(queryString: Bytes): Scanner {
    "use inline";
    if (queryString.length !== 0 && queryString[0] === ch("?")) return new Scanner(queryString, 1, 1);
    return new Scanner(queryString, 0, 0);
  }

  reset(this: Pinned<Scanner>): void {
    this.i = this.start;
  }

  /** Get the next query string parameter without allocating memory. */
  next(this: Pinned<Scanner>): ScannerResult | null {
    let relativeI: usize = 0;
    // `relativeI` is added to `this.i` at every return point.
    // reuse stack space
    // otherwise we'd recursively call the function
    outer: for (;;) {
      if (this.i >= this.queryString.length) {
        this.i += relativeI;
        return null;
      }
      const slice = cut(this.queryString, this.i);
      relativeI = 0;
      let name: StringPointer = new StringPointer(this.i, 0);
      let value: StringPointer = new StringPointer(0, 0);
      let nameNeedsDecoding: boolean = false;
      while (relativeI < slice.length) {
        const char = slice[relativeI];
        switch (char) {
          case ch("="): {
            name = name.withLength(relativeI);
            relativeI++;
            const x = relativeI + this.i;
            value = value.withOffset(x);
            const offset = relativeI;
            let valueNeedsDecoding: boolean = false;
            while (relativeI < slice.length && slice[relativeI] !== ch("&")) {
              valueNeedsDecoding = valueNeedsDecoding || holdsFor(slice[relativeI], item => item === 37 || item === 43);
              relativeI++;
            }
            const x2 = relativeI - offset;
            value = value.withLength(x2);
            this.i += relativeI;
            // If the name is empty and it's just a value, skip it.
            // This is kind of an opinion. But, it's hard to see where that might be intentional.
            if (name.length === 0) continue outer;
            return new ScannerResult(nameNeedsDecoding, valueNeedsDecoding, name, value);
          }
          case ch("%"):
          case ch("+"):
            nameNeedsDecoding = true;
            break;
          case ch("&"):
            // key&
            if (relativeI > 0) {
              name = name.withLength(relativeI);
              this.i += relativeI;
              return new ScannerResult(nameNeedsDecoding, /* valueNeedsDecoding */ false, name, value);
            }
            // &&&&&&&&&&&&&key=value
            while (relativeI < slice.length && slice[relativeI] === ch("&")) relativeI++;
            // reuse stack space
            this.i += relativeI;
            continue outer;
        }
        relativeI++;
      }
      if (relativeI === 0) {
        this.i += relativeI;
        return null;
      }
      name = name.withLength(relativeI);
      this.i += relativeI;
      return new ScannerResult(nameNeedsDecoding, /* valueNeedsDecoding */ false, name, value);
    }
  }
}

export class ThrownDecodeError {
  constructor(readonly error: DecodeError) {}
}
