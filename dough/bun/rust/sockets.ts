// Sockets and timers of the host's loop. For what tools/from-rust/exact makes.
import { Descriptor, latin1, sys } from "dough";
import { Alarm, afterJobs, checkpoint, enter, leave } from "../../engine/host/loop.ts";
import { Trouble, WRONG_NAME } from "../../engine/host/net/tls-trouble.ts";
import { isFor } from "../crypto/chain.ts";
import { Digest, digestOf } from "../crypto/hash.ts";
import { blocksOf, KeyKind, PublicKey, schemeIn } from "../crypto/keys.ts";
import { choice } from "../crypto/roots.ts";
import { usualOptions } from "../crypto/tls-context.ts";
import { Namer, Refusal, Tls, TlsContext, TlsOptions, TlsState } from "../crypto/tls.ts";
import { Certificate } from "../crypto/x509.ts";
import { isOfLookUp, TRY_AGAIN } from "../dns/at-once.ts";
import { dial as dialHost } from "../dns/dial.ts";
import { Family } from "../net/address.ts";
import { beforeWaiting, loop, openFor, soon } from "../net/poller.ts";
import { Err, Peer, Room, Socket } from "../net/socket.ts";
import { bytesOf, kept, NOTHING } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { Later, reporting, startHost } from "./script.ts";
import { withTimers } from "./turning.ts";
import { released } from "./system.ts";

const enum Event {
  Opened,
  Received,
  Drained,
  Ended,
  Closed,
  TimedOut,
  NotMade,
  NotFound,
  Secured,
  /** It answers with `refuseName`. */
  AsksName,
}

/** What connections share */
export class Secrets {
  private readonly made = new Map<string, TlsContext>();

  constructor(private readonly options: TlsOptions) {}

  context(protocols: string[], rejects: boolean): TlsContext {
    const key = String(rejects) + protocols.join();
    const known = this.made.get(key);
    if (known !== undefined) return known;
    const options = this.options.copy();
    options.alpn = protocols.slice();
    options.rejectUnauthorized = rejects;
    const made = new TlsContext(options);
    this.made.set(key, made);
    return made;
  }
}

let refusal = "";
export const chooseRoots = (flag: Bytes): void => void (choice.flag = latin1(flag));
export const refusalOfSecrets = (): Bytes => bytesOf(refusal);

/** `texts`: key, cert, ca, crl, ciphers, sigalgs, curves. `numbers`: versions, and limits to renegotiation. */
export function newSecrets(texts: Lasting<Bytes[]>, numbers: Lasting<u32[]>, trustsPart: boolean): Secrets | null {
  const options = usualOptions();
  [options.key, options.cert, options.crl] = [latin1(texts[0]), latin1(texts[1]), latin1(texts[3])];
  options.namesCa = texts[2].length > 0;
  options.trustsNobody &&= !options.namesCa;
  options.ca = latin1(texts[2]) || options.ca;
  options.ciphers = latin1(texts[4]) || options.ciphers;
  options.sigalgs = latin1(texts[5]);
  options.ecdhCurve = latin1(texts[6]) || options.ecdhCurve;
  options.minVersion = Math.max(numbers[0] & 0xffff || options.minVersion, 0x301);
  options.maxVersion = Math.min(numbers[1] & 0xffff || options.maxVersion, 0x304);
  if (numbers[2] > 0 || numbers[3] > 0) [options.renegotiationLimit, options.renegotiationWindow] = [numbers[2], numbers[3]];
  options.allowPartialTrustChain = trustsPart;
  options.ignoresHost = true;
  const made = new Secrets(options);
  try {
    made.context([], false);
    return made;
  } catch (e) {
    refusal = e instanceof Refusal ? e.message || e.reason : "";
    return null;
  }
}

/** One end of a secure connection, which can be told what to ask for until it is begun */
export class Secure {
  name = "";
  protocols: string[] = [];
  rejects = false;
  tls: Tls | null = null;

