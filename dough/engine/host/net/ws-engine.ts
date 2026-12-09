"use dough";
import { hasRoomFor, load32 } from "dough";
import { Queue } from "../../../bun/net/queue.ts";
import { isUtf8 } from "../../../bun/simd/utf8.ts";
import { CODES } from "../../../bun/websocket/client.ts";
import { Endpoint } from "../../../bun/websocket/endpoint.ts";
import { applyMask, Failure, FINAL, Opcode, writeFrameHead } from "../../../bun/websocket/frames.ts";
import { Agreement, randomBytes } from "../../../bun/websocket/handshake.ts";
import { closeCodeOf } from "../../../bun/websocket/server.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { privateName } from "../diagnostics.ts";
import { errorWithCode, expose } from "../system.ts";
import { expectControlSize, payloadFrom, Accepts, withPayload } from "./server-websocket.ts";
import { newNodeBuffer, option, refuse, withBytes } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

const NOTHING = new Uint8Array(0);
let engineShape: E.Shape | null = null;
eachGlobal<E.Shape | null>(it => former(engineShape, (engineShape = it)), () => null);

/** An end of a WebSocket that is handed what comes in, and hands over what goes out */
class Codec extends Endpoint {
  readonly out = new Queue();

  constructor(
    private readonly engine: Engine,
    isServer: boolean,
    agreement: Agreement | null,
    most: u32,
    checksText: boolean,
  ) {
    super(isServer, agreement);
    this.answersPings = false;
    this.frames.isEager = true;
    this.checksText = checksText;
    if (most > 0) this.mostBytes = most;
  }

  protected frame(first: u8, payload: Uint8Array): void {
    writeFrameHead(this.out, first, payload.length, !this.isServer);
    if (this.isServer) return this.out.add(payload);
    const key = randomBytes(4);
    const mask = load32(key, 0);
    this.out.add(key);
    applyMask(payload, this.out.room(payload.length), mask);
    this.out.wrote(payload.length);
  }

  protected backlog(): int {
    return 0;
  }

  send(payload: Uint8Array, opcode: Opcode, isFinal: boolean, compresses: boolean): void {
    "use no js";
    if (!this.hasSentClose) this.write(payload, opcode, compresses && isFinal, isFinal ? FINAL : 0);
  }

  close(code: int, reason: Uint8Array): void {
    "use no js";
    this.sendClose(code, reason);
  }

  feed(bytes: Uint8Array): void {
    if (this.isReading) this.received(bytes);
  }

  closed(error: int): void {
    this.hasSentClose = true;
    this.stopReading();
  }

  protected deliver(payload: Uint8Array, opcode: u8): void {
    if (opcode === Opcode.Text && this.checksText && !isUtf8(payload)) return this.failed(Failure.Text);
    if (!hasRoomFor(payload.length)) return this.failed(Failure.OutOfMemory);
    this.engine.tell("message", newNodeBuffer(payload.slice()), opcode === Opcode.Binary);
  }

  protected gotText(text: string): void {}

  protected gotBytes(bytes: Uint8Array, opcode: Opcode): void {
    this.engine.tell(opcode === Opcode.Ping ? "ping" : "pong", newNodeBuffer(bytes.slice()));
  }

  protected gotClose(code: u16, reason: string, payload: Uint8Array): void {
    this.stopReading();
    this.sendClose(code, payload.subarray(2));
    this.engine.flush();
    this.engine.tell("conclude", code, reason);
    this.engine.tell("end");
  }

  protected failed(failure: Failure): void {
    const code = failure === Failure.Masking && this.isServer ? "WS_ERR_EXPECTED_MASK" : CODES[failure] || "ERR_MEMORY_ALLOCATION_FAILED";
    const error = errorWithCode(realm.errorProto, code, code);
    error.append(privateName("detail"), "" + this.detailOf(failure), P.All);
    this.stopReading();
    this.sendClose(closeCodeOf(failure), NOTHING);
    this.engine.flush();
    this.engine.tell("error", error);
    this.engine.tell("end");
  }
}

