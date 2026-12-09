import type { Socket } from "../../bun/net/socket.ts";
import { MOST_CONTROL_BYTES, Opcode } from "../../bun/websocket/frames.ts";
import type { Agreement } from "../../bun/websocket/handshake.ts";
import { Accepted, Behavior, Sent, Topics } from "../../bun/websocket/server.ts";
import { validUtf8 } from "../utf8.ts";
import { Blob, Request } from "./bodies.ts";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { $withBytes } from "./digests.ts";
import { $Uint8Array } from "./typed.ts";
import { option } from "./ways.ts";

const BINARY_TYPES = ["nodebuffer", "arraybuffer", "uint8array", "blob"], OTHER_NAMES = ["Buffer", "ArrayBuffer", "Uint8Array", "buffer"];
const SIZES = "disable shared dedicated 3KB 4KB 8KB 16KB 32KB 64KB 128KB 256KB".split(" "), SERVER_BITS = new Uint8Array([0, 0, 15, 9, 9, 10, 11, 12, 13, 14, 15]), CLIENT_BITS = new Uint8Array([0, 0, 15, 11, 12, 13, 14, 15, 15, 15, 15]);

export function refuse(message: string): never {
  throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", message);
}

export function called<A>(f, self, ...args: A) {
  return $calledLoosely(f, args, self);
}

/** An error that the process outlives */
export function survive(e: unknown): void {
  console.error(e instanceof Error ? (e.name === "Error" ? "error" : e.name) + ": " + e.message : "error: " + $stringOf(e));
}

export function binaryValue(bytes: Buffer, type: string): unknown {
  return type === "nodebuffer" ? bytes : type === "uint8array" ? $Uint8Array.$of(bytes.$items) : type === "blob" ? new Blob([bytes]) : bytes.buffer;
}

function isBinary(it) {
  return $kindOf(it) === $Kind.Typed || $classNameOf(it) === "ArrayBuffer" || $classNameOf(it) === "DataView";
}

export function withPayload<T, R>(name: string, payload: T, use: (bytes: Uint8Array, opcode: Opcode) => R): R {
  return $asMade(payload, (it): R => {
    if (isBinary(it)) return $withBytes(it, "utf8", (bytes): R => use(bytes, Opcode.Binary));
    if (!(it instanceof Blob)) return $withUtf8($textOf(it), (bytes): R => use(bytes, Opcode.Text));
    if (it.$isFile()) throw new Error(name + " cannot send a file- or S3-backed Blob synchronously; await blob.bytes() first");
    return use(it.$contents(), Opcode.Binary);
  });
}

export function outcome(sent: Sent, length: int): number {
  return sent === Sent.Yes ? length : sent === Sent.Later ? -1 : 0;
}

export function expectControlSize(length: int): void {
  if (length > MOST_CONTROL_BYTES) throw new RangeError("The data size must not be greater than " + MOST_CONTROL_BYTES + " bytes. Received " + length + " bytes.");
}

/** As much as fits in a frame */
function shortened(reason: string): string {
  const bytes = new TextEncoder().encode(reason.slice(0, MOST_CONTROL_BYTES - 1));
  let end = Math.min(bytes.length, MOST_CONTROL_BYTES - 2);
  while (end > 0 && end < bytes.length && (bytes[end] & 192) === 128) end--;
  return validUtf8(bytes.subarray(0, end)) ?? "";
}

function mustFit<T>(name: string, data: T, isText: boolean): void {
  if (!$asMade(data, (it): boolean => (isText ? typeof it === "string" : isBinary(it) || it instanceof Blob))) throw new Error(name + " expects " + (isText ? "a string" : "a Blob or BufferSource"));
}

function topicFrom(name: string, topic: string): string {
  if (topic === "") throw new Error(name + " requires a non-empty topic name");
  return topic;
}

function handlerIn(options, name) {
  const f = option(options, name);
  if (f != null && typeof f !== "function") refuse("websocket expects a function for the '" + name + "' option");
  return f;
}

function integerIn(options, name, otherwise: number): number {
  const n: number = option(options, name) ?? otherwise;
  return Number.isInteger(n) ? n : refuse("websocket expects " + name + " to be an integer");
}

/** The place in `SIZES`, or -1 if it is not given */
function sizeIn(options, name): int {
  const given = option(options, name);
  if (given === undefined || typeof given === "boolean") return given === undefined ? -1 : given ? 1 : 0;
  const found = SIZES.indexOf(given);
  return found >= 0 ? found : refuse("websocket expects a valid " + name + ' option, either "disable" "shared" "dedicated" "3KB" "4KB" "8KB" "16KB" "32KB" "64KB" "128KB" or "256KB"');
}

export function clampedToU32(n: number): u32 {
  return Math.min(Math.max(n, 0), 4294967295) >>> 0;
}

type Heard = (socket: ServerWebSocket) => void;
type HeardWith = (socket: ServerWebSocket, data: unknown) => void;

