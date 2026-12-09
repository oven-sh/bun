"use dough";
// The URL Standard
import { findStopByte, latin1, staleBytes, storeLatin1, widest, withLatin1, withUnits } from "dough";
import { sameLength } from "../simd/scan.ts";
import { endsInNumber, ipv4, ipv6 } from "./hosts.ts";
import { domainToAscii } from "./idna.ts";
import { asItIs } from "./usual.ts";
import { classes, HEX, Is, isPlainAscii, lower, reading, unescape } from "./sets.ts";

export const enum Scheme {
  Other,
  Http,
  Https,
  Ws,
  Wss,
  Ftp,
  File,
}

export const enum Part {
  Scheme,
  User,
  Password,
  Host,
  Hostname,
  Port,
  Path,
  Query,
  Hash,
}

const PORTS = new Int32Array([-1, 80, 443, 80, 443, 21, -1]);
const NOTHING = new Uint8Array(0);
const DIGITS = new Uint8Array([48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 97, 98, 99, 100, 101, 102]);
let usual: PerThread<Lasting<Uint8Array> | null> = null;
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** `scheme:` `//` `user` `:password` `@` `host` `:port` `/.` `path` `?query` `#hash` */
export class Url {
  href = "";
  scheme = Scheme.Other;
  hasHost = false;
  isOpaque = false;
  schemeEnd: u32 = 0;
  userEnd: u32 = 0;
  passwordEnd: u32 = 0;
  hostStart: u32 = 0;
  hostEnd: u32 = 0;
  portEnd: u32 = 0;
  pathStart: u32 = 0;
  pathEnd: u32 = 0;
  queryEnd: u32 = 0;

  get protocol(): string {
    return this.href.slice(0, this.schemeEnd + 1);
  }

  get username(): string {
    return this.hasHost ? this.href.slice(this.schemeEnd + 3, this.userEnd) : "";
  }

  get password(): string {
    return this.href.slice(Math.min(this.userEnd + 1, this.passwordEnd), this.passwordEnd);
  }

  get host(): string {
    return this.href.slice(this.hostStart, this.portEnd);
  }

  get hostname(): string {
    return this.href.slice(this.hostStart, this.hostEnd);
  }

  get port(): string {
    return this.href.slice(Math.min(this.hostEnd + 1, this.portEnd), this.portEnd);
  }

  get pathname(): string {
    return this.href.slice(this.pathStart, this.pathEnd);
  }

  get search(): string {
    return this.queryEnd > this.pathEnd + 1 ? this.href.slice(this.pathEnd, this.queryEnd) : "";
  }

  get hash(): string {
    return this.href.length > this.queryEnd + 1 ? this.href.slice(this.queryEnd) : "";
  }

  get hasCredentials(): boolean {
    return this.hasHost && this.hostStart > this.schemeEnd + 3;
  }

  /** Null for what has none of its own */
  get origin(): string | null {
    if (this.scheme === Scheme.Other || this.scheme === Scheme.File) return null;
    return this.hasCredentials ? this.protocol + "//" + this.host : this.href.slice(0, this.portEnd);
  }
}

function schemeOf(s: Uint8Array): Scheme {
  const n = s.length;
  if (n < 2 || n > 5) return Scheme.Other;
  if (s[0] === 119) return s[1] !== 115 || n > 3 ? Scheme.Other : n === 2 ? Scheme.Ws : s[2] === 115 ? Scheme.Wss : Scheme.Other;
  if (n === 3) return s[0] === 102 && s[1] === 116 && s[2] === 112 ? Scheme.Ftp : Scheme.Other;
  if (n === 4 && s[0] === 102) return s[1] === 105 && s[2] === 108 && s[3] === 101 ? Scheme.File : Scheme.Other;
  if (n === 2 || s[0] !== 104 || s[1] !== 116 || s[2] !== 116 || s[3] !== 112) return Scheme.Other;
  return n === 4 ? Scheme.Http : s[4] === 115 ? Scheme.Https : Scheme.Other;
}

function isLetter(c: u8): boolean {
  return ((c | 32) - 97) >>> 0 < 26;
}

/** Where the scheme at the start ends */
function afterScheme(s: Uint8Array): usize {
  let i = 0;
  if (s.length > 0 && isLetter(s[0])) while (i < s.length && (classes[s[i]] & Is.InScheme) !== 0) i++;
  return i;
}

