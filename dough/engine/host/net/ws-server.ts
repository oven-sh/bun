"use dough";
import { hasRoomFor } from "dough";
import { ascii } from "../../../bun/http/bytes.ts";
import { soon, Task } from "../../../bun/net/poller.ts";
import { Socket } from "../../../bun/net/socket.ts";
import { isUtf8 } from "../../../bun/simd/utf8.ts";
import { Plugged } from "../../../bun/websocket/endpoint.ts";
import { Failure, FINAL, Opcode } from "../../../bun/websocket/frames.ts";
import { Agreement } from "../../../bun/websocket/handshake.ts";
import { closeCodeOf } from "../../../bun/websocket/server.ts";
import * as E from "../../index.ts";
import { JSObject, Loose } from "../../index.ts";
import type { JS } from "../../index.ts";
import { checkpoint } from "../loop.ts";
import { expose } from "../system.ts";
import { report } from "./node-response.ts";
import { NodeSite, siteOf } from "./node-socket.ts";
import { ServerObject } from "./serve.ts";
import { Accepts, expectControlSize, payloadFrom, shortened, withPayload } from "./server-websocket.ts";
import { Handler, Native, newNodeBuffer, option, refuse, utf8, withBytes } from "./shared.ts";
import { SocketObject } from "./sockets.ts";
import { agreementFrom } from "./ws-engine.ts";
import { eachGlobal, former } from "../renewal.ts";

const NOTHING = new Uint8Array(0);
/** By `Failure`, the index in `serverFailures` of the package */
const KINDS = [0, 1, 2, 3, 4, 4, 4, 5, 6, 6, 7, 8, 11, 9, 10, 12];
let adoptedShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(adoptedShape, (adoptedShape = it)), () => E.NO_SHAPE);

class Handlers {
  readonly message: Handler;
  readonly ping: Handler;
  readonly pong: Handler;
  readonly drain: Handler;
  readonly close: Handler;

  constructor(from: JSObject) {
    const context = E.asyncContext.current;
    E.asyncContext.current = undefined;
    this.message = new Handler(option(from, "message"));
    this.ping = new Handler(option(from, "ping"));
    this.pong = new Handler(option(from, "pong"));
    this.drain = new Handler(option(from, "drain"));
    this.close = new Handler(option(from, "close"));
    E.asyncContext.current = context;
  }
}

/** A connection of node:http that the package `ws` has made a WebSocket of */
class Line extends Plugged {
  private owesDrain = false;
  private sawFin = false;

  constructor(
    socket: Socket,
    agreement: Agreement | null,
    most: u32,
    flags: int,
    private readonly owner: Adopted,
    private readonly below: SocketObject,
  ) {
    super(socket, true, agreement);
    if (most > 0) this.mostBytes = most;
    this.answersPings = (flags & 1) !== 0;
    this.checksText = (flags & 2) === 0;
  }

  received(bytes: Uint8Array): void {
    if (this.isReading) super.received(bytes);
  }

  send(payload: Uint8Array, opcode: Opcode, isFinal: boolean, compresses: boolean): int {
    "use no js";
    if (this.socket.blocked) this.socket.flushAnyway();
    this.write(payload, opcode, compresses && isFinal, isFinal ? FINAL : 0);
    this.owesDrain ||= this.socket.blocked;
    return this.socket.blocked ? -1 : payload.length;
  }

  close(code: int, reason: Uint8Array): void {
    this.sendClose(code, reason);
    this.socket.flush();
  }

  pause(): void {
    if (this.isReading) this.socket.pause();
  }

  terminate(): void {
    if (!this.isReading) return;
    this.socket.flush();
    this.socket.close();
  }

  private conclude(code: int, reason: Uint8Array, told: int, detail: Uint8Array): void {
    if (!this.isReading) return;
    this.stopReading();
    this.sendClose(code, reason);
    this.socket.shutDown();
    this.socket.resume();
    this.owner.concluded(told, detail);
  }

  private tell(handler: Handler, bytes: Uint8Array, isBinary: boolean): void {
    if (!hasRoomFor(bytes.length)) return this.failed(Failure.OutOfMemory);
    handler.call(this.owner.websocket, newNodeBuffer(bytes.slice()), isBinary, undefined, 2, report);
    checkpoint();
  }

  protected deliver(payload: Uint8Array, opcode: u8): void {
    if (opcode === Opcode.Text && this.checksText && !isUtf8(payload)) return this.failed(Failure.Text);
    this.tell(this.owner.handlers.message, payload, opcode === Opcode.Binary);
  }

  protected gotText(text: string): void {}

  protected gotBytes(bytes: Uint8Array, opcode: Opcode): void {
    this.tell(opcode === Opcode.Ping ? this.owner.handlers.ping : this.owner.handlers.pong, bytes, false);
  }

  protected gotClose(code: u16, reason: string, payload: Uint8Array): void {
    this.conclude(code, payload.subarray(2), code, payload.subarray(2));
  }

  protected failed(failure: Failure): void {
    this.conclude(closeCodeOf(failure), NOTHING, 0 - KINDS[failure], ascii("" + this.detailOf(failure)));
  }