  constructor(private readonly secrets: Secrets) {}

  begin(): Tls {
    return (this.tls ??= Tls.client(this.secrets.context(this.protocols, this.rejects), this.name));
  }
}

export const newSecure = (secrets: Secrets): Secure => new Secure(secrets);
export const nameServer = (it: Secure, name: Bytes): void => void (it.name = latin1(name));
export const rejectInHandshake = (it: Secure): void => void (it.rejects = true);
export const agreedProtocol = (it: Secure): Bytes => bytesOf(it.tls?.alpnProtocol ?? "");
export const certificateCount = (it: Secure): usize => it.tls?.peerCertificates.length ?? 0;
export const certificateAt = (it: Secure, index: usize): Bytes => kept(it.begin().peerCertificates[index]);
export const hasShakenHands = (it: Secure): boolean => it.begin().state !== TlsState.Handshake;
export const hasFailedSecurely = (it: Secure): boolean => it.begin().state === TlsState.Failed;
export const hasEndedSecurely = (it: Secure): boolean => it.begin().state === TlsState.Ended;
export const unsealPart = (it: Secure, bytes: Bytes): usize => Math.max(it.begin().receive(bytes), 0);
export const seal = (it: Secure, bytes: Bytes): void => it.begin().send(bytes);
export const sealEnd = (it: Secure): void => it.begin().end();

export function takeSealed(it: Secure): Bytes {
  const all = kept(it.begin().outgoing());
  it.begin().sent(all.length);
  return all;
}

export function takePlain(it: Secure): Bytes {
  const all = kept(it.begin().plain());
  it.begin().consumed(all.length);
  return all;
}

/** Each is preceded by its length. */
export function offerProtocols(it: Secure, all: Bytes): void {
  it.protocols = [];
  for (let at = 0; at < all.length; at += all[at] + 1) it.protocols.push(latin1(all.subarray(at + 1, at + 1 + all[at])));
}

export function isPeerNamed(it: Secure, name: Bytes): boolean {
  try {
    return certificateCount(it) > 0 && isFor(new Certificate(certificateAt(it, 0)), latin1(name));
  } catch {
    return false;
  }
}

/** RFC 5929 4.1 */
export function hashForBinding(der: Bytes): Bytes | null {
  try {
    const scheme = schemeIn(new Certificate(der).algorithm);
    if (scheme === null || scheme.kind >= KeyKind.Ed25519) return null;
    return kept(digestOf(scheme.digest === Digest.Sha1 || scheme.digest === Digest.Md5 ? Digest.Sha256 : scheme.digest, der));
  } catch {
    return null;
  }
}

/** Null if it is no key, nothing if the message does not fit */
export function encryptedFor(pem: Bytes, message: Bytes): Bytes | null {
  try {
    const key = PublicKey.from(blocksOf(pem, "PUBLIC KEY").all.filter(block => block.label === "PUBLIC KEY")[0]?.der ?? NOTHING).rsa();
    return key === null ? null : kept(key.encryptOaep(Digest.Sha1, Digest.Sha1, NOTHING, message) ?? NOTHING);
  } catch {
    return null;
  }
}

/** The code and the message, each with a zero after it */
export function troubleOf(it: Secure): [Bytes, Bytes] | null {
  if (it.begin().authorizationError === WRONG_NAME) return [bytesOf(WRONG_NAME + "\0"), bytesOf("Hostname/IP does not match certificate's altnames\0")];
  const found = Trouble.of(it.begin());
  return found === null ? null : [bytesOf(found.code + "\0"), bytesOf(found.message + "\0")];
}

type Listener = (event: u8, code: i32, bytes: Bytes) => void;

/** What has come in is there until the listener returns, as in the original. */
class Arrivals extends Room {
  readonly bytes: Bytes = new Uint8Array(524288);

  get room(): usize {
    return this.bytes.length;
  }