function isDrive(s: Uint8Array): boolean {
  return s.length === 2 && isLetter(s[0]) && (s[1] === 58 || s[1] === 124);
}

function startsWithDrive(s: Uint8Array): boolean {
  return isDrive(s.subarray(0, 2)) && (s.length === 2 || (classes[s[2]] & Is.Slash) !== 0);
}

function isLocalhost(s: Uint8Array): boolean {
  return s.length === 9 && latin1(s) === "localhost";
}

/** 1 for `.`, 2 for `..`, or 0 */
function dots(s: Uint8Array): int {
  let count = 0;
  for (let i = 0; i < s.length; count++) {
    if (s[i] === 46) i++;
    else if (s[i] === 37 && i + 2 < s.length && s[i + 1] === 50 && (s[i + 2] | 32) === 101) i += 3;
    else return 0;
  }
  return count <= 2 ? count : 0;
}

function hasPrefixOfIdna(host: Uint8Array): boolean {
  for (let i = 2; i + 1 < host.length; i++) {
    if (host[i] === 45 && host[i + 1] === 45 && host[i - 1] === 110 && host[i - 2] === 120 && (i === 2 || host[i - 3] === 46)) return true;
  }
  return false;
}

/** `c` or `#` */
function nextOf(s: Uint8Array, from: usize, c: u8): usize {
  let i = findStopByte(s, from, c, 35, 1);
  while (i < s.length && s[i] === 0) i = findStopByte(s, i + 1, c, 35, 1);
  return i;
}

function withoutBreaks(s: Uint8Array): Uint8Array {
  const out = new Uint8Array(s.length);
  let n = 0;
  for (const c of s) if (c !== 9 && c !== 10 && c !== 13) out[n++] = c;
  return out.slice(0, n);
}

/** What does not fit in `out` is counted, and makes it fail in the end. */
class Draft implements Value {
  readonly url = new Url();
  private n: usize = 0;
  /** A domain that takes IDNA */
  unmapped: string | null = null;
  readsAscii = false;
  private hadUser = false;

  constructor(
    private readonly out: Lasting<Uint8Array>,
    private readonly mapped: string | null,
  ) {}

  private get isSpecial(): boolean {
    return this.url.scheme !== Scheme.Other;
  }

  private isSlash(c: u8): boolean {
    return c === 47 || (c === 92 && this.isSpecial);
  }

  private put(c: u8): void {
    if (this.n < this.out.length) this.out[this.n] = c;
    this.n++;
  }

  private copy(s: Uint8Array): void {
    if (this.n + s.length <= this.out.length) this.out.set(s, this.n);
    this.n += s.length;
  }

  private decimal(n: u32): void {
    for (const unit of [10000, 1000, 100, 10, 1] as const) if (n >= unit || unit === 1) this.put(DIGITS[Math.trunc(n / unit) % 10]);
  }

  /** Up to the first byte that is `stop`. It says where that is. */
  private escape(s: Uint8Array, from: usize, set: u16, stop: u16): usize {
    const out = this.out;
    let n = this.n;
    let i = from;
    for (; i < s.length; i++) {
      const c = s[i];
      const is = classes[c];
      if (n + 3 > out.length) {
        n += 3;
      } else if ((is & (set | stop)) === 0) {
        out[n++] = c;
      } else if ((is & stop) !== 0 && this.isSlash(c)) {
        break;
      } else if ((is & set) === 0) {
        out[n++] = c;
      } else {
        out[n] = 37;
        out[n + 1] = HEX[c >> 4];
        out[n + 2] = HEX[c & 15];
        n += 3;
      }
    }
    this.n = n;
    return i;
  }

  /** It says what kinds of bytes there were. */
  private lowered(s: Uint8Array): u16 {
    const out = this.out.subarray(this.n, this.n + s.length);
    let seen = 0;
    for (let i = 0; i < s.length && i < out.length; i++) {
      seen |= classes[s[i]];
      out[i] = lower[s[i]];
    }
    this.n += s.length;
    return seen;
  }

  private scheme(s: Uint8Array): void {
    this.lowered(s);
    this.url.scheme = schemeOf(this.out.subarray(0, this.n));
    this.url.schemeEnd = this.n;
    this.put(58);
    this.noHost();
  }

