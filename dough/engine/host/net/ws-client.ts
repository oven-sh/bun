"use dough";
import { errorOf, hasRoomFor, latin1 } from "dough";
import { Tls, TlsState } from "../../../bun/crypto/tls.ts";
import { Chunks } from "../../../bun/http/chunks.ts";
import { isOfLookUp } from "../../../bun/dns/at-once.ts";
import { scanFields } from "../../../bun/http/fields.ts";
import { ResponseHead } from "../../../bun/http/response-head.ts";
import { Family } from "../../../bun/net/address.ts";
import { before, lowered, withoutBlanks } from "../../../bun/net/ascii.ts";
import { claim, KeepAlive, post, soon } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import { Queue } from "../../../bun/net/queue.ts";
import { Peer, Socket } from "../../../bun/net/socket.ts";
import { isUtf8 } from "../../../bun/simd/utf8.ts";
import { Caller, CODES, Dial } from "../../../bun/websocket/client.ts";
import { Plugged } from "../../../bun/websocket/endpoint.ts";
import { Failure, FINAL, Opcode } from "../../../bun/websocket/frames.ts";
import { Agreement } from "../../../bun/websocket/handshake.ts";
import { closeCodeOf } from "../../../bun/websocket/server.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { privateName } from "../diagnostics.ts";
import { withoutGraphs } from "../graphs.ts";
import { checkpoint } from "../loop.ts";
import { eachGlobal, former } from "../renewal.ts";
import { expose, newError, strings } from "../system.ts";
import { Route } from "./fetch-options.ts";
import { Accepts, expectControlSize, payloadFrom, withPayload } from "./server-websocket.ts";
import { Handler, newNodeBuffer, option, refuse, withBytes } from "./shared.ts";
import { Trouble, WRONG_NAME } from "./tls-trouble.ts";
import { handshakeTimeout, Later, Way } from "./websocket.ts";
import { agreementFrom } from "./ws-engine.ts";

const NOTHING = new Uint8Array(0);
let clientShape: E.Shape | null = null;
eachGlobal<E.Shape | null>(it => former(clientShape, (clientShape = it)), () => null);

const enum State {
  Connecting,
  Open,
  Closing,
  Closed,
}

class Manners implements Value {
  readonly mostBytes: u32;
  readonly answersPings: boolean;
  readonly checksText: boolean;

  constructor(options: JSObject) {
    this.mostBytes = E.toInt32(option(options, "maxPayload")) >>> 0;
    this.answersPings = option(options, "autoPong") !== false;
    this.checksText = option(options, "skipUTF8Validation") !== true;
  }
}

class Connected extends Plugged {
  /** What came with the answer. It is read even if the connection is dropped on being opened. */
  readonly early = new Queue();

  constructor(
    private readonly client: Client,
    socket: Socket,
    agreement: Agreement | null,
    manners: Manners,
  ) {
    super(socket, false, agreement);
    if (manners.mostBytes > 0) this.mostBytes = manners.mostBytes;
    this.answersPings = manners.answersPings;
    this.checksText = manners.checksText;
  }

  received(bytes: Uint8Array): void {
    this.readEarly();
    if (this.isReading) super.received(bytes);
  }

  readEarly(): void {
    if (this.early.length > 0) super.received(this.early.take());
  }

  send(payload: Uint8Array, opcode: Opcode, isFinal: boolean, compresses: boolean): void {
    "use no js";
    if (!this.hasSentClose) this.write(payload, opcode, compresses && isFinal, isFinal ? FINAL : 0);
  }

  close(code: int, reason: Uint8Array): void {
    "use no js";
    this.sendClose(code, reason);
  }

  protected deliver(payload: Uint8Array, opcode: u8): void {
    if (opcode === Opcode.Text && this.checksText && !isUtf8(payload)) return this.failed(Failure.Text);
    if (!hasRoomFor(payload.length)) return this.failed(Failure.OutOfMemory);
    this.client.gotMessage(newNodeBuffer(payload.slice()), opcode === Opcode.Binary);
  }

  protected gotText(text: string): void {}

  protected gotBytes(bytes: Uint8Array, opcode: Opcode): void {
    this.client.tell(opcode === Opcode.Ping ? "ping" : "pong", newNodeBuffer(bytes.slice()));
  }

