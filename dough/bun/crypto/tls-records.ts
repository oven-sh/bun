"use dough";
"use on demand";
// RFC 8446, sections 4.6, 5, 6 and 7.5, and what is different before 1.3.
import { declassify } from "dough";
import { concat } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { digestOf, sizeOf } from "./hash.ts";
import { Malformed, Reader } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import { TlsContext, TlsError } from "./tls-context.ts";
import { Protection, expandLabel, pseudoRandom } from "./tls-keys.ts";
import { Session } from "./tls-session.ts";
import { Suite, Version, newSuites } from "./tls-suites.ts";
import { Writer } from "./writer.ts";

export const enum TlsState {
  Handshake,
  Open,
  /** The peer has said that it sends no more. What came before is still in `plain()`, and `send` still works. */
  Ended,
  /** See `error`. `outgoing()` may have an alert for the peer. */
  Failed,
}

const enum Content {
  ChangeCipher = 20,
  Alert = 21,
  Handshake = 22,
  Data = 23,
}

export const enum Message {
  AskForHello = 0,
  ClientHello = 1,
  ServerHello = 2,
  Ticket = 4,
  Extensions = 8,
  Certificate = 11,
  ServerKey = 12,
  Request = 13,
  Done = 14,
  Verify = 15,
  ClientKey = 16,
  Finished = 20,
  Status = 22,
  KeyUpdate = 24,
  /** What stands for the record of that name, where it is a step. */
  ChangeCipher = 255,
}

export const enum Alert {
  Close = 0,
  Unexpected = 10,
  BadRecord = 20,
  Overflow = 22,
  HandshakeFailure = 40,
  BadCertificate = 42,
  UnsupportedCertificate = 43,
  Revoked = 44,
  Expired = 45,
  UnknownCertificate = 46,
  IllegalParameter = 47,
  UnknownCa = 48,
  Decode = 50,
  Decrypt = 51,
  Version = 70,
  Internal = 80,
  Fallback = 86,
  Canceled = 90,
  NoRenegotiation = 100,
  MissingExtension = 109,
  UnsupportedExtension = 110,
  CertificateRequired = 116,
  NoProtocol = 120,
}

const ALERTS = new Map<int, string>();
const THIRD =
  "10 UNEXPECTED_MESSAGE,20 BAD_RECORD_MAC,40 HANDSHAKE_FAILURE,42 BAD_CERTIFICATE,43 UNSUPPORTED_CERTIFICATE,44 CERTIFICATE_REVOKED," +
  "45 CERTIFICATE_EXPIRED,46 CERTIFICATE_UNKNOWN,47 ILLEGAL_PARAMETER";
const FIRST =
  "22 RECORD_OVERFLOW,48 UNKNOWN_CA,49 ACCESS_DENIED,50 DECODE_ERROR,51 DECRYPT_ERROR,70 PROTOCOL_VERSION,71 INSUFFICIENT_SECURITY,80 INTERNAL_ERROR," +
  "86 INAPPROPRIATE_FALLBACK,90 USER_CANCELLED,100 NO_RENEGOTIATION,116 CERTIFICATE_REQUIRED,120 NO_APPLICATION_PROTOCOL";
for (const entry of THIRD.split(",")) ALERTS.set(parseInt(entry) | 0, "SSLV3_ALERT_" + entry.slice(entry.indexOf(" ") + 1));
for (const entry of FIRST.split(",")) ALERTS.set(parseInt(entry) | 0, "TLSV1_ALERT_" + entry.slice(entry.indexOf(" ") + 1));

/** -1 if it is not called so */
export function alertCalled(name: string): int {
  for (const [code, called] of ALERTS) if (called === name) return code;
  return -1;
}

export function fail(alert: Int<-1, 255>, reason: string): never {
  throw new TlsError("ERR_SSL_" + reason, reason, alert);
}