  private noHost(): void {
    const url = this.url;
    url.userEnd = url.passwordEnd = url.hostStart = url.hostEnd = url.portEnd = url.pathStart = this.n;
  }

  private credentials(user: Uint8Array, password: Uint8Array): void {
    const url = this.url;
    url.hasHost = true;
    this.put(47);
    this.put(47);
    this.escape(user, 0, Is.User, 0);
    url.userEnd = this.n;
    if (password.length > 0) this.put(58);
    this.escape(password, 0, Is.User, 0);
    url.passwordEnd = this.n;
    if (user.length + password.length > 0) this.put(64);
    url.hostStart = url.hostEnd = url.portEnd = url.pathStart = this.n;
  }

  private address6(s: Uint8Array): boolean {
    const pieces = new Uint16Array(8);
    if (s[s.length - 1] !== 93 || !ipv6(s.subarray(1, s.length - 1), pieces)) return false;
    let gap = -1;
    let zeros = 1;
    for (let i = 0, run = 0; i < 8; i++) {
      run = pieces[i] === 0 ? run + 1 : 0;
      if (run <= zeros) continue;
      zeros = run;
      gap = i + 1 - run;
    }
    this.put(91);
    for (let i = 0; i < 8; i++) {
      if (i === gap) {
        if (i === 0) this.put(58);
        this.put(58);
        i += zeros - 1;
        continue;
      }
      for (let shift = 12; shift >= 0; shift -= 4) if (pieces[i] >> shift !== 0 || shift === 0) this.put(DIGITS[(pieces[i] >> shift) & 15]);
      if (i < 7) this.put(58);
    }
    this.put(93);
    return true;
  }

  /** -1 if it fails */
  private domainAgain(s: Uint8Array, start: usize): int {
    "use cold";
    this.n = start;
    const mapped = this.mapped;
    if (mapped !== null) return reading(mapped, false, bytes => (bytes.length === 0 ? -1 : this.lowered(bytes)));
    const all = new Uint8Array(s.length);
    const plain = all.subarray(0, unescape(s, all, false));
    const seen = this.lowered(plain);
    if (plain.every(c => c < 128) && !hasPrefixOfIdna(this.out.subarray(start, this.n))) return seen;
    this.unmapped = decoder.decode(plain);
    return -1;
  }

  private domain(s: Uint8Array): boolean {
    const start = this.n;
    let seen: int = this.lowered(s);
    const isEncoded = (seen & Is.Dash) !== 0 && hasPrefixOfIdna(this.out.subarray(start, this.n));
    if (isEncoded || (seen & Is.Mapped) !== 0) seen = this.domainAgain(s, start);
    if (seen < 0 || (seen & Is.NotInDomain) !== 0) return false;
    if (!endsInNumber(this.out.subarray(start, this.n))) return true;
    const address = ipv4(this.out.subarray(start, this.n));
    if (address < 0) return false;
    this.n = start;
    for (let shift = 24; shift >= 0; shift -= 8) {
      this.decimal((address >>> shift) & 255);
      if (shift > 0) this.put(46);
    }
    return true;
  }

  private opaqueHost(s: Uint8Array): boolean {
    this.escape(s, 0, Is.Control, 0);
    return s.every(c => (classes[c] & Is.NotInHost) === 0);
  }

  private host(s: Uint8Array): boolean {
    const url = this.url;
    if (s.length > 0 && !(s[0] === 91 ? this.address6(s) : this.isSpecial ? this.domain(s) : this.opaqueHost(s))) return false;
    if (url.scheme === Scheme.File && isLocalhost(this.out.subarray(url.hostStart, this.n))) this.n = url.hostStart;
    url.hostEnd = url.portEnd = url.pathStart = this.n;
    return true;
  }

  private port(digits: Uint8Array): boolean {
    let port: u32 = 0;
    for (const c of digits) {
      if (c < 48 || c > 57) return false;
      port = Math.min(port * 10 + c - 48, 65536);
    }
    if (port > 65535) return false;
    if (digits.length === 0 || port === PORTS[this.url.scheme]) return true;
    this.put(58);
    this.decimal(port);
    this.url.portEnd = this.url.pathStart = this.n;
    return true;
  }

