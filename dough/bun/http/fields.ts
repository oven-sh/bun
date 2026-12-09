"use dough";
"use on demand";
import { asciiLower, flat, latin1, storeLatin1 } from "dough";
import { lowered, withoutBlanks } from "../net/ascii.ts";
import { Queue } from "../net/queue.ts";
import { FROM_SPACE, Is, is, skip, skipBlanks, skipLong, trimBlanks } from "./bytes.ts";

/** These are always spelled so, and come before the others. */
const KNOWN = (
  "Accept Accept-Charset Accept-Language Accept-Encoding Accept-Ranges Access-Control-Allow-Credentials Access-Control-Allow-Headers " +
  "Access-Control-Allow-Methods Access-Control-Allow-Origin Access-Control-Expose-Headers Access-Control-Max-Age Access-Control-Request-Headers " +
  "Access-Control-Request-Method Age Authorization Cache-Control Connection Content-Disposition Content-Encoding Content-Language Content-Length " +
  "Content-Location Content-Security-Policy Content-Security-Policy-Report-Only Content-Type Content-Range Cookie Cookie2 Cross-Origin-Embedder-Policy " +
  "Cross-Origin-Embedder-Policy-Report-Only Cross-Origin-Opener-Policy Cross-Origin-Opener-Policy-Report-Only Cross-Origin-Resource-Policy Date DNT " +
  "Default-Style ETag Expect Expires Host If-Match If-Modified-Since If-None-Match If-Range If-Unmodified-Since Keep-Alive Last-Event-ID Last-Modified " +
  "Link Location Origin Ping-From Ping-To Purpose Pragma Proxy-Authorization Proxy-Connection Range Referer Referrer-Policy Refresh Report-To " +
  "Sec-Fetch-Dest Sec-Fetch-Mode Sec-WebSocket-Accept Sec-WebSocket-Extensions Sec-WebSocket-Key Sec-WebSocket-Protocol Sec-WebSocket-Version " +
  "Server-Timing Service-Worker Service-Worker-Allowed Service-Worker-Navigation-Preload Set-Cookie Set-Cookie2 SourceMap TE Timing-Allow-Origin " +
  "Trailer Transfer-Encoding Upgrade Upgrade-Insecure-Requests User-Agent Vary Via X-Content-Type-Options X-DNS-Prefetch-Control X-Frame-Options " +
  "X-SourceMap X-XSS-Protection X-Temp-Tablet Icy-MetaInt Icy-Metadata"
).split(" ");

/** A valid name of a field. */
export class Name {
  private constructor(
    readonly lower: string,
    readonly spelled: string,
    readonly isKnown: boolean,
  ) {}

  static allKnown(): Map<string, Name> {
    const all = new Map<string, Name>();
    for (const spelled of KNOWN) {
      const name = new Name(flat(spelled.toLowerCase()), flat(spelled), true);
      all.set(name.lower, name).set(name.spelled, name);
    }
    return all;
  }

  /** Null if it is not a token. */
  static of(text: string): Name | null {
    return bySpelling.get(text) ?? Name.newlySpelled(text);
  }

  private static newlySpelled(text: string): Name | null {
    const lower = asciiLower(text);
    if (lower === null || lower === "") return null;
    for (let i = 0; i < lower.length; i++) if (!is(lower.charCodeAt(i) & 255, Is.Token)) return null;
    const other = bySpelling.get(lower);
    const name = other?.isKnown === true ? other : new Name(other?.lower ?? lower, text, false);
    if (text.length > 64) return name;
    if (recent.length >= 256) for (const old of recent.splice(0)) bySpelling.delete(old);
    const key = flat(text);
    recent.push(key);
    bySpelling.set(key, name);
    return name;
  }

  is(other: Name): boolean {
    return this === other || (!this.isKnown && !other.isKnown && this.lower === other.lower);
  }
}

const bySpelling = Name.allKnown();
const recent: string[] = [];

export function named(text: string): Name {
  return Name.of(text)!;
}

export const CONNECTION = named("connection");
export const CONTENT_DISPOSITION = named("content-disposition");
export const CONTENT_ENCODING = named("content-encoding");
export const CONTENT_LENGTH = named("content-length");
export const CONTENT_RANGE = named("content-range");
export const CONTENT_TYPE = named("content-type");
export const COOKIE = named("cookie");
export const DATE = named("date");
export const ETAG = named("etag");
export const HOST = named("host");
export const LAST_MODIFIED = named("last-modified");
export const LOCATION = named("location");
export const SET_COOKIE = named("set-cookie");
export const TRANSFER_ENCODING = named("transfer-encoding");
export const UPGRADE = named("upgrade");

function isBlank(c: int): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