  protected gotClose(code: u16, reason: string, payload: Uint8Array): void {
    this.stopReading();
    this.sendClose(code, payload.subarray(2));
    this.client.state = State.Closing;
    this.client.tell("conclude", code, reason);
    this.socket.shutDown();
  }

  protected failed(failure: Failure): void {
    this.stopReading();
    if (failure === Failure.OutOfMemory) return this.socket.close();
    this.sendClose(closeCodeOf(failure), NOTHING);
    this.client.state = State.Closing;
    this.client.complain("Protocol error", CODES[failure], "" + this.detailOf(failure));
    this.socket.shutDown();
  }

  drained(): void {
    if (this.client.state !== State.Closed) this.client.tell("drain");
  }

  closed(error: int): void {
    this.readEarly();
    this.stopReading();
    this.client.finish();
  }
}

/** The body of an answer that is no upgrade */
class Refusal extends Peer {
  private readonly chunks = new Chunks(false);
  private readonly isChunked: boolean;
  /** Negative if it ends with the connection */
  private remaining: int;

  constructor(
    private client: Client | null,
    private readonly socket: Socket,
    head: ResponseHead,
  ) {
    super();
    const isEmpty = head.status === 101 || head.status === 204 || head.status === 304;
    this.isChunked = !isEmpty && head.isChunked;
    this.remaining = isEmpty ? 0 : this.isChunked ? 1 : head.hasTransferEncoding ? -1 : head.contentLength;
  }

  private end(isAborted: boolean, isReset: boolean): void {
    const client = this.client;
    this.client = null;
    this.socket.close();
    client?.bodyEnded(isAborted, isReset);
  }

  private give(bytes: Uint8Array): void {
    if (bytes.length > 0) this.client?.tell("body", newNodeBuffer(bytes.slice()));
  }

  received(bytes: Uint8Array): void {
    if (!this.socket.paused) this.socket.setTimeout(handshakeTimeout());
    if (!this.isChunked) {
      const part = this.remaining < 0 ? bytes : bytes.subarray(0, this.remaining);
      if (this.remaining > 0) this.remaining -= part.length;
      this.give(part);
      return this.remaining === 0 ? this.end(false, false) : undefined;
    }
    for (let at = 0; at < bytes.length && this.client !== null; ) {
      at = this.chunks.next(bytes, at);
      if (this.chunks.hasFailed) return this.end(true, false);
      this.give(bytes.subarray(this.chunks.dataStart, this.chunks.dataEnd));
      if (this.chunks.isDone) return this.end(false, false);
    }
  }

  timedOut(): void {
    this.end(true, false);
  }

  closed(error: int): void {
    this.end(this.remaining > 0, error < 0);
  }
}

class Unheard extends Peer {
  constructor(private readonly client: Client) {
    super();
  }

  received(bytes: Uint8Array): void {}

  closed(error: int): void {
    this.client.bodyEnded(false, error < 0);
  }
}

class Dialer extends Caller {
  constructor(
    private readonly client: Client,
    private readonly route: Route,
    private readonly manners: Manners,
  ) {
    super();
  }

  trusts(tls: Tls, isProxy: boolean): boolean {
    const trouble = tls.state === TlsState.Failed ? Trouble.of(tls) : null;
    const verdict = trouble === null ? this.route.verdictOn(tls, isProxy, thrown => E.host.report(thrown) ?? "ERR_TLS_HANDSHAKE") : undefined;
    if (trouble !== null) this.client.fail("TLS handshake failed", trouble.code, trouble.code === WRONG_NAME ? before(trouble.message, ":") : trouble.message);
    else if (verdict !== undefined) this.client.fail("TLS handshake failed", WRONG_NAME, "Hostname/IP does not match certificate's altnames");
    return trouble === null && verdict === undefined;
  }

  failed(complaint: string, code: string, error: int): void {
    const name = isOfLookUp(error) ? "ENOTFOUND" : error < 0 ? errorOf(error, "connect", "").code : code;
    this.client.fail(complaint, name, code === "ECONNRESET" && error < 0 ? "read " + name : "");
  }