export abstract class Handshake {
  /** With its header. */
  abstract take(message: Bytes): void;
  abstract wipe(): void;
  changeCipher(): void {}
  /** It is the turn of the peer. */
  rest(): void {}
}

const MOST_PLAIN = 16384;
const MOST_RECORD = 5 + MOST_PLAIN + 320;
const MOST_MESSAGE = 1 << 17;
const MOST_IDLE = 32;
const RECORDS_FOR_A_KEY = 1 << 24;
const EMPTY = new Uint8Array(0);
/** Connections take turns with buffers of this size. */
const LENT = 8 * MOST_PLAIN;
const MOST_MOVED = 4096;
const spares: Uint8Array[] = [];

function giveBack(bytes: Own<Uint8Array>): void {
  if (bytes.length === LENT && spares.length < 4) spares.push(bytes);
}

function hex(bytes: Uint8Array): string {
  let text = "";
  for (const b of bytes) text += "0123456789abcdef"[b >> 4] + "0123456789abcdef"[b & 15];
  return text;
}

/** It is asked where the options ignore the host. */
export abstract class Namer {
  abstract isWrong(): boolean;
}

/** What a client has asked for */
export class Question {
  constructor(
    readonly hello: Bytes,
    /** Each is preceded by its length. */
    readonly protocols: Bytes,
    /** It is going to be TLS 1.3. */
    readonly isNew: boolean,
  ) {}
}

export class Records {
  state: TlsState = TlsState.Handshake;
  error: TlsError | null = null;
  /** Once it is open. */
  authorized = false;
  /** Why it is not, as a `code`. */
  authorizationError = "";
  alpnProtocol = "";
  /** 0 until it is agreed on. */
  version: u16 = 0;
  suite: Suite | null = null;
  group: u16 = 0;
  isResumed = false;
  /** DER, own certificate first. */
  peerCertificates: Bytes[] = [];
  /** The own certificate that a handshake has chosen among several */
  chosen: Bytes | null = null;
  /** What was wrong with them, the name apart. */
  flaw = "";
  proved: u32 = 0;
  finished: Uint8Array = new Uint8Array(0);
  peerFinished: Uint8Array = new Uint8Array(0);
  /** What the server has sent, for who takes it out. */
  readonly newSessions: Session[] = [];
  /** Likewise, if there is a list: lines in the format of NSS. */
  keyLog: string[] | null = null;
  mostPlain: Int<512, 16384> = MOST_PLAIN;
  /** That of the client, and that of the server. */
  readonly randoms = new Uint8Array(64);
  /** The peer knows RFC 5746, or 7627. */
  isSafeToRenegotiate = false;
  hasExtendedSecret = false;
  /** RFC 9001: what is told to the peer, and what it tells */
  forQuic: Bytes | null = null;
  ofQuicPeer: Bytes | null = null;
  /** Only QUIC has a use for it. */
  takesEarlyData = false;
  triedEarlyData = false;
  hasEarlyData = false;
  modern: Suite[] = newSuites();

  protected handshake: Handshake | null = null;
  private reading: Protection | null = null;
  private writing: Protection | null = null;
  protected rememberedAs = "";
  private session: Session | null = null;
  private exporter: Hidden = new Uint8Array(0);
  private resumption: Hidden = new Uint8Array(0);
  /** What is decrypted, a gap, what is not yet, and room. */
  private incoming: Uint8Array = new Uint8Array(0);
  private plainStart: int = 0;
  private plainEnd: int = 0;
  private sealedStart: int = 0;
  private sealedEnd: int = 0;
  private out: Uint8Array = new Uint8Array(0);
  private outStart: int = 0;
  private outEnd: int = 0;
  private readonly messages = new Writer();
  private readonly waiting = new Writer();
  protected hasEnded = false;
  /** It has ended in a handshake, and the other side is not told afterwards either. */
  protected staysSilent = false;
  /** No more may be in the same record. */
  private endsFlight = false;
  /** Records in a row that have brought nothing. */
  private idle: int = 0;
  /** How much early data is still passed over. */
  skips: int = 0;
  hasBegun = false;
  /** The first handshake has gone well, whatever has happened since. */
  wasOpen = false;
  saidGoodbye = false;
  /** For a server: it stops at the first message. */
  asksFirst = false;
  /** Nothing is read until `proceed` is called. `serverName` is known. */
  question: Question | null = null;
  namer: Namer | null = null;
  /** They go out with the first data. */
  private readonly tickets = new Writer();