/** What can be sent as the value of a field: it cannot begin another one. */
export class FieldValue implements Value {
  private constructor(readonly text: string) {}

  /** Without the white space around it. Null if it is not valid. */
  static of(text: string): FieldValue | null {
    let start = 0;
    let end = text.length;
    while (start < end && isBlank(text.charCodeAt(start))) start++;
    while (start < end && isBlank(text.charCodeAt(end - 1))) end--;
    for (let i = start; i < end; i++) {
      const c = text.charCodeAt(i);
      if (c > 255 || !is(c, Is.Relaxed)) return null;
    }
    return new FieldValue(end - start === text.length ? text : text.slice(start, end));
  }

  static number(n: int): FieldValue {
    return new FieldValue(String(n));
  }

  join(separator: ", " | "; ", other: FieldValue): FieldValue {
    return new FieldValue(this.text + separator + other.text);
  }
}

/** For what is known to be valid. */
export function valueOf(text: string): FieldValue {
  return FieldValue.of(text)!;
}

export class Field implements Value {
  constructor(
    readonly name: Name,
    readonly value: FieldValue,
  ) {}
}

/** Fields as they are sent */
export class Written {
  readonly bytes: Uint8Array;
  readonly hasDate: boolean;
  readonly closes: boolean;
  readonly hasConnection: boolean;

  constructor(fields: Fields, tag: FieldValue | null = null, isInOrder: boolean = false) {
    const out = new Queue();
    if (isInOrder) fields.writeTo(out);
    else fields.writeSortedTo(out, []);
    if (tag !== null) writeField(out, ETAG.lower, tag);
    this.bytes = out.take();
    this.hasDate = fields.hasDate;
    this.closes = fields.closes;
    this.hasConnection = fields.has(CONNECTION);
  }
}

export function writeField(out: Queue, name: string, value: FieldValue): void {
  const size = name.length + value.text.length + 4;
  const room = out.room(size);
  if (room.length < size) return;
  room[name.length] = 58;
  room[name.length + 1] = 32;
  storeLatin1(room, 0, name);
  storeLatin1(room, name.length + 2, value.text);
  room[size - 2] = 13;
  room[size - 1] = 10;
  out.wrote(size);
}

/** Calls `use` with the bounds of the name and of the value of each field of a valid head, from `from` on, until it returns true. */
export function scanFields(head: Uint8Array, from: usize, use: (name: usize, colon: usize, start: usize, end: usize) => boolean): void {
  for (let at = from; at < head.length && head[at] !== 13 && head[at] !== 10; ) {
    const colon = skip(head, at, Is.Token);
    const end = skipLong(head, colon + 1, Is.Relaxed, FROM_SPACE);
    const start = skipBlanks(head, colon + 1, end);
    if (use(at, colon, start, trimBlanks(head, start, end))) return;
    at = end + (end < head.length && head[end] === 13 ? 2 : 1);
  }
}

/** A bit for each letter, whatever its case. A is 1. */
export const enum Initials {
  All = 0xffffffff,
  OfCookies = 1 << 3,
  /** Of these the first counts. */
  OfConditions = (1 << 9) | (1 << 18),
}

export class Fields {
  /** All but `set-cookie`, each name once. */
  private readonly list: Field[] = [];
  private readonly cookies: FieldValue[] = [];
  private cookieLength = 0;
  /** How often it has changed. */
  version = 0;
  /** `1 << coding` for the coding that `fetch` takes off the body that they came with, or 0 */
  unpackedFrom: u8 = 0;
  withdrawn: Name[] | null = null;

  /** `initials`: only those whose names begin with one of them */
  static parse(head: Uint8Array, from: usize, keepsCase: boolean, initials: Initials = Initials.All): Fields {
    const fields = new Fields();
    scanFields(head, from, (at, colon, start, end) => {
      if (((initials >>> (head[at] & 31)) & 1) === 0) return false;
      const spelled = latin1(head.subarray(at, colon));
      const name = Name.of(keepsCase ? spelled : lowered(spelled));
      const value = FieldValue.of(latin1(head.subarray(start, end)));
      if (name !== null && value !== null && !(initials === Initials.OfConditions && fields.has(name))) fields.append(name, value);
      return false;
    });
    return fields;
  }

  get count(): int {
    return this.list.length + this.cookies.length;
  }

  /** Of all names and values */
  get size(): int {
    let size: int = this.cookieLength + (SET_COOKIE.spelled.length - 2) * this.cookies.length;
    for (const { name, value } of this.list) size += name.spelled.length + value.text.length;
    return size;
  }

  private find(name: Name): int {
    for (let i = 0; i < this.list.length; i++) if (this.list[i].name.is(name)) return i;
    return -1;
  }

  has(name: Name): boolean {
    return name === SET_COOKIE ? this.cookies.length > 0 : this.find(name) >= 0;
  }