  answeredOn(socket: Socket, head: ResponseHead, bytes: Uint8Array, rest: Uint8Array): void {
    const raw: string[] = [];
    scanFields(bytes, head.fieldsStart, (name, colon, start, end) => raw.push(latin1(bytes.subarray(name, colon)), latin1(bytes.subarray(start, end))) < 0);
    const values = (name: string): string[] => raw.filter((_, i) => (i & 1) === 1 && lowered(raw[i - 1]) === name);
    const isWanted = values("connection").some(all => all.split(",").some(it => lowered(withoutBlanks(it)) === "upgrade"));
    const isUpgrade = head.status === 101 && isWanted && values("upgrade").some(it => it !== "");
    const client = this.client, body = isUpgrade ? null : new Refusal(client, socket, head);
    client.take(socket);
    socket.peer = body ?? new Unheard(client);
    const verdict = client.ask([head.status, latin1(bytes.subarray(head.textStart, head.textEnd)), strings(raw), isUpgrade]);
    if (body !== null) client.withoutJobs(() => body.received(rest));
    else if (verdict instanceof JSObject && !socket.isClosed) {
      const agreement = E.attempt<Agreement | null>(() => agreementFrom(option(verdict, "deflate")), () => null);
      client.open(new Connected(client, socket, agreement, this.manners), rest);
    }
    checkpoint();
  }
}

/** What `ws` has in place of a request and a socket */
export class Client extends Loose {
  state = State.Connecting;
  dial: Dial | null = null;
  socket: Socket | null = null;
  private line: Connected | null = null;
  private holdsJobs = false;
  private readonly context = withoutGraphs(E.asyncContext.current);
  private readonly onMessage: Handler;
  private readonly keep = new KeepAlive();
  private readonly claim: Possession | null;

  constructor(
    readonly url: string,
    private readonly hasProxy: boolean,
    private owner: JS,
    private handlers: JSObject | null,
  ) {
    super((clientShape ??= makeShape()));
    this.onMessage = Handler.within(this.context, handlers?.getProp("message"));
    this.keep.set(true);
    this.claim = claim(() => void (this.state = State.Closed));
  }

  private run(what: Atom, args: JS[]): JS {
    const handlers = this.handlers;
    if (handlers === null) return undefined;
    const handler = E.attempt<JS>(() => option(handlers, what), () => undefined);
    return Handler.within(this.context, handler).callWith(this.owner, args, thrown => E.host.report(thrown));
  }

  tell(what: Atom, a: JS = undefined, b: JS = undefined, c: JS = undefined): void {
    this.run(what, [a, b, c]);
    if (!this.holdsJobs) checkpoint();
  }

  gotMessage(data: JS, isBinary: boolean): void {
    if (this.handlers === null) return;
    this.onMessage.call(this.owner, data, isBinary, undefined, 2, thrown => E.host.report(thrown));
    checkpoint();
  }

  ask(answer: JS[]): JS {
    return this.run("handshake", answer);
  }

  withoutJobs(run: () => void): void {
    this.holdsJobs = true;
    run();
    this.holdsJobs = false;
  }

  take(socket: Socket): void {
    this.dial = null;
    this.socket = socket;
  }

  open(line: Connected, rest: Uint8Array): void {
    line.early.add(rest);
    line.socket.peer = this.line = line;
    this.state = State.Open;
    this.tell("open");
    if (!line.socket.paused) line.readEarly();
  }

  private letGo(): void {
    this.keep.set(false);
    this.claim?.delist();
  }

  bodyEnded(isAborted: boolean, isReset: boolean): void {
    this.letGo();
    if (this.state === State.Closed) return;
    this.state = State.Closed;
    this.tell("body", null, isAborted, isReset);
  }

  private errorOf(text: string, code: string, detail: string): JSObject {
    const error = newError(`WebSocket connection to '${this.url}' failed: ${text}${detail === "" ? "" : ": " + detail}`);
    if (code !== "") error.append("code", code, P.All);
    if (detail !== "") error.append(privateName("detail"), detail, P.Writable | P.Configurable);
    return error;
  }

  complain(text: string, code: string, detail: string): void {
    this.tell("error", this.errorOf(text, code, detail), this.hasProxy);
  }

  /** Scripts are never told while they are in the middle of closing it. */
  finish(error: JS = undefined): void {
    if (this.state === State.Closed) return;
    this.state = State.Closing;
    post(
      new Later(() => {
        this.letGo();
        if (this.state === State.Closed) return;
        this.state = State.Closed;
        if (error !== undefined) this.tell("error", error, this.hasProxy);
        this.tell("close");
      }),
    );
  }