  private shorten(): void {
    const start = this.url.pathStart;
    const out = this.out;
    let n = this.n;
    if (n > out.length || (this.url.scheme === Scheme.File && n === start + 3 && isLetter(out[start + 1]) && out[start + 2] === 58)) return;
    while (n > start && out[--n] !== 47);
    this.n = n;
  }

  /** `s` starts after the first slash. */
  private appendPath(s: Uint8Array): void {
    for (let from = 0; from <= s.length; ) {
      const start = this.n;
      this.put(47);
      const end = this.escape(s, from, Is.Path, Is.Slash);
      const count = end > from && end - from <= 6 && (s[from] === 46 || s[from] === 37) ? dots(s.subarray(from, end)) : 0;
      if (count > 0) {
        this.n = start;
        if (count === 2) this.shorten();
        if (end === s.length) this.put(47);
      } else if (this.url.scheme === Scheme.File && start === this.url.pathStart && isDrive(s.subarray(from, end))) {
        this.n--;
        this.put(58);
      }
      from = end + 1;
    }
  }

  private startPath(s: Uint8Array): void {
    if (s.length > 0 || this.isSpecial) this.appendPath(s.subarray(s.length > 0 && this.isSlash(s[0]) ? 1 : 0));
  }

  /** Bun has no empty path between a host with a user and a query or a hash. */
  private fillPath(): void {
    if (this.n === this.url.pathStart) this.put(47);
  }

  private endPath(): void {
    const url = this.url;
    const start = url.pathStart;
    if (!url.hasHost && !url.isOpaque && this.n >= start + 2 && this.n + 2 <= this.out.length && this.out[start + 1] === 47) {
      this.out.copyWithin(start + 2, start, this.n);
      this.out[start + 1] = 46;
      url.pathStart = start + 2;
      this.n += 2;
    }
    url.pathEnd = url.queryEnd = this.n;
  }

  private query(s: Uint8Array): void {
    this.put(63);
    this.escape(s, 0, this.isSpecial ? Is.SpecialQuery : Is.Query, 0);
    this.url.queryEnd = this.n;
  }

  private hash(s: Uint8Array): void {
    this.put(35);
    this.escape(s, 0, Is.Fragment, 0);
  }

  /** `s` starts after the slashes. */
  private fromAuthority(s: Uint8Array): boolean {
    let at = -1;
    let split = -1;
    let colon = -1;
    let isInside = false;
    let end = 0;
    for (; end < s.length; end++) {
      const c = s[end];
      if ((classes[c] & Is.Delimiter) === 0) continue;
      if (this.isSlash(c)) break;
      if (c === 58 && split < 0) split = end;
      if (c === 58 && colon < 0 && !isInside) colon = end;
      if (c === 64) {
        at = end;
        colon = -1;
      }
      if (c !== 58 && c !== 92) isInside = c === 91;
    }
    const userEnd = split >= 0 && split < at ? split : Math.max(at, 0);
    this.credentials(s.subarray(0, userEnd), s.subarray(userEnd + 1, Math.max(at, 0)));
    const name = s.subarray(at + 1, colon < 0 ? end : colon);
    this.hadUser = at >= 0;
    if (name.length === 0 && (at >= 0 || colon >= 0 || this.isSpecial)) return false;
    if (!this.host(name) || (colon >= 0 && !this.port(s.subarray(colon + 1, end)))) return false;
    this.startPath(s.subarray(end));
    return true;
  }

  private afterSlashes(s: Uint8Array): usize {
    let i = 0;
    while (i < s.length && this.isSlash(s[i])) i++;
    return i;
  }

  /** `old` is what `from` spells. The schemes are as long as each other. */
  private sameAuthority(from: Url, old: Uint8Array): void {
    const url = this.url;
    this.copy(old.subarray(from.schemeEnd + 1, from.portEnd));
    url.hasHost = from.hasHost;
    url.userEnd = from.userEnd;
    url.passwordEnd = from.passwordEnd;
    url.hostStart = from.hostStart;
    url.hostEnd = from.hostEnd;
    url.portEnd = url.pathStart = from.portEnd;
  }

  private inheritPath(s: Uint8Array, base: Url, old: Uint8Array): void {
    if (this.url.scheme !== Scheme.File || !startsWithDrive(s)) this.copy(old.subarray(base.pathStart, base.pathEnd));
    if (s.length === 0) return;
    this.shorten();
    this.appendPath(s);
  }