  protected constructor(
    readonly context: TlsContext,
    readonly isServer: boolean,
    /** What the client asks for: a name or an address. */
    public serverName: string,
  ) {}

  /** Where to put what comes from the network. Empty while too much of `plain()` waits to be consumed. */
  room(): View<Uint8Array> {
    "use no throw";
    const plain = this.plainEnd - this.plainStart, sealed = this.sealedEnd - this.sealedStart;
    if (plain >= 4 * MOST_PLAIN || this.state >= TlsState.Ended) return this.incoming.subarray(0, 0);
    if (this.incoming.length < LENT) this.moveTo(spares.pop() ?? new Uint8Array(LENT));
    if (LENT - this.sealedEnd < 2 * MOST_RECORD) {
      this.incoming.copyWithin(0, this.plainStart, this.plainEnd);
      this.incoming.copyWithin(plain, this.sealedStart, this.sealedEnd);
      this.plainStart = 0;
      this.plainEnd = this.sealedStart = plain;
      this.sealedEnd = plain + sealed;
    }
    return this.incoming.subarray(this.sealedEnd);
  }

  private moveTo(other: Own<Uint8Array>): void {
    const plain = this.plainEnd - this.plainStart;
    other.set(this.incoming.subarray(this.plainStart, this.plainEnd));
    other.set(this.incoming.subarray(this.sealedStart, this.sealedEnd), plain);
    this.sealedEnd += plain - this.sealedStart;
    this.plainStart = 0;
    this.plainEnd = this.sealedStart = plain;
    const old = this.incoming;
    this.incoming = other;
    giveBack(old);
  }

  /** Nothing more comes for now. */
  rest(): void {
    "use no throw";
    const left = this.plainEnd - this.plainStart + this.sealedEnd - this.sealedStart;
    if (this.incoming.length === LENT && left <= MOST_MOVED) this.moveTo(new Uint8Array(left));
    this.messages.shrink();
    this.handshake?.rest();
  }

  /** The first `count` bytes of `room()` have been filled. */
  received(count: int): void {
    "use no throw";
    this.sealedEnd += count;
    try {
      while (this.state < TlsState.Ended && this.question === null && this.nextRecord());
    } catch (e) {
      this.giveUp(e);
    }
    this.consumed(0);
  }

  /** What has come in and has not been looked at */
  get unread(): int {
    return this.sealedEnd - this.sealedStart;
  }

  get hasWholeRecord(): boolean {
    const left = this.incoming.subarray(this.sealedStart, this.sealedEnd);
    return left.length >= 5 && left.length >= 5 + left[3] * 256 + left[4];
  }

  proceed(): void {
    "use no throw";
    const question = this.question;
    this.question = null;
    try {
      if (question !== null) this.handshake?.take(question.hello);
      if (this.messages.length > 0) fail(Alert.Unexpected, "EXCESS_HANDSHAKE_DATA");
    } catch (e) {
      this.giveUp(e);
    }
    this.received(0);
  }

  /** The same for bytes that are somewhere else. How many it has taken. */
  receive(bytes: Uint8Array): int {
    "use no throw";
    let done = 0;
    while (done < bytes.length) {
      const room = this.room();
      const part = bytes.subarray(done, done + room.length);
      if (part.length === 0) break;
      room.set(part);
      done += part.length;
      this.received(part.length);
    }
    return this.state >= TlsState.Ended ? bytes.length : done;
  }

