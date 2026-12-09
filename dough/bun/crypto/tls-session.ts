"use dough";
// What is kept of a connection to make the next one cheaper (RFC 8446, section 4.6.1, and RFC 5077).
import { conceal, declassify, fillRandomly, latin1 } from "dough";
import { isEqual } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { ChaChaPoly } from "./chacha.ts";
import { sizeOf } from "./hash.ts";
import { NOTHING, Reader, Tag, malformed, only } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { Suite, Version, suiteOf } from "./tls-suites.ts";
import { Writer } from "./writer.ts";

const WEEK = 7 * 86400;
const SECRET = 48;

export function seconds(): u32 {
  return (Date.now() / 1000) >>> 0;
}

export class Session {
  readonly secret: Hidden;
  issued: u32 = seconds();
  lifetime: u32 = 0;
  /** When the peer proved who it is. */
  proved: u32 = this.issued;
  /** What was wrong with its chain. */
  flaw = "";
  certificates: Bytes[] = [];
  /** What early data may be sent for */
  earlyProtocol = "";
  // Only the client knows the rest.
  disguise: u32 = 0;
  id: Bytes = NOTHING;
  ticket: Bytes = NOTHING;

  constructor(
    readonly version: u16,
    readonly suite: Suite,
    secret: In,
  ) {
    this.secret = secret.slice();
  }

  get isUsable(): boolean {
    const now = seconds();
    return now >= this.issued && now - this.issued < this.lifetime && now - this.proved < WEEK;
  }

  /** DER, in the order and with the tags of OpenSSL */
  toBytes(): Hidden {
    const before = new Writer(), after = new Writer(), chain = new Writer(), head = new Writer();
    for (const n of [1, this.version]) before.element(Tag.Integer, integer(n));
    before.element(Tag.Octets, new Uint8Array([this.suite.code >> 8, this.suite.code & 255]));
    before.element(Tag.Octets, this.id);
    before.head(Tag.Octets, this.secret.length);
    tagged(after, 1, Tag.Integer, integer(this.issued));
    tagged(after, 2, Tag.Integer, integer(this.lifetime));
    if (this.ticket.length > 0) tagged(after, 9, Tag.Integer, integer(this.lifetime));
    tagged(after, 10, Tag.Octets, this.ticket);
    for (const der of this.certificates) chain.add(der);
    after.element(Tag.Explicit + 19, chain.from(0));
    tagged(after, 21, Tag.Integer, integer(this.disguise));
    tagged(after, 25, Tag.Integer, integer(this.proved));
    tagged(after, 26, Tag.Octets, new TextEncoder().encode(this.earlyProtocol));
    tagged(after, 30, Tag.Octets, new TextEncoder().encode(this.flaw));
    head.head(Tag.Sequence, before.length + this.secret.length + after.length);
    const start = head.length + before.length, all: Hidden = new Uint8Array(start + this.secret.length + after.length);
    all.set(head.from(0));
    all.set(before.from(0), head.length);
    all.set(this.secret, start);
    all.set(after.from(0), start + this.secret.length);
    return all;
  }

  /** The secret is wiped from `bytes`. */
  static from(bytes: Bytes): Session | null {
    try {
      const r = only(bytes, Tag.Sequence);
      const format = r.small(), version = r.small(), suite = suiteOf(r.inside(Tag.Octets).u16()) ?? malformed(), id = r.contents(Tag.Octets), secret = r.contents(Tag.Octets);
      const s = new Session(version & 0xffff, suite, conceal(secret));
      secret.fill(0);
      if (format !== 1 || version < suite.since || version > Version.Tls13 || (version === Version.Tls13) !== (suite.since === Version.Tls13)) return null;
      s.id = id;
      s.issued = numberIn(r, 1);
      s.lifetime = numberIn(r, 2);
      r.optional(Tag.Explicit + 9);
      s.ticket = r.inside(Tag.Explicit + 10).contents(Tag.Octets);
      for (const chain = r.inside(Tag.Explicit + 19); !chain.isEmpty(); ) s.certificates.push(chain.whole(Tag.Sequence));
      s.disguise = numberIn(r, 21);
      s.proved = numberIn(r, 25);
      s.earlyProtocol = latin1(r.inside(Tag.Explicit + 26).contents(Tag.Octets));
      s.flaw = latin1(r.inside(Tag.Explicit + 30).contents(Tag.Octets));
      return id.length > 32 || secret.length !== (version === Version.Tls13 ? sizeOf(suite.digest) : SECRET) ? null : s;
    } catch {
      return null;
    }
  }
}