  private relative(s: Uint8Array, base: Url, old: Uint8Array): boolean {
    const slashes = this.afterSlashes(s);
    if (slashes >= 2) return this.fromAuthority(s.subarray(this.isSpecial ? slashes : 2));
    this.sameAuthority(base, old);
    if (slashes === 1) this.appendPath(s.subarray(1));
    else this.inheritPath(s, base, old);
    return true;
  }

  private file(s: Uint8Array, base: Url | null, old: Uint8Array): boolean {
    const slashes = this.afterSlashes(s);
    if (slashes < 2 && base !== null && base.scheme === Scheme.File) {
      this.sameAuthority(base, old);
      const first = old.subarray(base.pathStart, base.pathEnd);
      if (slashes === 0) this.inheritPath(s, base, old);
      else if (!startsWithDrive(s.subarray(1)) && startsWithDrive(first.subarray(1)) && first[2] === 58) this.copy(first.subarray(0, 3));
      if (slashes === 1) this.appendPath(s.subarray(1));
      return true;
    }
    this.credentials(NOTHING, NOTHING);
    let end = slashes < 2 ? 0 : 2;
    if (end === 2) while (end < s.length && !this.isSlash(s[end])) end++;
    if (isDrive(s.subarray(2, end))) this.appendPath(s.subarray(2));
    else if (this.host(s.subarray(2, end))) this.startPath(s.subarray(end));
    else return false;
    return true;
  }

  private opaquePath(s: Uint8Array): void {
    this.url.isOpaque = true;
    const plain = this.readsAscii ? findStopByte(s, 0, 127, 127, 32) : 0;
    this.copy(s.subarray(0, plain));
    this.escape(s, plain, Is.Control, 0);
    if (s.length === 0 || s[s.length - 1] !== 32) return;
    this.n--;
    this.escape(s, s.length - 1, Is.Path, 0);
  }

  /** `s` has neither the scheme nor the query nor the hash. */
  private middle(s: Uint8Array, base: Url | null, old: Uint8Array, hadScheme: boolean): boolean {
    if (this.url.scheme === Scheme.File) return this.file(s, base, old);
    if (base !== null && (!hadScheme || (this.isSpecial && base.scheme === this.url.scheme))) return this.relative(s, base, old);
    const slashes = this.afterSlashes(s);
    if (this.isSpecial || slashes >= 2) return this.fromAuthority(s.subarray(this.isSpecial ? slashes : 2));
    if (slashes === 1) this.appendPath(s.subarray(1));
    else this.opaquePath(s);
    return true;
  }

  /** `s` is trimmed and has no tabs or newlines. */
  parse(s: Uint8Array, base: Url | null, old: Uint8Array): boolean {
    const colon = afterScheme(s);
    const hasScheme = colon > 0 && colon < s.length && s[colon] === 58;
    const start = hasScheme ? colon + 1 : 0;
    const end = nextOf(s, start, 63);
    const hash = nextOf(s, end, 35);
    if (hasScheme) this.scheme(s.subarray(0, colon));
    else if (base === null || (base.isOpaque && (hash > 0 || s.length === 0))) return false;
    else this.scheme(old.subarray(0, base.schemeEnd));
    if (!hasScheme && base !== null && base.isOpaque) {
      this.url.isOpaque = true;
      this.copy(old.subarray(base.pathStart, base.pathEnd));
    } else if (!this.middle(s.subarray(start, end), base, old, hasScheme)) {
      return false;
    }
    if (this.hadUser && end < s.length) this.fillPath();
    this.endPath();
    const isRelative = base !== null && (!hasScheme || (this.isSpecial && base.scheme === this.url.scheme));
    if (end < hash) this.query(s.subarray(end + 1, hash));
    else if (end === start && base !== null && isRelative) this.sameQuery(base, old);
    if (hash < s.length) this.hash(s.subarray(hash + 1));
    return true;
  }

  private sameQuery(from: Url, old: Uint8Array): void {
    this.copy(old.subarray(from.pathEnd, from.queryEnd));
    this.url.queryEnd = this.n;
  }