  plain(): View<Uint8Array> {
    return this.incoming.subarray(this.plainStart, this.plainEnd);
  }

  consumed(count: int): void {
    this.plainStart += count;
    if (this.plainStart < this.plainEnd) return;
    this.plainStart = this.plainEnd = this.sealedStart;
    if (this.sealedStart === this.sealedEnd) this.rest();
  }

  private nextRecord(): boolean {
    const all = this.incoming.subarray(this.sealedStart, this.sealedEnd);
    if (all.length < 5) return false;
    const length = (all[3] << 8) | all[4];
    if (all[1] !== 3) fail(this.hasBegun ? Alert.Version : -1, this.isServer && all[0] >= 65 && all[0] <= 90 ? "HTTP_REQUEST" : "WRONG_VERSION_NUMBER");
    const isOld = this.version > 0 && this.version < Version.Tls13;
    if (isOld && all[2] !== (this.version & 255)) fail(Alert.Version, "WRONG_VERSION_NUMBER");
    if (length > (isOld ? MOST_RECORD - 5 : MOST_PLAIN + 256)) fail(Alert.Overflow, "ENCRYPTED_LENGTH_TOO_LONG");
    if (all.length < 5 + length) return false;
    const record = all.subarray(0, 5 + length);
    this.sealedStart += record.length;
    const reading = this.reading;
    if (isOld) {
      const type = all[0];
      const size = reading === null ? length : reading.open(record, this.incoming.subarray(this.plainEnd));
      if (size < 0) fail(Alert.BadRecord, "DECRYPTION_FAILED_OR_BAD_RECORD_MAC");
      this.content(type, reading === null ? this.sealedStart - length : this.plainEnd, size);
    } else if (all[0] === Content.ChangeCipher) {
      if (this.state !== TlsState.Handshake || this.version === 0 || length !== 1 || record[5] !== 1 || this.messages.length > 0) fail(Alert.Unexpected, "UNEXPECTED_RECORD");
      this.broughtNothing();
    } else if (all[0] === Content.Data && reading !== null) {
      const plain = this.incoming.subarray(this.plainEnd);
      let end = reading.open(record, plain) - 1;
      if (end < -1) return this.skip(length);
      this.skips = 0;
      while (end >= 0 && plain[end] === 0) end--;
      if (end < 0) fail(Alert.Unexpected, "DECRYPTION_FAILED_OR_BAD_RECORD_MAC");
      this.content(plain[end], this.plainEnd, end);
    } else if (all[0] === Content.Data && this.skips > 0) {
      return this.skip(length);
    } else if (reading === null ? all[0] !== Content.Data : all[0] === Content.Alert && this.state === TlsState.Handshake) {
      this.content(all[0], this.sealedStart - length, length);
    } else {
      fail(Alert.Unexpected, "UNEXPECTED_RECORD");
    }
    return true;
  }

  private skip(length: int): boolean {
    this.skips -= length + 1;
    if (this.skips < 0) fail(Alert.BadRecord, "DECRYPTION_FAILED_OR_BAD_RECORD_MAC");
    return true;
  }

  private broughtNothing(): void {
    if (++this.idle > MOST_IDLE) fail(Alert.Unexpected, "TOO_MANY_EMPTY_FRAGMENTS");
  }

  private content(type: u8, start: int, length: int): void {
    if (length > MOST_PLAIN) fail(Alert.Overflow, "DATA_LENGTH_TOO_LONG");
    if (type === Content.Handshake && length > 0) return this.fragment(this.incoming.subarray(start, start + length));
    if (this.messages.length > 0) fail(Alert.Unexpected, "UNEXPECTED_RECORD");
    if (type === Content.Alert) return length === 2 ? this.alert(this.incoming[start], this.incoming[start + 1]) : fail(Alert.Decode, "BAD_ALERT");
    const handshake = this.handshake;
    if (type === Content.ChangeCipher && this.version < Version.Tls13 && handshake !== null) {
      return length === 1 && this.incoming[start] === 1 ? handshake.changeCipher() : fail(Alert.IllegalParameter, "BAD_CHANGE_CIPHER_SPEC");
    }
    if (type !== Content.Data || handshake !== null) fail(Alert.Unexpected, "UNEXPECTED_RECORD");
    this.plainEnd += length;
    if (length === 0) this.broughtNothing();
    else this.idle = 0;
  }

