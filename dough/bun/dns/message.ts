"use dough";
"use on demand";
// RFC 1035 and the types of records that came later
import { latin1, storeLatin1 } from "dough";
import { format6 } from "../net/address.ts";

export const enum Type {
  A = 1,
  NS = 2,
  CNAME = 5,
  SOA = 6,
  PTR = 12,
  MX = 15,
  TXT = 16,
  AAAA = 28,
  SRV = 33,
  NAPTR = 35,
  TLSA = 52,
  ANY = 255,
  CAA = 257,
}

export const enum Failure {
  None,
  NoData,
  FormatError,
  ServerFailure,
  NotFound,
  NotImplemented,
  Refused,
  BadName = 8,
  BadFamily,
  BadResponse,
  ConnectionRefused,
  Timeout,
  Cancelled = 24,
  NoServer = 26,
}

export class Entry {
  readonly numbers: u32[] = [];
  /** A unit for each byte */
  readonly texts: string[] = [];

  constructor(
    readonly type: u16,
    public ttl: u32,
  ) {}
}

function isUsual(c: int): boolean {
  return ((c | 32) >= 97 && (c | 32) <= 122) || (c >= 47 && c <= 57) || c === 45 || c === 95 || c === 42;
}

function isDigit(c: int): boolean {
  return c >= 48 && c <= 57;
}

/** The name, the type and the class, a unit for each byte. Null if it is no name. */
export function questionFor(name: string, type: u16): string | null {
  if (name.length > 1024) return null;
  const all = new Uint8Array(name.length + 6);
  let at = 1, label = 0;
  for (let i = 0; i < name.length && name !== "."; i++) {
    let c = name.charCodeAt(i);
    if (c === 46) {
      if (at - label === 1) return null;
      all[label] = at - label - 1;
      label = at++;
      continue;
    }
    if (c === 92) {
      if (++i === name.length) return null;
      c = name.charCodeAt(i);
      if (isDigit(c)) {
        if (i + 2 >= name.length || !isDigit(name.charCodeAt(i + 1)) || !isDigit(name.charCodeAt(i + 2))) return null;
        c = Number(name.slice(i, i + 3)) | 0;
        i += 2;
      }
    }
    if ((c !== 46 && !isUsual(c)) || at - label > 63) return null;
    all[at++] = c >= 65 && c <= 90 ? c | 32 : c;
  }
  all[label] = at - label - 1;
  if (at - label > 1) at++;
  if (at > 255) return null;
  all[at] = type >> 8;
  all[at + 1] = type;
  all[at + 3] = 1;
  return latin1(all.subarray(0, at + 4));
}

/** RFC 7686: nobody is to be asked. */
export function isHidden(question: string): boolean {
  const name = question.slice(0, -5);
  return name.endsWith(".onion") || (name.endsWith("\x05onion") && name.length > 6);
}

/** After two bytes for its length */
export function queryFor(id: u16, question: string): Uint8Array {
  const bytes = new Uint8Array(14 + question.length);
  bytes[0] = (bytes.length - 2) >> 8;
  bytes[1] = bytes.length - 2;
  bytes[2] = id >> 8;
  bytes[3] = id;
  bytes[4] = bytes[7] = 1;
  storeLatin1(bytes, 14, question);
  return bytes;
}

function format4(four: Uint8Array): string {
  return four.length < 4 ? "" : `${four[0]}.${four[1]}.${four[2]}.${four[3]}`;
}

function escaped(label: Uint8Array): string {
  if (label.every(isUsual)) return latin1(label);
  let all = "";
  for (const c of label) {
    const text = String.fromCharCode(c);
    all += c < 32 || c > 126 ? "\\" + String(c).padStart(3, "0") : ('".;\\()@$'.includes(text) ? "\\" : "") + text;
  }
  return all;
}

function isPrintable(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 32 || text.charCodeAt(i) > 126) return false;
  return true;
}

function hasControls(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 32 || text.charCodeAt(i) === 127) return true;
  return false;
}

/** An alias may also be a pattern, or a part of a network. */
export function isHost(name: string, isAlias: boolean): boolean {
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c !== 46 && (!isUsual(c) || (!isAlias && (c === 42 || c === 47)))) return false;
  }
  return !name.startsWith("-");
}