  drained(): void {
    if (this.owesDrain) {
      this.owesDrain = false;
      this.owner.handlers.drain.call(this.owner.websocket, undefined, undefined, undefined, 1, report);
      checkpoint();
    }
    if (this.sawFin) this.ended();
  }

  ended(): void {
    this.sawFin = true;
    if (this.socket.buffered === 0) this.socket.close();
  }

  closed(error: int): void {
    const wasReading = this.isReading;
    this.stopReading();
    this.below.sentEverything = this.socket.lost === 0;
    this.below.forgetConnection();
    if (wasReading) this.owner.concluded(1006, NOTHING);
    soon(new Closed(this.below));
  }
}

class Closed extends Task {
  constructor(private readonly socket: SocketObject) {
    super();
  }

  run(): void {
    this.socket.closedWithServer(0, false);
  }
}

/** The peer had said that it is done before the upgrade. */
class Ended extends Task {
  constructor(private readonly line: Line) {
    super();
  }

  run(): void {
    this.line.ended();
  }
}

class Adopted extends Loose {
  /** Null once it is closed */
  line: Line | null = null;
  private isCounted = true;

  constructor(
    readonly websocket: JS,
    readonly handlers: Handlers,
    private readonly server: ServerObject,
    readonly socket: Socket,
  ) {
    super(adoptedShape);
    server.adopted++;
  }

  concluded(code: int, reason: Uint8Array): void {
    this.line = null;
    this.handlers.close.call(this.websocket, code, newNodeBuffer(reason.slice()), undefined, 2, report);
    checkpoint();
    if (!this.isCounted) return;
    this.isCounted = false;
    this.server.adopted--;
    this.server.checkIfClosed();
  }

  send(data: JS, opcode: Opcode, isFinal: boolean, compresses: boolean): JS {
    return withPayload(payloadFrom("send", data, opcode >= Opcode.Close ? Accepts.Control : Accepts.EvenNothing), bytes => {
      if (opcode >= Opcode.Close) expectControlSize(bytes.length);
      return this.line?.send(bytes, opcode, isFinal, compresses) ?? 0;
    });
  }

  close(code: JS, reason: JS): void {
    const number = E.toInt32(code ?? 1000);
    const text = utf8(reason === undefined ? "" : shortened(E.toStr(reason)));
    this.line?.close(number, text);
  }

  terminate(): void {
    const line = this.line;
    this.line = null;
    line?.terminate();
  }
}

let handlers: Handlers | null = null;
eachGlobal<Handlers | null>(it => former(handlers, (handlers = it)), () => null);

function upgrade(site: NodeSite, below: SocketObject, websocket: JS, from: JS, handshake: string, most: u32, flags: int, deflate: JS): JS {
  const agreement = agreementFrom(deflate);
  const all = (handlers ??= new Handlers(E.toObject(from)));
  const socket = site.server.isTerminated ? null : below.forWebSocket(site.handlers);
  if (socket === null) return undefined;
  const made = new Adopted(websocket, all, site.server, socket);
  const length = withBytes(handshake, bytes => (socket.out.add(bytes), bytes.length));
  const line = new Line(socket, agreement, most, flags, made, below);
  made.line = socket.peer = line;
  if (socket.sawEnd) soon(new Ended(line));
  socket.flush();
  below.becameWebSocket(length);
  return made;
}

export function defineWsServer(into: JSObject): void {
  const c = new Native<Adopted>("ServerWebSocket", v => (v instanceof Adopted ? v : null));
  c.method("close", 2, (a, args) => void a.close(args.at(0), args.at(1)));
  c.method("getBufferedAmount", 0, a => (a.socket.blocked ? a.socket.buffered : 0));
  c.method("pause", 0, a => void a.line?.pause());
  c.method("ping", 1, (a, args) => a.send(args.at(0), Opcode.Ping, true, false));
  c.method("pong", 1, (a, args) => a.send(args.at(0), Opcode.Pong, true, false));
  c.method("resume", 0, a => void a.socket.resume());
  c.method("terminate", 0, a => void a.terminate());
  adoptedShape = c.seal();
  expose(into, "upgradeSocketToWebSocket", 8, (self, args) => {
    const site = siteOf(args.at(0));
    const below = args.at(1);
    const handshake = E.toStr(args.at(4));
    if (!handshake.endsWith("\r\n\r\n")) refuse("handshake must be a complete response head");
    if (!(below instanceof SocketObject)) return undefined;
    return upgrade(site, below, args.at(2), args.at(3), handshake, E.toInt32(args.at(5)) >>> 0, E.toInt32(args.at(6)), args.at(7));
  });
  expose(into, "sendWebSocketFrame", 5, (self, args) => {
    const to = args.at(0);
    const opcode = args.at(2) === 0 ? Opcode.Continuation : args.at(2) === 1 ? Opcode.Text : Opcode.Binary;
    return to instanceof Adopted
      ? to.send(args.at(1), opcode, args.at(3) === true, args.at(4) === true)
      : refuse("Expected a ServerWebSocket");
  });
}