  private alert(level: u8, what: u8): void {
    if (what === Alert.Canceled || (level === 1 && what !== Alert.Close && this.version < Version.Tls13)) return this.broughtNothing();
    if (what !== Alert.Close || this.state !== TlsState.Open) fail(-1, ALERTS.get(what) ?? (what === Alert.Close ? "SSLV3_ALERT_CLOSE_NOTIFY" : "UNKNOWN_ALERT_TYPE"));
    this.state = TlsState.Ended;
  }

  protected fragment(bytes: Uint8Array): void {
    this.messages.add(bytes);
    while (this.messages.length >= 4 && this.question === null) {
      const all = this.messages.from(0);
      const size = 4 + ((all[1] << 16) | (all[2] << 8) | all[3]);
      if (size > MOST_MESSAGE) fail(Alert.IllegalParameter, "EXCESSIVE_MESSAGE_SIZE");
      if (all.length < size) return;
      const message: Bytes = all.slice(0, size);
      this.messages.drop(size);
      this.endsFlight = false;
      const handshake = this.handshake;
      if (handshake !== null) handshake.take(message);
      else this.afterwards(message);
      if (this.endsFlight && this.messages.length > 0) fail(Alert.Unexpected, "EXCESS_HANDSHAKE_DATA");
    }
  }

  private afterwards(message: Bytes): void {
    this.broughtNothing();
    if (this.version < Version.Tls13) {
      if (message[0] !== (this.isServer ? Message.ClientHello : Message.AskForHello)) fail(Alert.Unexpected, "UNEXPECTED_MESSAGE");
      if (!this.isServer && message.length > 4) fail(Alert.Decode, "BAD_HELLO_REQUEST");
      return this.renegotiate();
    }
    if (message[0] === Message.Ticket && !this.isServer) return this.takeTicket(new Reader(message.subarray(4)));
    if (message[0] !== Message.KeyUpdate || this.forQuic !== null) fail(Alert.Unexpected, "UNEXPECTED_MESSAGE");
    if (message.length !== 5 || message[4] > 1) fail(message.length === 5 ? Alert.IllegalParameter : Alert.Decode, "DECODE_ERROR");
    this.readWith(this.reading!.next());
    if (message[4] === 1 && !this.hasEnded) this.updateKey();
  }

  protected renegotiate(): void {
    fail(Alert.NoRenegotiation, "NO_RENEGOTIATION");
  }

  private takeTicket(body: Reader): void {
    const lifetime = body.u32(), disguise = body.u32(), nonce = body.sized(1), ticket = body.sized(2);
    let allowsEarlyData = false;
    for (const list = body.list(2); !list.isEmpty(); list.sized(2)) allowsEarlyData = list.u16() === 42 || allowsEarlyData;
    body.finish();
    if (ticket.length === 0) fail(Alert.Decode, "DECODE_ERROR");
    const session = this.sessionFor(nonce, Math.min(lifetime, this.context.options.sessionTimeout || 172800));
    if (!allowsEarlyData) session.earlyProtocol = "";
    session.disguise = disguise;
    session.ticket = ticket;
    if (lifetime > 0) this.keep(session);
  }

  private sendTickets(): void {
    if (this.tickets.length === 0) return;
    const all = this.tickets.from(0).slice();
    this.tickets.drop(all.length);
    this.tickets.shrink();
    this.records(Content.Handshake, all);
  }

  private updateKey(): void {
    this.sendTickets();
    this.record(Content.Handshake, new Uint8Array([Message.KeyUpdate, 0, 0, 1, 0]));
    this.writing = this.writing!.next();
  }