export function isMadeOfUsual(name: string): boolean {
  return isHost("a" + name, true);
}

const FOREVER = 0x7fffffff;

export class Reading {
  /** It is worth asking again. */
  isBroken = false;
  /** The seconds for which what has been read holds */
  lasts: u32 = FOREVER;
  private at: int = 0;
  private aliases = 0;
  private aliasLasts: u32 = FOREVER;
  private hasRefused = false;
  /** What the server says has come of it */
  code = 0;

  private take(s: Uint8Array, count: int, end: int): View<Uint8Array> {
    const start = this.at;
    if (count < 0 || start + count > end) this.isBroken = true;
    this.at = this.isBroken ? end : start + count;
    return s.subarray(start, this.at);
  }

  private number(s: Uint8Array, size: int, end: int): u32 {
    let n = 0;
    for (const byte of this.take(s, size, end)) n = (n << 8) | byte;
    return n >>> 0;
  }

  private seconds(s: Uint8Array, end: int): u32 {
    return Math.min(this.number(s, 4, end), FOREVER) >>> 0;
  }

  private text(s: Uint8Array, end: int): string {
    const length = this.number(s, 1, end);
    return latin1(this.take(s, length, end));
  }

  /** What points elsewhere has to point further back each time. */
  private name(s: Uint8Array, end: int): string {
    let all = "";
    let after = -1;
    let limit = end;
    for (let lowest = this.at, size = 0; !this.isBroken;) {
      const length = this.number(s, 1, limit);
      if (length === 0) break;
      if (length >= 192) {
        const to = ((length & 63) << 8) | this.number(s, 1, limit);
        if (after < 0) after = this.at;
        this.isBroken ||= to >= lowest || to < 12;
        this.at = lowest = to;
        limit = s.length;
        continue;
      }
      size += length + 1;
      this.isBroken ||= length > 63 || size > 254;
      all += (all === "" ? "" : ".") + escaped(this.take(s, length, limit));
    }
    if (after >= 0) this.at = after;
    return all;
  }

  private skipName(s: Uint8Array, end: int): void {
    for (let length = 1; length > 0 && length < 192 && !this.isBroken; ) {
      length = this.number(s, 1, end);
      this.isBroken ||= length > 63 && length < 192;
      this.take(s, length < 192 ? length : 1, end);
    }
  }

  /** `1`, `2` and `4` are numbers of so many bytes, `n` a name, `t` a text, and `r` the rest */
  private fields(s: Uint8Array, e: Entry, layout: string, end: int): void {
    for (const field of layout) {
      if (field === "n") e.texts.push(this.name(s, end));
      else if (field === "t") e.texts.push(this.text(s, end));
      else if (field === "r") e.texts.push(latin1(this.take(s, end - this.at, end)));
      else e.numbers.push(this.number(s, field.charCodeAt(0) - 48, end));
    }
  }

  private isSound(e: Entry, end: int): boolean {
    if (e.type === Type.A || e.type === Type.AAAA) return this.at === end;
    if (e.type === Type.NAPTR) return isPrintable(e.texts[0]) && isPrintable(e.texts[1]) && !hasControls(e.texts[2]);
    if (e.type === Type.CAA) return e.texts[0] !== "" && isPrintable(e.texts[0]);
    return e.type !== Type.TLSA || e.texts[0] !== "";
  }

  /** Only what has been asked for is looked into. */
  private entry(s: Uint8Array, asked: int, into: Entry[]): void {
    this.skipName(s, s.length);
    const type = this.number(s, 2, s.length),
      kind = this.number(s, 2, s.length),
      e = new Entry(type & 0xffff, this.seconds(s, s.length));
    const size = this.number(s, 2, s.length),
      end = this.at + size;
    this.isBroken ||= end > s.length;
    if (this.isBroken) return;
    const counts = kind === 1 || (kind === 3 && (type === Type.TXT || type === Type.CAA));
    const layout = counts && (asked === type || asked === Type.ANY) ? LAYOUTS.get(type) : undefined;
    if (e.ttl < this.lasts) this.lasts = e.ttl;
    if (counts && type === Type.CNAME) this.aliases++;
    if (counts && type === Type.CNAME && e.ttl < this.aliasLasts) this.aliasLasts = e.ttl;
    if (layout !== undefined) {
      this.fields(s, e, layout, end);
      if (type === Type.TXT) while (this.at < end) e.texts.push(this.text(s, end));
      if (type === Type.A) e.texts.push(format4(this.take(s, 4, end)));
      if (type === Type.AAAA && size >= 16) e.texts.push(format6(this.take(s, 16, end)));
      this.isBroken ||= e.texts.length === 0 || !this.isSound(e, end);
      if (this.isBroken) return;
      const isOfHost = type === Type.NS || type === Type.MX || type === Type.SRV || type === Type.CNAME;
      if (isOfHost && !isHost(e.texts[0], type === Type.CNAME)) this.hasRefused = true;
      else if (type !== Type.CNAME || (this.aliases === 1 && !this.hasRefused)) into.push(e);
    }
    this.at = end;
  }