function integer(n: u32): Uint8Array {
  const all = new Uint8Array([0, n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  let start = 0;
  while (start < 4 && all[start] === 0 && all[start + 1] < 128) start++;
  return all.slice(start);
}

function tagged(w: Writer, number: Int<0, 30>, tag: u8, body: Uint8Array): void {
  const inner = new Writer();
  inner.element(tag, body);
  w.element(Tag.Explicit + number, inner.from(0));
}

function numberIn(r: Reader, number: Int<0, 30>): u32 {
  const bytes = r.inside(Tag.Explicit + number).unsigned();
  let n: u32 = bytes.length > 4 ? malformed() : 0;
  for (const byte of bytes) n = ((n << 8) | byte) >>> 0;
  return n;
}

const PERIOD = 2 * 86400;
const NAME = 16;
const HEAD = NAME + 12;
export const TICKET_KEYS = NAME + 32;

/** Sessions that the client keeps for the server. There is a new key for each period, and that of the one before still opens. */
export class Tickets {
  /** Each begins with its name. */
  private readonly keys: Hidden = new Uint8Array(2 * TICKET_KEYS);
  private readonly periods = new Uint32Array(2);
  private isFixed = false;

  private current(): 0 | 1 {
    if (this.isFixed) return 0;
    const period = Math.floor(seconds() / PERIOD) >>> 0, slot = (period & 1) === 0 ? 0 : 1;
    if (this.periods[slot] !== period) fillRandomly(this.keys.subarray(slot * TICKET_KEYS, (slot + 1) * TICKET_KEYS));
    this.periods[slot] = period;
    return slot;
  }

  reveal(): Uint8Array {
    const at = this.current() * TICKET_KEYS;
    return declassify(this.keys.slice(at, at + TICKET_KEYS));
  }

  /** There is no other from now on. */
  fix(keys: Uint8Array): void {
    this.keys.set(keys.subarray(0, TICKET_KEYS));
    this.isFixed = true;
  }

  /** Empty if it is too long. It only opens in the same `realm`. */
  seal(session: Session, realm: Uint8Array): Uint8Array {
    const plain = session.toBytes(), at = this.current() * TICKET_KEYS;
    if (HEAD + plain.length + 16 > 0xff00) return new Uint8Array(0);
    const ticket = new Uint8Array(HEAD + plain.length + 16);
    ticket.set(declassify(this.keys.subarray(at, at + NAME)));
    fillRandomly(ticket.subarray(NAME, HEAD));
    new ChaChaPoly(this.keys.subarray(at + NAME, at + TICKET_KEYS)).seal(ticket.subarray(NAME, HEAD), realm, plain, ticket.subarray(HEAD));
    return ticket;
  }

  open(ticket: Uint8Array, realm: Uint8Array): Session | null {
    if (ticket.length < HEAD + 16) return null;
    const slot = isEqual(ticket.subarray(0, NAME), declassify(this.keys.subarray(0, NAME))) ? 0 : 1, at = slot * TICKET_KEYS;
    if (this.isFixed ? slot === 1 : this.periods[slot] + 1 < Math.floor(seconds() / PERIOD)) return null;
    const plain: Bytes = new Uint8Array(ticket.length - HEAD - 16);
    if (!new ChaChaPoly(this.keys.subarray(at + NAME, at + TICKET_KEYS)).open(ticket.subarray(NAME, HEAD), realm, ticket.subarray(HEAD), plain)) return null;
    const session = Session.from(plain);
    return session?.isUsable === true ? session : null;
  }
}