  fillFrom(fd: Descriptor): int {
    return sys.receive(fd, this.bytes, 0);
  }
}
let arrivals: Arrivals | null = null;
let isTelling = false;

class Asking extends Namer {
  constructor(private readonly wire: Wire) {
    super();
  }

  isWrong(): boolean {
    return this.wire.askName();
  }
}

export class Wire extends Peer {
  socket: Socket | null = null;
  secure: Secure | null = null;
  isOpen = false;
  isBystander = false;
  isShutDown = false;
  refusesName = false;
  private isSecured = false;
  /** What the owner has given as the reason, if it is the owner that closes */
  reason: i32 = 0;

  constructor(private readonly listener: Listener) {
    super();
  }

  private tell(event: Event, code: i32, bytes: Bytes): void {
    reporting(() => this.listener(event, code, bytes));
  }

  /** A look-up fails with the codes of `getaddrinfo`. */
  private tellNotMade(error: int): void {
    if (isOfLookUp(error)) this.tell(Event.NotFound, error === TRY_AGAIN ? -3 : -2, NOTHING);
    else this.tell(Event.NotMade, error === 0 ? this.reason : (0 - error) | 0, NOTHING);
  }

  notMade(error: int): void {
    soon(new Later(() => this.tellNotMade(error)));
  }

  begin(): void {
    const { socket, secure } = this;
    if (socket === null || secure === null || secure.tls !== null) return;
    socket.allowsHalfOpen = false;
    reporting(() => {
      secure.begin().namer = new Asking(this);
      socket.secure(secure.begin(), NOTHING);
    });
  }

  askName(): boolean {
    this.tell(Event.AsksName, 0, NOTHING);
    return this.refusesName;
  }

  opened(): void {
    this.isOpen = true;
    if (this.secure !== null) this.socket?.hold();
    this.tell(Event.Opened, 0, NOTHING);
    this.begin();
    if (this.secure === null) this.socket?.askForRoom();
  }

  secured(tls: Tls): void {
    this.isSecured = true;
    this.tell(Event.Secured, tls.state === TlsState.Failed ? 0 : 1, NOTHING);
  }

  renegotiated(tls: Tls): void {
    this.secured(tls);
  }

  broken(tls: Tls): void {
    this.secured(tls);
  }

  roomOffered(): Arrivals | null {
    return isTelling ? null : (arrivals ??= new Arrivals());
  }

  filled(count: int): void {
    isTelling = true;
    this.tell(Event.Received, 0, arrivals!.bytes.subarray(0, count));
    isTelling = false;
  }

  received(bytes: Uint8Array): void {
    const offered = this.roomOffered();
    if (offered === null || bytes.length > offered.room) return this.tell(Event.Received, 0, kept(bytes));
    offered.bytes.set(bytes);
    this.filled(bytes.length);
  }

  drained(): void {
    this.tell(Event.Drained, 0, NOTHING);
  }

  /** Of a secure connection only the close is told. */
  ended(): void {
    if ((this.secure?.tls ?? null) === null) this.tell(Event.Ended, 0, NOTHING);
  }

  closed(error: int): void {
    const isInterrupted = this.isOpen && !this.isSecured && (this.secure?.tls ?? null) !== null;
    this.socket = null;
    if (this.isBystander) loop.bystanders--;
    if (isInterrupted) this.tell(Event.Secured, -1, NOTHING);
    if (this.isOpen) this.tell(Event.Closed, error === 0 ? this.reason : (0 - error) | 0, NOTHING);
    else this.tellNotMade(error);
  }

  timedOut(): void {
    this.tell(Event.TimedOut, 0, NOTHING);
  }
}

/** To a path if there is no port */
export function dial(place: Bytes, port: i32, secrets: Secrets | null, tell: Own<Listener>): Wire {
  const wire = new Wire(tell);
  const socket = port < 0 ? Socket.connectTo(latin1(place)) : dialHost(latin1(place), port & 0xffff, null);
  wire.secure = secrets === null ? null : new Secure(secrets);
  if (typeof socket === "number") wire.notMade(socket);
  else {
    socket.allowsHalfOpen = true;
    socket.peer = wire;
    wire.socket = socket;
  }
  return wire;
}