export class Events {
  error: HeardWith | null = null;
  message: HeardWith | null = null;
  open: Heard | null = null;
  close: ((socket: ServerWebSocket, code: number, reason: string) => void) | null = null;
  drain: Heard | null = null;
  ping: HeardWith | null = null;
  pong: HeardWith | null = null;
  readonly publishesToSelf: boolean;
  readonly behavior = new Behavior();

  constructor(from) {
    const b = this.behavior, compression = option(from, "perMessageDeflate"), seconds = Math.max(integerIn(from, "idleTimeout", b.idleTimeout), 0);
    const error = handlerIn(from, "error"), message = handlerIn(from, "message"), open = handlerIn(from, "open"), close = handlerIn(from, "close");
    const drain = handlerIn(from, "drain"), ping = handlerIn(from, "ping"), pong = handlerIn(from, "pong");
    if (error != null) this.error = (socket, e) => void called(error, undefined, e, socket);
    if (message != null) this.message = (socket, data) => void called(message, undefined, socket, data);
    if (open != null) this.open = socket => void called(open, undefined, socket);
    if (close != null) this.close = (socket, code, reason) => void called(close, undefined, socket, code, reason);
    if (drain != null) this.drain = socket => void called(drain, undefined, socket);
    if (ping != null) this.ping = (socket, data) => void called(ping, undefined, socket, data);
    if (pong != null) this.pong = (socket, data) => void called(pong, undefined, socket, data);
    if (typeof compression !== "object" || compression === null) {
      b.negotiates = b.compresses = compression === true;
    } else {
      const compress = sizeIn(compression, "compress"), decompress = sizeIn(compression, "decompress");
      b.negotiates = compress > 0 || decompress > 0;
      b.compresses = compress !== 0;
      b.serverBits = SERVER_BITS[Math.max(compress, 0)];
      b.clientBits = CLIENT_BITS[Math.max(decompress, 0)];
    }
    if (seconds > 960) refuse("websocket expects idleTimeout to be 960 or less");
    b.idleTimeout = seconds === 0 ? 0 : Math.max(seconds, 8) & 1023;
    b.mostBytes = clampedToU32(integerIn(from, "maxPayloadLength", b.mostBytes));
    b.mostBuffered = clampedToU32(integerIn(from, "backpressureLimit", b.mostBuffered));
    b.closesWhenFull = option(from, "closeOnBackpressureLimit") === true;
    b.sendsPings = option(from, "sendPings") !== false;
    this.publishesToSelf = option(from, "publishToSelf") === true;
  }
}

/** What the sockets of a server share */
export class Circle {
  readonly topics = new Topics();
  readonly sockets = new Set<ServerWebSocket>();
  events: Events | null = null;

  constructor(readonly left: () => void) {}
}

class Link extends Accepted {
  constructor(
    socket: Socket,
    agreement: Agreement | null,
    private readonly owner: ServerWebSocket,
    private readonly circle: Circle,
  ) {
    super(socket, agreement, circle.topics);
  }

  protected behavior(): Behavior {
    return this.circle.events!.behavior;
  }

  protected gotText(text: string): void {
    $tellLater(() => this.owner.$hear(this.circle.events!.message, text));
  }

  protected gotBytes(bytes: Uint8Array, opcode: Opcode): void {
    const events = this.circle.events!, handler = opcode === Opcode.Binary ? events.message : opcode === Opcode.Ping ? events.ping : events.pong;
    if (handler === null) return;
    const copy = Buffer.$of(bytes.slice());
    $tellLater(() => this.owner.$hear(handler, binaryValue(copy, this.owner.binaryType)));
  }

  protected gotRoom(): void {
    $tellLater(() => this.owner.$drained());
  }

  protected concluded(code: int, reason: string): void {
    $tellLater(() => this.owner.$closed(code, reason));
  }
}

export class ServerWebSocket {
  #type = "nodebuffer";
  #address: string | undefined = undefined;
  /** Null once it is closed */
  #link: Link | null = null;

  constructor(
    private readonly $circle: Circle,
    public data: unknown,
    private readonly $request: Request,
  ) {}

  private $hasMore(): void {}

  private $isNeverShown(): void {}

