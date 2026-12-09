"use dough";
import { validUtf8 } from "dough";
import { Socket } from "../../../bun/net/socket.ts";
import { MOST_CONTROL_BYTES, Opcode } from "../../../bun/websocket/frames.ts";
import { Agreement } from "../../../bun/websocket/handshake.ts";
import { Accepted, Behavior, Sent } from "../../../bun/websocket/server.ts";
import * as E from "../../index.ts";
import { Args, Loose, JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { checkpoint } from "../loop.ts";
import { invalidArgument, strings } from "../system.ts";
import { BlobObject } from "./blob.ts";
import { ServerObject } from "./serve.ts";
import { Events } from "./serve-config.ts";
import { Fate } from "./served-request.ts";
import { copyOf, Handler, isBinary, Native, newError, newNodeBuffer, newUint8Array, refuse, reportValue, withBytes } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

const BINARY_TYPES = ["nodebuffer", "arraybuffer", "uint8array", "blob"];
const OTHER_NAMES = ["Buffer", "ArrayBuffer", "Uint8Array", "buffer"];
const MOST_REASON_BYTES = MOST_CONTROL_BYTES - 2;
let socketShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(socketShape, (socketShape = it)), () => E.NO_SHAPE);

export const enum Accepts {
  Anything,
  EvenNothing,
  Text,
  Binary,
  Control,
}

export function binaryValue(bytes: Uint8Array, type: string): JS {
  const copy = copyOf(bytes);
  return type === "nodebuffer" ? newNodeBuffer(copy) : type === "uint8array" ? newUint8Array(copy) : type === "blob" ? BlobObject.of(copy) : E.newBuffer(E.blockOf(copy));
}

/** A string, a buffer, or a blob that is in memory */
export function payloadFrom(name: string, v: JS, accepts: Accepts): JS {
  if (v == null && accepts === Accepts.Control) return "";
  if (v == null && accepts === Accepts.Anything) throw newError(name + " requires a non-empty message");
  if (accepts !== Accepts.Text && isBinary(v)) return v;
  if (accepts !== Accepts.Text && v instanceof BlobObject) {
    if (!v.isInMemory) throw newError(name + " cannot send a file- or S3-backed Blob synchronously; await blob.bytes() first");
    return v;
  }
  const isText = typeof v === "string" || v instanceof E.StringObject;
  if (accepts <= Accepts.EvenNothing || (isText && accepts !== Accepts.Binary)) return E.toStr(v);
  throw newError(name + " expects " + (accepts === Accepts.Text ? "a string" : accepts === Accepts.Binary ? "a Blob or BufferSource" : "a string, Blob, or BufferSource"));
}

export function withPayload<T>(payload: JS, use: (bytes: Uint8Array) => T): T {
  return payload instanceof BlobObject ? use(payload.view()) : withBytes(payload, use);
}

export function opcodeOf(payload: JS): Opcode {
  return typeof payload === "string" ? Opcode.Text : Opcode.Binary;
}

export function outcome(sent: Sent, length: int): int {
  return sent === Sent.Yes ? length : sent === Sent.Later ? -1 : 0;
}

export function expectControlSize(length: int): void {
  if (length > MOST_CONTROL_BYTES) E.throwRange("The data size must not be greater than " + MOST_CONTROL_BYTES + " bytes. Received " + length + " bytes.");
}

/** As much as fits in a frame */
export function shortened(reason: string): string {
  const bytes = new TextEncoder().encode(reason.slice(0, MOST_REASON_BYTES + 1));
  let end = Math.min(bytes.length, MOST_REASON_BYTES);
  while (end > 0 && end < bytes.length && (bytes[end] & 192) === 128) end--;
  return validUtf8(bytes.subarray(0, end)) ?? "";
}

function topicFrom(name: string, v: JS, mayBeEmpty: boolean): string {
  if (typeof v !== "string" && !(v instanceof E.StringObject)) invalidArgument("topic", "of type string", v);
  const topic = E.toStr(v);
  if (topic === "" && !mayBeEmpty) throw newError(name + " requires a non-empty topic name");
  return topic;
}

function compressFrom(name: string, v: JS): boolean {
  if (v !== undefined && typeof v !== "boolean") throw newError(name + " expects compress to be a boolean");
  return v === true;
}