  protected giveUp(e: unknown): void {
    const error = e instanceof TlsError ? e : new TlsError("ERR_SSL_DECODE_ERROR", "DECODE_ERROR", e instanceof Malformed ? Alert.Decode : Alert.Internal);
    if (error.alert >= 0 && !this.hasEnded) this.record(Content.Alert, new Uint8Array([2, error.alert]));
    this.error = error;
    this.state = TlsState.Failed;
    this.destroy();
  }

  private reserve(count: int): View<Uint8Array> {
    if (this.outEnd + count > this.out.length) {
      const size = Math.max(LENT, 2 * (this.outEnd - this.outStart + count));
      const more = (size === LENT ? spares.pop() : undefined) ?? new Uint8Array(size);
      more.set(this.out.subarray(this.outStart, this.outEnd));
      this.out = more;
      this.outEnd -= this.outStart;
      this.outStart = 0;
    }
    this.outEnd += count;
    return this.out.subarray(this.outEnd - count, this.outEnd);
  }

  protected record(type: u8, data: Uint8Array): void {
    const isNew = this.version === Version.Tls13;
    const isSealed = this.writing !== null && !(isNew && type === Content.ChangeCipher);
    const record = this.reserve(5 + (isSealed ? this.writing!.sizeFor(data.length) : data.length));
    record[0] = isSealed && isNew ? Content.Data : type;
    record[1] = 3;
    record[2] = isNew ? 3 : this.version > 0 ? this.version : 1;
    record[3] = (record.length - 5) >> 8;
    record[4] = record.length - 5;
    if (isSealed) this.writing!.seal(type, data, record);
    else record.set(data, 5);
  }

  private records(type: u8, data: Uint8Array): void {
    for (let at = 0; at < data.length; at += this.mostPlain) {
      if (type === Content.Data && this.writing!.sequence >= RECORDS_FOR_A_KEY && this.version === Version.Tls13) this.updateKey();
      this.record(type, data.subarray(at, at + this.mostPlain));
    }
  }

  /** Takes all of it. Before the handshake is over, it waits. */
  send(bytes: Uint8Array): void {
    "use no throw";
    if (this.hasEnded) return;
    if (this.handshake !== null) return this.waiting.add(bytes);
    this.sendTickets();
    this.records(Content.Data, bytes);
  }

  outgoing(): View<Uint8Array> {
    return this.out.subarray(this.outStart, this.outEnd);
  }

  sent(count: int): void {
    this.outStart += count;
    if (this.outStart < this.outEnd) return;
    this.outStart = this.outEnd = 0;
    const none = new Uint8Array(0);
    const old = this.out;
    this.out = none;
    giveBack(old);
  }

  /** Tells the peer that nothing more is sent. */
  end(makesUp: boolean = true): void {
    "use no throw";
    if (!this.hasEnded) this.staysSilent = this.handshake !== null && !makesUp;
    if (!this.hasEnded && this.handshake === null) {
      this.sendTickets();
      this.record(Content.Alert, new Uint8Array([1, Alert.Close]));
      this.saidGoodbye = true;
    }
    this.hasEnded = true;
  }

  /** Wipes the keys. Call it when the socket is closed. */
  destroy(): void {
    "use no throw";
    this.hasEnded = true;
    if (this.state < TlsState.Ended) this.state = TlsState.Ended;
    this.handshake?.wipe();
    this.handshake = null;
    this.question = null;
    this.reading = null;
    this.writing = null;
    this.exporter = new Uint8Array(0);
    this.resumption = new Uint8Array(0);
  }

  /** It may be of no use for resuming. */
  latestSession(): Session | null {
    return this.session ?? (this.state === TlsState.Open ? this.sessionFor(EMPTY, 0) : null);
  }