  private changedHost(from: Url, old: Uint8Array, s: Uint8Array, takesPort: boolean): boolean {
    let end = 0;
    let colon = -1;
    for (let isInside = false; end < s.length && !this.isSlash(s[end]) && s[end] !== 63 && s[end] !== 35; end++) {
      if (s[end] === 91 || s[end] === 93) isInside = s[end] === 91;
      if (s[end] === 58 && colon < 0 && !isInside && from.scheme !== Scheme.File) colon = end;
    }
    const name = s.subarray(0, colon < 0 ? end : colon);
    if (colon >= 0 && (!takesPort || colon === 0)) return false;
    const needsName = from.scheme !== Scheme.File && (this.isSpecial || from.hasCredentials || from.portEnd > from.hostEnd);
    if (name.length === 0 && needsName) return false;
    return this.host(name) && this.changedPort(from, old, colon < 0 ? NOTHING : s.subarray(colon + 1, end));
  }

  /** The digits at the start count, if they are a port. */
  private changedPort(from: Url, old: Uint8Array, s: Uint8Array): boolean {
    let digits = 0;
    while (digits < s.length && s[digits] >= 48 && s[digits] <= 57) digits++;
    return (digits > 0 && this.port(s.subarray(0, digits))) || this.port(old.subarray(from.hostEnd + 1, from.portEnd));
  }

  private changedAuthority(from: Url, old: Uint8Array, part: Part, s: Uint8Array): boolean {
    const isHost = part === Part.Host || part === Part.Hostname;
    if (!from.hasHost && !isHost) return true;
    const user = from.hasHost ? old.subarray(from.schemeEnd + 3, from.userEnd) : NOTHING;
    this.credentials(part === Part.User ? s : user, part === Part.Password ? s : old.subarray(from.userEnd + 1, from.passwordEnd));
    if (isHost) return this.changedHost(from, old, s, part === Part.Host);
    this.copy(old.subarray(from.hostStart, from.hostEnd));
    this.url.hostEnd = this.url.portEnd = this.url.pathStart = this.n;
    return (part === Part.Port && s.length === 0) || this.changedPort(from, old, part === Part.Port ? s : NOTHING);
  }

  private changedScheme(from: Url, s: Uint8Array): boolean {
    const end = afterScheme(s);
    if (end === 0 || (end < s.length && s[end] !== 58)) return false;
    this.scheme(s.subarray(0, end));
    if (this.isSpecial !== (from.scheme !== Scheme.Other)) return false;
    if (this.url.scheme === Scheme.File && (from.hasCredentials || from.portEnd > from.hostEnd)) return false;
    return from.scheme !== Scheme.File || from.hostEnd > from.hostStart;
  }

  /** An empty query or hash is none if `removes`. */
  change(from: Url, old: Uint8Array, part: Part, s: Uint8Array, removes: boolean): boolean {
    if (from.isOpaque && (part === Part.Host || part === Part.Hostname || part === Part.Path)) return false;
    const isForHosts = part === Part.User || part === Part.Password || part === Part.Port;
    if (isForHosts && (from.hostEnd === from.hostStart || from.scheme === Scheme.File)) return false;
    if (part !== Part.Scheme) this.scheme(old.subarray(0, from.schemeEnd));
    else if (!this.changedScheme(from, s)) return false;
    if (part >= Part.Path) this.sameAuthority(from, old);
    else if (!this.changedAuthority(from, old, part, s)) return false;
    this.url.isOpaque = from.isOpaque;
    if (part !== Part.Path) this.copy(old.subarray(from.pathStart, from.pathEnd));
    else this.startPath(s);
    if (part === Part.Path && !from.hasHost) this.fillPath();
    const hasQuery = part === Part.Query ? !removes : from.queryEnd > from.pathEnd;
    if (this.url.hasCredentials && (hasQuery || (part === Part.Hash ? !removes : old.length > from.queryEnd))) this.fillPath();
    this.endPath();
    if (part !== Part.Query) this.sameQuery(from, old);
    else if (!removes) this.query(s);
    if (part !== Part.Hash) this.copy(old.subarray(from.queryEnd));
    else if (!removes) this.hash(s);
    return true;
  }