class Link extends Accepted {
  constructor(
    socket: Socket,
    agreement: Agreement | null,
    private readonly owner: ServerWebSocket,
  ) {
    super(socket, agreement, owner.server.topics);
  }

  protected behavior(): Behavior {
    return this.owner.events.behavior;
  }

  protected gotText(text: string): void {
    this.owner.gotMessage(text);
  }

  protected gotBytes(bytes: Uint8Array, opcode: Opcode): void {
    this.owner.gotBytes(bytes, opcode);
  }

  protected gotRoom(): void {
    this.owner.drained();
  }

  protected concluded(code: int, reason: string): void {
    this.owner.closed(code, reason);
  }
}

export class ServerWebSocket extends Loose {
  binaryType = "nodebuffer";
  address: JS = null;
  /** Null once it is closed */
  link: Link | null = null;
  constructor(
    readonly server: ServerObject,
    private readonly usual: Events,
    public data: JS,
    private readonly request: Fate,
  ) {
    super(socketShape);
  }

  /** They change with those of the server. */
  get events(): Events {
    return this.server.config.websocket ?? this.usual;
  }

  private report(thrown: JS): undefined {
    const handler = this.events.error;
    if (handler === null) reportValue(thrown);
    else handler.call(undefined, thrown, this, undefined, 2, again => E.host.report(again));
  }

  private tell(handler: Handler | null, link: Link, a: JS, count: u8): JS {
    if (handler === null) return undefined;
    using cork = link.socket.cork();
    return handler.call(undefined, this, a, undefined, count, thrown => this.report(thrown));
  }

  open(socket: Socket, agreement: Agreement | null): void {
    const link = new Link(socket, agreement, this);
    this.link = link;
    socket.peer = link;
    socket.allowsHalfOpen = true;
    socket.resume();
    link.restartTimeout();
    this.server.socketOpened(this);
    using cork = socket.cork();
    this.events.open?.call(undefined, this, undefined, undefined, 1, thrown => {
      this.terminate();
      return this.report(thrown);
    });
  }

  gotMessage(message: JS): void {
    const link = this.link;
    if (link === null) return;
    const result = this.tell(this.events.message, link, message, 2);
    if (result instanceof JSPromise && result.state === E.State.Rejected) result.handled = true;
    checkpoint();
  }

  gotBytes(bytes: Uint8Array, opcode: Opcode): void {
    const handler = opcode === Opcode.Binary ? this.events.message : opcode === Opcode.Ping ? this.events.ping : this.events.pong;
    if (handler === null) return;
    const value = E.attempt<JS>(() => binaryValue(bytes, this.binaryType), thrown => this.report(thrown));
    if (value === undefined) return this.link?.failForLackOfMemory();
    if (opcode === Opcode.Binary) return this.gotMessage(value);
    handler.call(undefined, this, value, undefined, 2, thrown => this.report(thrown));
    checkpoint();
  }

  drained(): void {
    const link = this.link;
    if (link !== null) this.tell(this.events.drain, link, undefined, 1);
  }

  closed(code: int, reason: string): void {
    const wasOpen = this.link !== null;
    this.link = null;
    this.request.abort();
    this.events.close?.call(undefined, this, code, reason, 3, thrown => this.report(thrown));
    if (wasOpen) this.server.socketClosed(this);
  }

  send(name: string, args: Args, accepts: Accepts): JS {
    if (this.link === null) return 0;
    const compresses = compressFrom(name, args.at(1));
    const payload = payloadFrom(name, args.at(0), accepts);
    return withPayload(payload, bytes => outcome(this.link?.send(bytes, opcodeOf(payload), compresses) ?? Sent.No, bytes.length));
  }

  sendControl(name: string, data: JS, opcode: Opcode): JS {
    if (this.link === null) return 0;
    return withPayload(payloadFrom(name, data, Accepts.Control), bytes => {
      expectControlSize(bytes.length);
      return outcome(this.link?.send(bytes, opcode, false) ?? Sent.No, bytes.length);
    });
  }

  publish(name: string, args: Args, accepts: Accepts): JS {
    const topic = topicFrom(name, args.at(0), accepts === Accepts.Text);
    const compresses = compressFrom(name, args.at(2));
    const payload = payloadFrom(name, args.at(1), accepts);
    const sender = this.events.publishesToSelf ? null : this.link;
    return withPayload(payload, bytes => outcome(this.server.topics.publish(topic, sender, bytes, opcodeOf(payload), compresses), bytes.length));
  }