  /** RFC 5705. Null if it cannot be done. */
  exportKeys(label: string, context: Uint8Array | null, length: int): Hidden | null {
    const suite = this.suite;
    if (suite === null || this.exporter.length === 0 || (context?.length ?? 0) > 0xffff) return null;
    if (this.version < Version.Tls13) {
      const more = context === null ? EMPTY : concat(new Uint8Array([context.length >> 8, context.length & 255]), context);
      return pseudoRandom(this.version, suite, this.exporter, label, concat(this.randoms, more), length);
    }
    if (label.length > 249 || length > 255 * sizeOf(suite.digest)) return null;
    const secret = expandLabel(suite.digest, this.exporter, label, digestOf(suite.digest, EMPTY), sizeOf(suite.digest));
    return expandLabel(suite.digest, secret, "exporter", digestOf(suite.digest, context ?? EMPTY), length & 0xffff);
  }

  // ── for the handshake ──

  continueWith(handshake: Handshake): void {
    this.handshake?.wipe();
    this.handshake = handshake;
  }

  log(label: string, secret: In): void {
    this.keyLog?.push(label + " " + hex(this.randoms.subarray(0, 32)) + " " + hex(declassify(secret)) + "\n");
  }

  exportFrom(secret: In): void {
    this.exporter = secret.slice();
  }

  resumeFrom(secret: In): void {
    this.resumption = secret.slice();
  }

  /** Before 1.3 there is only one. */
  sessionFor(nonce: Uint8Array, lifetime: u32): Session {
    const suite = this.suite!;
    const isNew = this.version === Version.Tls13;
    const session = new Session(this.version, suite, isNew ? expandLabel(suite.digest, this.resumption, "resumption", nonce, sizeOf(suite.digest)) : this.exporter.slice());
    session.lifetime = lifetime;
    session.proved = this.proved;
    session.flaw = this.flaw;
    if (this.takesEarlyData) session.earlyProtocol = this.alpnProtocol;
    session.certificates = this.peerCertificates.slice();
    return session;
  }

  keep(session: Session, isNew: boolean = true): void {
    this.session = session;
    if (this.rememberedAs !== "") this.context.shared.remember(this.rememberedAs, session);
    else if (isNew && this.newSessions.length < MOST_IDLE) this.newSessions.push(session);
  }

  /** Those that are not sealed have records of their own. */
  sendMessages(messages: Uint8Array): void {
    if (this.writing !== null) return this.records(Content.Handshake, messages);
    for (let at = 0; at + 4 <= messages.length; ) {
      const end = at + 4 + ((messages[at + 1] << 16) | (messages[at + 2] << 8) | messages[at + 3]);
      this.records(Content.Handshake, messages.subarray(at, end));
      at = end;
    }
  }

  sendLater(tickets: Uint8Array): void {
    this.tickets.add(tickets);
  }

  /** In 1.3 it is for what is on the way and only knows the versions before. */
  changeCipher(): void {
    this.record(Content.ChangeCipher, new Uint8Array([1]));
  }

  readWith(keys: Own<Protection>): void {
    this.reading = keys;
    this.endsFlight = true;
  }

  writeWith(keys: Own<Protection>): void {
    this.writing = keys;
  }

  useEarly(suite: Suite, secret: In): void {}

  proofOfPeer(transcript: Uint8Array): Secret<Uint8Array> {
    return this.reading!.proof(transcript);
  }

  proof(transcript: Uint8Array): Secret<Uint8Array> {
    return this.writing!.proof(transcript);
  }

  open(): void {
    this.handshake = null;
    this.state = TlsState.Open;
    this.endsFlight = this.wasOpen = true;
    if (this.waiting.length > 0 || this.hasEnded) this.sendTickets();
    this.records(Content.Data, this.waiting.from(0));
    this.waiting.drop(this.waiting.length);
    this.waiting.shrink();
    if (this.hasEnded && !this.staysSilent) this.record(Content.Alert, new Uint8Array([1, Alert.Close]));
  }
}