  /** RFC 2308: for how long there will be nothing */
  private absence(s: Uint8Array): u32 {
    for (let left = s[8] * 256 + s[9]; left > 0 && !this.isBroken; left--) {
      this.skipName(s, s.length);
      const isAuthority = this.number(s, 4, s.length) === Type.SOA * 65536 + 1,
        ttl = this.seconds(s, s.length);
      const size = this.number(s, 2, s.length),
        end = this.at + size;
      this.isBroken ||= end > s.length;
      if (isAuthority && !this.isBroken) {
        this.skipName(s, end);
        this.skipName(s, end);
        this.take(s, 16, end);
        const least = this.seconds(s, end);
        return this.isBroken ? 0 : least < ttl ? least : ttl;
      }
      this.at = end;
    }
    return 0;
  }

  /** Of one that `answers`, or `lacksQuestion` */
  reply(s: Uint8Array, question: string, into: Entry[]): Failure {
    const code = s[3] & 15,
      count = s[6] * 256 + s[7],
      asked = question.charCodeAt(question.length - 4) * 256 + question.charCodeAt(question.length - 3);
    this.code = code;
    this.at = 12 + question.length;
    this.isBroken = lacksQuestion(s);
    for (let i = 0; i < count && !this.isBroken; i++) this.entry(s, asked, into);
    if (this.isBroken || code !== 0) into.length = 0;
    if (this.isBroken) return Failure.BadResponse;
    if (into.length === 0) {
      this.lasts = code === 0 || code === 3 ? Math.min(this.lasts, this.absence(s)) >>> 0 : 0;
      this.isBroken = false;
    }
    if (code !== 0) return code <= 5 ? ((code + 1) as Failure) : Failure.ServerFailure;
    for (const e of into) if ((e.type === Type.A || e.type === Type.AAAA) && this.aliasLasts < e.ttl) e.ttl = this.aliasLasts;
    if (into.length > 0) return Failure.None;
    if (count === 0 || ((asked === Type.A || asked === Type.AAAA) && this.aliases === 0)) return Failure.NoData;
    return this.hasRefused && asked !== Type.ANY ? Failure.BadResponse : Failure.None;
  }
}

const LAYOUTS = new Map<int, string>([
  [Type.A, ""],
  [Type.AAAA, ""],
  [Type.TXT, "t"],
  [Type.NS, "n"],
  [Type.CNAME, "n"],
  [Type.PTR, "n"],
  [Type.SOA, "nn44444"],
  [Type.MX, "2n"],
  [Type.SRV, "222n"],
  [Type.NAPTR, "22tttn"],
  [Type.TLSA, "111r"],
  [Type.CAA, "1tr"],
]);

function isReply(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && (bytes[2] & 0xf8) === 128;
}

export function lacksQuestion(reply: Uint8Array): boolean {
  return isReply(reply) && (reply[4] !== 0 || reply[5] !== 1);
}

export function answers(reply: Uint8Array, question: string): boolean {
  if (reply.length < 12 + question.length || !isReply(reply) || lacksQuestion(reply)) return false;
  for (let i = 0; i < question.length; i++) {
    const c = reply[12 + i];
    if ((c >= 65 && c <= 90 && i < question.length - 5 ? c | 32 : c) !== question.charCodeAt(i)) return false;
  }
  return true;
}

export function isCutShort(reply: Uint8Array): boolean {
  return (reply[2] & 2) !== 0 && !lacksQuestion(reply);
}