export function agreementFrom(deflate: JS): Agreement | null {
  if (!(deflate instanceof JSObject)) return null;
  const server = E.toInt32(option(deflate, "serverMaxWindowBits")) & 15;
  const client = E.toInt32(option(deflate, "clientMaxWindowBits")) & 15;
  return new Agreement(option(deflate, "serverNoContextTakeover") === true ? 0 : server, option(deflate, "clientNoContextTakeover") === true ? 0 : client, server, client, "");
}

class Engine extends Loose {
  readonly codec: Codec;
  private readonly waiting = new Queue();
  private isFeeding = false;

  constructor(
    options: JSObject,
    private readonly owner: JS,
    private readonly handlers: JSObject,
  ) {
    super((engineShape ??= makeShape()));
    const most = E.toInt32(option(options, "maxPayload")) >>> 0;
    this.codec = new Codec(this, option(options, "isServer") === true, agreementFrom(option(options, "deflate")), most, option(options, "skipUTF8Validation") !== true);
  }

  tell(what: Atom, a: JS = undefined, b: JS = undefined): void {
    E.attempt(
      () => void E.call2(this.handlers.getProp(what), this.owner, a, b),
      thrown => E.host.report(thrown),
    );
  }

  flush(): void {
    if (this.codec.out.hasGap) return this.tell("destroy");
    if (this.codec.out.length > 0) this.tell("write", newNodeBuffer(this.codec.out.take()));
  }

  send(data: JS, opcode: Opcode, isFinal: boolean, compresses: boolean): void {
    withPayload(payloadFrom("send", data, opcode >= Opcode.Close ? Accepts.Control : Accepts.EvenNothing), bytes => {
      if (opcode >= Opcode.Close) expectControlSize(bytes.length);
      this.codec.send(bytes, opcode, isFinal, compresses);
    });
    this.flush();
  }

  close(code: JS, reason: JS): void {
    const number = code === undefined ? 0 : E.toInt32(code) & 65535;
    withBytes(reason ?? "", bytes => this.codec.close(number, bytes));
    this.flush();
  }

  /** The other end can be in the same process, and answer before this has returned. */
  feed(chunk: JS): void {
    withBytes(chunk, bytes => this.waiting.add(bytes));
    if (this.waiting.hasGap) return this.codec.failForLackOfMemory();
    if (this.isFeeding) return;
    this.isFeeding = true;
    while (this.waiting.length > 0) this.codec.feed(this.waiting.take());
    this.isFeeding = false;
  }
}

function makeShape(): E.Shape {
  const proto = E.newProto(realm.objectProto);
  const act = (name: Atom, body: Own<(e: Engine, args: Args) => void>): void =>
    void E.method(proto, name, 0, (self, args) => (self instanceof Engine ? void body(self, args) : refuse("Illegal invocation")));
  act("feed", (e, args) => e.feed(args.at(0)));
  act("sendFrame", (e, args) => e.send(args.at(0), args.at(1) === 0 ? Opcode.Continuation : args.at(1) === 1 ? Opcode.Text : Opcode.Binary, args.at(2) === true, args.at(3) === true));
  act("ping", (e, args) => e.send(args.at(0), Opcode.Ping, true, false));
  act("pong", (e, args) => e.send(args.at(0), Opcode.Pong, true, false));
  act("close", (e, args) => e.close(args.at(0), args.at(1)));
  act("pause", e => {});
  act("resume", e => {});
  act("terminate", e => e.codec.closed(0));
  return E.rootShape(proto);
}

export function defineWsEngine(into: JSObject): void {
  expose(into, "newWsEngine", 3, (self, args) => new Engine(E.toObject(args.at(0)), args.at(1), E.toObject(args.at(2))));
}