export function adoptWire(number: i32, tell: Own<Listener>): Wire | null {
  const fd = released(number);
  if (typeof fd === "number") return null;
  sys.setFlags(fd, 4, 0o4000);
  const socket = Socket.of(fd, false);
  if (typeof socket === "number") return null;
  const wire = new Wire(tell);
  socket.allowsHalfOpen = true;
  socket.peer = wire;
  wire.socket = socket;
  wire.isOpen = wire.isBystander = true;
  loop.bystanders++;
  return wire;
}

export const secureOf = (wire: Wire): Secure | null => wire.secure;
export const secureWith = (wire: Wire, secrets: Secrets): void => void (wire.secure = new Secure(secrets));
export const beginHandshake = (wire: Wire): void => wire.begin();
export const isWireOpen = (wire: Wire): boolean => wire.isOpen;
export const isWireClosed = (wire: Wire): boolean => wire.socket === null;
export const isWireShutDown = (wire: Wire): boolean => wire.isShutDown;
export const pauseWire = (wire: Wire): void => wire.socket?.pause();
export const dropFlightOfWire = (wire: Wire): void => wire.socket?.dropHeldFlight();
export const refuseName = (wire: Wire): void => void (wire.refusesName = true);
export const resumeWire = (wire: Wire): void => wire.socket?.resume();
export const timeWire = (wire: Wire, seconds: u32): void => wire.socket?.setTimeout(seconds);
export const setOptionOfWire = (wire: Wire, level: u8, name: u8, value: i32): int => wire.socket?.setOption(level, name, value) ?? -9;
export const hasInputOnWire = (wire: Wire): boolean => wire.socket?.hasPendingRead() === true;
export const portOfPeer = (wire: Wire): i32 => wire.socket?.remoteAddress()?.port ?? -1;

export function addressOfPeer(wire: Wire): Bytes {
  const address = wire.socket?.remoteAddress() ?? null;
  if (address === null || address.family === Family.Unix) return NOTHING;
  return kept(address.family === Family.V4 ? address.bytes.subarray(4, 8) : address.bytes.subarray(8, 24));
}

export function sendOnWire(wire: Wire, bytes: Bytes): int {
  const sent = wire.socket?.send(bytes) ?? 0;
  if (sent < bytes.length) wire.socket?.askForRoom();
  return sent === Err.Again ? 0 : sent;
}

export function shutDownWire(wire: Wire): void {
  wire.isShutDown = true;
  wire.socket?.shutDown();
}

/** 1 is for a reset */
export function closeWire(wire: Wire, how: i32): void {
  wire.reason = how;
  if (how === 1) wire.socket?.reset();
  else wire.socket?.close();
}

export class Bell extends Alarm {
  constructor(private readonly todo: () => void) {
    super();
  }

  ring(): void {
    reporting(this.todo);
  }

  outlastsScripts(): boolean {
    return true;
  }
}

/** It does not keep the process alive. */
export function ringAfter(ms: number, todo: Own<() => void>): Bell {
  const made: Bell[] = [];
  withTimers(() => {
    startHost();
    made.push(new Bell(todo));
    openFor(null, () => made[0].set(Math.max(ms, 1)));
  });
  return made[0];
}

export const silence = (it: Bell): void => withTimers(() => it.silence());
export const keepHouse = (it: Bell): void => void (it.keepsHouse = true);

export const whenJobsAreDone = (todo: Own<() => void>): void => afterJobs(new Later(todo));
export const beforeLoopWaits = (todo: Own<() => void>): void => beforeWaiting(new Later(todo));
export const enterScript = (): void => enter();

export function leaveScript(runsJobs: boolean): void {
  leave();
  if (runsJobs) checkpoint();
}