  onTopic(name: string, topic: JS, act: (link: Link, topic: string) => boolean): JS {
    if (this.link === null) return false;
    const text = topicFrom(name, topic, false);
    const link = this.link;
    return link !== null && act(link, text);
  }

  private end(how: (link: Link) => void): void {
    const link = this.link;
    if (link === null) return;
    this.link = null;
    how(link);
    this.server.socketClosed(this);
  }

  close(code: JS, reason: JS): void {
    if (this.link === null) return;
    if (code !== undefined && typeof code !== "number") refuse("close requires a numeric code or undefined");
    const text = reason === undefined ? "" : shortened(E.toStr(reason));
    this.end(link => link.end(E.toInt32(code ?? 1000), text));
  }

  terminate(): void {
    this.end(link => link.terminate());
  }

  cork(f: JS): JS {
    if (!E.isCallable(f)) invalidArgument("callback", "of type function", f);
    using cork = this.link?.socket.cork() ?? null;
    return E.call1(f, this, this);
  }

  setBinaryType(v: JS): void {
    const name = typeof v === "string" || v instanceof E.StringObject ? E.toStr(v) : refuse("ServerWebSocket.binaryType must be a string");
    const known = Math.max(BINARY_TYPES.indexOf(name), OTHER_NAMES.indexOf(name) % 3);
    if (known < 0) refuse('ServerWebSocket.binaryType must be "nodebuffer", "arraybuffer", "uint8array", or "blob"');
    this.binaryType = BINARY_TYPES[known];
  }
}

export function defineServerWebSocket(): void {
  const c = new Native<ServerWebSocket>("ServerWebSocket", v => (v instanceof ServerWebSocket ? v : null));
  c.field("binaryType", w => w.binaryType, (w, v) => w.setBinaryType(v));
  c.method("close", 3, (w, args) => void w.close(args.at(0), args.at(1)));
  c.method("cork", 1, (w, args) => w.cork(args.at(0)));
  c.field("data", w => w.data, (w, v) => void (w.data = v));
  c.method("getBufferedAmount", 0, w => (w.link?.socket.blocked === true ? w.link!.socket.buffered : 0));
  c.getter("isPaused", w => w.link?.socket.paused === true);
  c.method("isSubscribed", 1, (w, args) => w.onTopic("isSubscribed", args.at(0), (link, topic) => link.subscriptions.has(topic)));
  c.method("pause", 0, w => void w.link?.pause());
  c.method("ping", 1, (w, args) => w.sendControl("ping", args.at(0), Opcode.Ping));
  c.method("pong", 1, (w, args) => w.sendControl("pong", args.at(0), Opcode.Pong));
  c.method("publish", 3, (w, args) => w.publish("publish", args, Accepts.Anything));
  c.method("publishBinary", 2, (w, args) => w.publish("publishBinary", args, Accepts.Binary));
  c.method("publishText", 2, (w, args) => w.publish("publishText", args, Accepts.Text));
  c.getter("readyState", w => (w.link === null ? 3 : 1));
  c.getter("remoteAddress", w => (w.address ??= w.link?.socket.remoteAddress()?.ip || undefined));
  c.method("resume", 0, w => void w.link?.resume());
  c.method("send", 2, (w, args) => w.send("send", args, Accepts.Anything));
  c.method("sendBinary", 2, (w, args) => w.send("sendBinary", args, Accepts.Binary));
  c.method("sendText", 2, (w, args) => w.send("sendText", args, Accepts.Text));
  c.method("subscribe", 1, (w, args) => w.onTopic("subscribe", args.at(0), (link, topic) => link.subscribe(topic)));
  c.getter("subscriptions", w => strings([...(w.link?.subscriptions ?? new Set<string>())]));
  c.method("terminate", 0, w => void w.terminate());
  c.method("unsubscribe", 1, (w, args) => w.onTopic("unsubscribe", args.at(0), (link, topic) => link.unsubscribe(topic)));
  c.finish(0, () => {
    throw newError("Cannot construct ServerWebSocket");
  });
  socketShape = E.rootShape(c.proto);
}