  fail(text: string, code: string, detail: string): void {
    this.dial?.cancel();
    this.dial = null;
    this.finish(this.errorOf(text, code, detail));
  }

  send(data: JS, opcode: Opcode, isFinal: boolean, compresses: boolean): JS {
    return withPayload<JS>(payloadFrom("send", data, opcode >= Opcode.Close ? Accepts.Control : Accepts.EvenNothing), bytes => {
      if (opcode >= Opcode.Close) expectControlSize(bytes.length);
      if (this.state !== State.Open) return false;
      this.line?.send(bytes, opcode, isFinal, compresses);
      return undefined;
    });
  }

  close(code: JS, reason: JS): void {
    if (this.state !== State.Open) return this.state === State.Connecting ? this.terminate() : undefined;
    const number = code === undefined ? 0 : E.toInt32(code) & 65535;
    this.state = State.Closing;
    withBytes(reason ?? "", bytes => this.line?.close(number, bytes));
  }

  terminate(): void {
    if (this.line === null) this.fail("WebSocket is closed before the connection is established", "", "");
    this.socket?.flush();
    this.socket?.close();
  }

  pause(yes: boolean): void {
    const socket = this.socket;
    if (socket === null || socket.isClosed) return;
    if (this.line === null) {
      socket.setTimeout(yes ? 0 : handshakeTimeout());
      this.keep.set(!yes);
    }
    if (yes) return socket.pause();
    socket.resume();
    const line = this.line;
    if (line !== null && line.early.length > 0) soon(new Later(() => void (socket.paused || line.readEarly())));
  }

  reference(yes: boolean): void {
    this.keep.set(yes && (this.dial !== null || this.socket?.isClosed === false));
  }

  detach(): void {
    this.handlers = null;
    this.owner = undefined;
  }

  get buffered(): int {
    return this.line?.socket.unsent() ?? 0;
  }

  remoteAddress(): JS {
    const address = this.socket?.remoteAddress();
    if (address?.family !== Family.V4 && address?.family !== Family.V6) return undefined;
    const out = E.newObject();
    out.append("address", address.ip, P.All);
    out.append("family", address.family === Family.V4 ? "IPv4" : "IPv6", P.All);
    out.append("port", address.port, P.All);
    return out;
  }
}

function makeShape(): E.Shape {
  const proto = E.newProto(realm.objectProto);
  const own = (self: JS): Client => (self instanceof Client ? self : refuse("Illegal invocation"));
  const act = (name: Atom, body: Own<(c: Client, args: Args) => JS>): void => void E.method(proto, name, 0, (self, args) => body(own(self), args));
  act("sendFrame", (c, args) => c.send(args.at(0), args.at(1) === 0 ? Opcode.Continuation : args.at(1) === 1 ? Opcode.Text : Opcode.Binary, args.at(2) === true, args.at(3) === true));
  act("ping", (c, args) => void c.send(args.at(0), Opcode.Ping, true, false));
  act("pong", (c, args) => void c.send(args.at(0), Opcode.Pong, true, false));
  act("close", (c, args) => void c.close(args.at(0), args.at(1)));
  act("pause", c => void c.pause(true));
  act("resume", c => void c.pause(false));
  act("terminate", c => void c.terminate());
  act("reference", (c, args) => void c.reference(args.at(0) === true));
  act("detach", c => void c.detach());
  act("remoteAddress", c => c.remoteAddress());
  E.accessor(proto, "url", c => own(c).url, null);
  E.accessor(proto, "readyState", c => own(c).state, null);
  E.accessor(proto, "bufferedAmount", c => own(c).buffered, null);
  return E.rootShape(proto);
}

export function defineWsClient(into: JSObject): void {
  expose(into, "dialForWs", 4, (self, args) => {
    const how = E.toObject(args.at(0)), options = E.toObject(args.at(1)), way = new Way(how);
    const offer = option(options, "extensions");
    const client = new Client(E.toStr(how.getProp("href")), way.place.tunnel !== null, args.at(2), E.toObject(args.at(3)));
    const dial = way.dial(new Dialer(client, way.route, new Manners(options)), way.fields, offer === undefined ? "" : E.toStr(offer));
    dial.timeout = 0;
    client.dial = dial;
    dial.start();
    return client;
  });
}