  /** `text` is taken if `bytes`, which are its own, are the result. */
  finish(text: string, bytes: Uint8Array): Url | null {
    if (this.n > this.out.length) return null;
    const made = this.out.subarray(0, this.n);
    this.url.href = bytes.length === this.n && this.n === text.length && sameLength(made, bytes) === this.n ? text : latin1(made);
    return this.url;
  }
}

const MOST = 1 << 30;
const LONGEST_MAPPED = 2048;

function draftFor(given: int, old: string, mapped: string | null): Draft {
  const room = Math.min(given * 3 + old.length + (mapped?.length ?? 0) + 64, MOST - 1);
  if (room <= 4096) return new Draft((usual ??= new Uint8Array(4096)), mapped);
  return new Draft(staleBytes(room), mapped);
}

function spelled<R>(href: string, use: (bytes: Uint8Array) => R): R {
  return withUnits(href, use, () => use(NOTHING));
}

function withoutTabs<R>(s: Uint8Array, use: (s: Uint8Array) => R): R {
  return findStopByte(s, 0, 9, 9, 14) === s.length ? use(s) : use(withoutBreaks(s));
}

/** `attempt` gives the domain if it has to be mapped first. */
function mapping(attempt: (mapped: string | null) => Url | string | null): Url | null {
  const first = attempt(null);
  if (typeof first !== "string") return first;
  const mapped = domainToAscii(first);
  if (mapped === null || (mapped.length > LONGEST_MAPPED && !isPlainAscii(first))) return null;
  const url = attempt(mapped);
  return typeof url === "string" ? null : url;
}

/** The caller has seen to it that there is room for nine bytes for each unit. */
export function parseUrl(text: string, base: Url | null): Url | null {
  "use no js";
  const usual = withLatin1(text, bytes => widest(d => asItIs(d, text, bytes)));
  return usual ?? mapping(mapped => parseWith(text, base, mapped));
}

function parseWith(text: string, base: Url | null, mapped: string | null): Url | string | null {
  const isPlain = isPlainAscii(text);
  return reading(text, isPlain, bytes => {
    let start = 0;
    let end = bytes.length;
    while (start < end && bytes[start] <= 32) start++;
    while (start < end && bytes[end - 1] <= 32) end--;
    const draft = draftFor(end - start, base?.href ?? "", mapped);
    draft.readsAscii = isPlain;
    const isValid = withoutTabs(bytes.subarray(start, end), s => spelled(base?.href ?? "", old => draft.parse(s, base, old)));
    return isValid ? draft.finish(text, isPlain ? bytes : NOTHING) : draft.unmapped;
  });
}

/** Null if it stays as it is */
export function changedUrl(from: Url, part: Part, text: string): Url | null {
  "use no js";
  return mapping(mapped => changeWith(from, part, text, mapped));
}

function changeWith(from: Url, part: Part, text: string, mapped: string | null): Url | string | null {
  return reading(text, isPlainAscii(text), bytes => {
    const draft = draftFor(bytes.length, from.href, mapped);
    const first = bytes.length > 0 && bytes[0] === (part === Part.Query ? 63 : part === Part.Hash ? 35 : 256) ? 1 : 0;
    const change = (s: Uint8Array): boolean => spelled(from.href, old => draft.change(from, old, part, s, bytes.length === 0));
    if (part === Part.Port && bytes.length > 0 && withoutTabs(bytes, s => s.length === 0)) return null;
    const isValid = part === Part.User || part === Part.Password ? change(bytes) : withoutTabs(bytes.subarray(first), change);
    return isValid ? draft.finish("", NOTHING) : draft.unmapped;
  });
}

/** `file://` and `path`, which is absolute */
export function urlOfPath(path: string): Url | null {
  return reading(path, isPlainAscii(path), bytes => {
    const all = new Uint8Array(bytes.length * 3 + 7);
    let n = storeLatin1(all, 0, "file://");
    for (const c of bytes) {
      if (c > 32 && c !== 35 && c !== 37 && c !== 63 && (c < 91 || c > 94) && c !== 124 && c !== 126) {
        all[n++] = c;
        continue;
      }
      all[n++] = 37;
      all[n++] = HEX[c >> 4];
      all[n++] = HEX[c & 15];
    }
    const draft = draftFor(n, "", null);
    return draft.parse(all.subarray(0, n), null, NOTHING) ? draft.finish("", NOTHING) : null;
  });
}