  #carefully(work: () => void): boolean {
    try {
      return work(), true;
    } catch (e) {
      const handler = this.$circle.events!.error;
      if (handler === null) survive(e);
      else handler(this, e);
      return false;
    }
  }

  $open(socket: Socket, agreement: Agreement | null): void {
    const link = new Link(socket, agreement, this, this.$circle);
    this.#link = link;
    socket.peer = link;
    socket.allowsHalfOpen = true;
    socket.resume();
    link.restartTimeout();
    this.$circle.sockets.add(this);
    $tellLater(() => void (this.#carefully(() => this.$circle.events!.open?.(this)) || this.terminate()));
  }

  $hear(handler: HeardWith | null, data: unknown): void {
    if (this.#link !== null) this.#carefully(() => handler?.(this, data));
  }

  $drained(): void {
    if (this.#link !== null) this.#carefully(() => this.$circle.events!.drain?.(this));
  }

  #leave(): void {
    if (this.$circle.sockets.delete(this)) this.$circle.left();
  }

  $closed(code: int, reason: string): void {
    this.#link = null;
    this.$request.$abort("The connection was closed.");
    this.#carefully(() => this.$circle.events!.close?.(this, code, reason));
    this.#leave();
  }

  $dismiss(): void {
    this.#link?.end(1001, "Server closed");
  }

  #send<T>(name: string, data: T, compresses: boolean): number {
    const sent = withPayload(name, data, (bytes, opcode) => outcome(this.#link?.send(bytes, opcode, compresses) ?? Sent.No, bytes.length));
    return $tellAll(), sent;
  }

  send<T>(data: T, compress?: boolean): number {
    if (this.#link === null) return 0;
    if (data == null) throw new Error("send requires a non-empty message");
    return this.#send("send", data, compress === true);
  }

  sendText<T>(data: T, compress?: boolean): number {
    return this.#link === null ? 0 : (mustFit("sendText", data, true), this.#send("sendText", data, compress === true));
  }

  sendBinary<T>(data: T, compress?: boolean): number {
    return this.#link === null ? 0 : (mustFit("sendBinary", data, false), this.#send("sendBinary", data, compress === true));
  }

  #control<T>(name: string, data: T, opcode: Opcode): number {
    if (this.#link === null) return 0;
    const sent = withPayload(name, data ?? "", bytes => (expectControlSize(bytes.length), outcome(this.#link?.send(bytes, opcode, false) ?? Sent.No, bytes.length)));
    return $tellAll(), sent;
  }

  ping(data?): number {
    return this.#control("ping", data, Opcode.Ping);
  }

  pong(data?): number {
    return this.#control("pong", data, Opcode.Pong);
  }

  #publish<T>(name: string, topic: string, data: T, compresses: boolean): number {
    const sender = this.$circle.events!.publishesToSelf ? null : this.#link;
    const sent = withPayload(name, data, (bytes, opcode) => outcome(this.$circle.topics.publish(topic, sender, bytes, opcode, compresses), bytes.length));
    return $tellAll(), sent;
  }

  publish<T>(topic: string, data: T, compress?: boolean): number {
    topicFrom("publish", topic);
    if (data == null) throw new Error("publish requires a non-empty message");
    return this.#publish("publish", topic, data, compress === true);
  }

  publishText<T>(topic: string, data: T, compress?: boolean): number {
    return mustFit("publishText", data, true), this.#publish("publishText", topic, data, compress === true);
  }

  publishBinary<T>(topic: string, data: T, compress?: boolean): number {
    return topicFrom("publishBinary", topic), mustFit("publishBinary", data, false), this.#publish("publishBinary", topic, data, compress === true);
  }

  subscribe(topic: string): boolean {
    return this.#link?.subscribe(topicFrom("subscribe", topic)) ?? false;
  }

  unsubscribe(topic: string): boolean {
    return this.#link?.unsubscribe(topicFrom("unsubscribe", topic)) ?? false;
  }

  isSubscribed(topic: string): boolean {
    return this.#link?.subscriptions.has(topicFrom("isSubscribed", topic)) ?? false;
  }

  get subscriptions(): $Placed<string[]> {
    return [...(this.#link?.subscriptions ?? new Set<string>())];
  }

  #end(how: (link: Link) => void): void {
    const link = this.#link;
    if (link === null) return;
    this.#link = null;
    $below(() => how(link));
    this.#leave();
  }

  close(code: number = 1000, reason: string = ""): void {
    this.#end(link => link.end(code | 0, shortened(reason)));
  }

  terminate(): void {
    this.#end(link => link.terminate());
  }

  cork(f) {
    return called(f, this, this);
  }

  pause(): void {
    this.#link?.pause();
  }

  resume(): void {
    this.#link?.resume();
  }

  get isPaused(): boolean {
    return this.#link?.socket.paused === true;
  }

  getBufferedAmount(): number {
    return this.#link?.socket.blocked === true ? this.#link!.socket.buffered : 0;
  }

  get readyState(): number {
    return this.#link === null ? 3 : 1;
  }

  get remoteAddress(): string {
    return (this.#address ??= this.#link?.socket.remoteAddress()?.ip)!;
  }

  get binaryType(): string {
    return this.#type;
  }

  set binaryType(name: string) {
    const known = Math.max(BINARY_TYPES.indexOf(name), OTHER_NAMES.indexOf(name) % 3);
    if (known < 0) refuse('ServerWebSocket.binaryType must be "nodebuffer", "arraybuffer", "uint8array", or "blob"');
    this.#type = BINARY_TYPES[known];
  }

  get [Symbol.toStringTag](): string {
    return "ServerWebSocket";
  }
}