  /** It is there, and not empty. Not for `set-cookie` */
  says(name: Name): boolean {
    const i = this.find(name);
    return i >= 0 && this.list[i].value.text !== "";
  }

  get(name: Name): string | null {
    if (name === SET_COOKIE) return this.cookies.length === 0 ? null : this.setCookies().join(", ");
    const i = this.find(name);
    return i < 0 ? null : this.list[i].value.text;
  }

  get hasDate(): boolean {
    return this.has(DATE);
  }

  get closes(): boolean {
    return this.lists(CONNECTION, "close");
  }

  /** `element` is in lower case. */
  lists(name: Name, element: string): boolean {
    const i = this.find(name);
    return i >= 0 && this.list[i].value.text.split(",").some(part => asciiLower(withoutBlanks(part)) === element);
  }

  setCookies(): string[] {
    return this.cookies.map(c => c.text);
  }

  /** At least as long as what `get` gives */
  lengthOf(name: Name): int {
    return name === SET_COOKIE ? this.cookieLength : (this.get(name)?.length ?? 0);
  }

  private addCookie(value: FieldValue): void {
    this.cookies.push(value);
    this.cookieLength += value.text.length + 2;
  }

  private dropCookies(): void {
    this.cookies.length = this.cookieLength = 0;
  }

  append(name: Name, value: FieldValue): void {
    this.version++;
    if (name === SET_COOKIE) return this.addCookie(value);
    const i = this.find(name);
    if (i < 0) this.list.push(new Field(name, value));
    else this.list[i] = new Field(this.list[i].name, this.list[i].value.join(name === COOKIE ? "; " : ", ", value));
  }

  /** It is not there yet. */
  prepend(name: Name, value: FieldValue): void {
    this.version++;
    this.list.unshift(new Field(name, value));
  }

  set(name: Name, value: FieldValue): void {
    const i = this.find(name);
    if (name === SET_COOKIE) this.dropCookies();
    if (i < 0) return this.append(name, value);
    this.version++;
    this.list[i] = new Field(this.list[i].name, value);
  }

  delete(name: Name): void {
    this.version++;
    const i = this.find(name);
    if (i >= 0) this.list.splice(i, 1);
    if (name === SET_COOKIE) this.dropCookies();
  }

  /** Behind the back of who looks through them */
  withdraw(name: Name): void {
    if (this.find(name) < 0) return;
    (this.withdrawn ??= []).push(name);
    this.delete(name);
  }

  get countOfCookies(): int {
    return this.cookies.length;
  }

  addAll(other: Fields): void {
    for (const f of other.list.slice()) this.append(f.name, f.value);
    for (const c of other.cookies.slice()) this.append(SET_COOKIE, c);
  }

  clone(): Fields {
    const copy = new Fields();
    for (const f of this.list) copy.list.push(f);
    for (const c of this.cookies) copy.addCookie(c);
    copy.unpackedFrom = this.unpackedFrom;
    return copy;
  }

  /** Without the cookies */
  those(known: boolean): Field[] {
    return this.list.filter(f => f.name.isKnown === known);
  }

  /** In the order in which they are sent. */
  all(): Field[] {
    return this.cookies.map(c => new Field(SET_COOKIE, c)).concat(this.those(true)).concat(this.those(false));
  }

  /** As a request or a route has them */
  writeSortedTo(out: Queue, except: Name[], isAll: boolean = false): void {
    const all = this.list.length < 2 ? this.list : this.list.slice().sort((a, b) => (a.name.spelled < b.name.spelled ? -1 : 1));
    for (const { name, value } of all) {
      if ((isAll || (name !== CONTENT_LENGTH && name !== TRANSFER_ENCODING)) && !except.includes(name)) writeField(out, name.spelled, value);
    }
    for (const c of this.cookies) writeField(out, "set-cookie", c);
  }

  writeAs(out: Queue, name: Name, spelled: string): void {
    const i = this.find(name);
    if (i >= 0) writeField(out, spelled, this.list[i].value);
  }

  sorted(): Field[] {
    const all = this.list.slice().sort((a, b) => (a.name.lower < b.name.lower ? -1 : 1));
    return all.concat(this.cookies.map(c => new Field(SET_COOKIE, c)));
  }

  /** What says how long the body is belongs to whoever sends the body, so it is left out. */
  writeTo(out: Queue): void {
    for (const c of this.cookies) writeField(out, "set-cookie", c);
    for (const f of this.list) if (f.name.isKnown && f.name !== CONTENT_LENGTH && f.name !== TRANSFER_ENCODING) writeField(out, f.name.spelled, f.value);
    for (const f of this.list) if (!f.name.isKnown) writeField(out, f.name.spelled, f.value);
  }
}
