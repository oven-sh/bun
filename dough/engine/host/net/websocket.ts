"use dough";
"use on demand";
import { errorOf, latin1 } from "dough";
import { Tls, TlsState } from "../../../bun/crypto/tls.ts";
import { isOfLookUp } from "../../../bun/dns/at-once.ts";
import { Fields, FieldValue, named, scanFields, valueOf } from "../../../bun/http/fields.ts";
import { Place } from "../../../bun/http/pool.ts";
import { basicAuthorization, Proxy } from "../../../bun/http/proxy.ts";
import { ResponseHead } from "../../../bun/http/response-head.ts";
import { Parts } from "../../../bun/http/url.ts";
import { before } from "../../../bun/net/ascii.ts";
import { claim, KeepAlive, post, soon, Task } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import { Socket } from "../../../bun/net/socket.ts";
import { Caller, Dial, Line, Listener, PROTOCOL, USUAL_OFFER } from "../../../bun/websocket/client.ts";
import { Opcode } from "../../../bun/websocket/frames.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { hooks } from "../diagnostics.ts";
import { withoutGraphs } from "../graphs.ts";
import { checkpoint } from "../loop.ts";
import { expose, strings } from "../system.ts";
import { placeFor } from "./fetch-call.ts";
import { Route } from "./fetch-options.ts";
import { fieldsFrom } from "./headers.ts";
import { binaryValue, expectControlSize, opcodeOf, withPayload } from "./server-websocket.ts";
import { Handler, newNodeBuffer, quietly, refuse, utf8, variable } from "./shared.ts";
import { Trouble, WRONG_NAME } from "./tls-trouble.ts";
import { placeOf, textOfHead, Trace } from "./trace.ts";
import { eachGlobal, former } from "../renewal.ts";

const AUTHORIZATION = named("authorization");
let wireShape: E.Shape | null = null;
eachGlobal<E.Shape | null>(it => former(wireShape, (wireShape = it)), () => null);

export class Later extends Task {
  constructor(private readonly todo: () => void) {
    super();
  }

  run(): void {
    quietly(this.todo);
  }
}

class Ear extends Listener {
  /** For subscribers */
  private answer: JS = undefined;

  constructor(
    private readonly wire: Wire,
    private readonly route: Route,
  ) {
    super();
  }

  trusts(tls: Tls, isProxy: boolean): boolean {
    const trouble = tls.state === TlsState.Failed ? Trouble.of(tls) : null;
    const verdict = trouble === null ? this.route.verdictOn(tls, isProxy, thrown => E.host.report(thrown) ?? "ERR_TLS_HANDSHAKE") : undefined;
    if (trouble !== null) this.wire.fail("TLS handshake failed: " + (trouble.code === WRONG_NAME ? before(trouble.message, ":") : trouble.message), trouble.code);
    else if (verdict !== undefined) this.wire.fail("TLS handshake failed", verdict);
    return trouble === null && verdict === undefined;
  }

  answered(head: ResponseHead, bytes: Uint8Array, rest: Uint8Array): void {
    const raw: string[] = [];
    scanFields(bytes, head.fieldsStart, (name, colon, start, end) => raw.push(latin1(bytes.subarray(name, colon)), latin1(bytes.subarray(start, end))) < 0);
    const answer = E.newObject();
    answer.append("statusCode", head.status, P.All);
    answer.append("statusMessage", latin1(bytes.subarray(head.textStart, head.textEnd)), P.All);
    answer.append("rawHeaders", strings(raw), P.All);
    answer.append("body", newNodeBuffer(rest.slice()), P.All);
    this.answer = hooks.size === 0 ? undefined : answer;
    this.wire.trace?.answered(head, bytes);
    this.wire.trace?.ended();
    this.wire.trace?.tell();
    this.wire.tell("handshake", answer);
  }

  opened(line: Line, protocol: string, extensions: string): void {
    this.wire.opened(line);
    const more = this.answer === undefined ? undefined : E.arrayOf([this.answer, ...placeOf(line.socket.localAddress())]);
    this.wire.tell("open", E.arrayOf([protocol, extensions]), more);
  }

  gotText(text: string): void {
    this.wire.tell("message", text);
  }

  gotBytes(bytes: Uint8Array, opcode: Opcode): void {
    const value = E.attempt<JS>(() => binaryValue(bytes, this.wire.binaryType), () => undefined);
    if (value === undefined) this.wire.line?.failForLackOfMemory();
    else this.wire.tell(opcode === Opcode.Binary ? "message" : opcode === Opcode.Ping ? "ping" : "pong", value);
  }

  broke(error: int, socket: Socket): void {
    if (hooks.size === 0) return;
    const trouble = [socket.tls, socket.outer].map(tls => (tls?.state === TlsState.Failed ? Trouble.of(tls) : null)).find(t => t !== null);
    const what = trouble?.message ?? error;
    const code = errorOf(error, "read", "").code;
    soon(new Later(() => this.wire.tell("broke", what, code)));
  }

  closing(): void {
    this.wire.tell("closing", undefined);
  }

  closed(code: u16, reason: string, isClean: boolean): void {
    this.wire.conclude(() => this.wire.tell(isClean ? "close" : "cut", code, reason));
  }

  failed(complaint: string, code: string, error: int): void {
    const more = code === "ECONNRESET" && error < 0 ? ": read " + errorOf(error, "read", "").code : "";
    this.wire.fail(complaint + more, isOfLookUp(error) ? "ENOTFOUND" : code || (error < 0 ? errorOf(error, "connect", "").code : undefined));
  }
}

/** What js/websocket.js holds on to */
export class Wire extends Loose {
  binaryType = "nodebuffer";
  line: Line | null = null;
  dial: Dial | null = null;
  isPaused = false;
  /** What the line did not get rid of */
  lost: int = 0;
  trace: Trace | null = null;
  private readonly keep = new KeepAlive();
  private readonly claim: Possession | null;

  constructor(private readonly handler: Handler) {
    super((wireShape ??= makeShape()));
    this.keep.set(true);
    this.claim = claim(() => void E.call1(handler.f, undefined, "gone"));
  }

  tell(what: string, a: JS, b: JS = undefined): void {
    this.handler.call(undefined, what, a, b, 3, thrown => E.host.report(thrown));
    checkpoint();
  }

  opened(line: Line): void {
    this.dial = null;
    this.line = line;
    if (this.isPaused) line.socket.pause();
  }

  /** Scripts are never told while they are in the middle of closing it. */
  conclude(tell: Own<() => void>): void {
    post(
      new Later(() => {
        this.keep.set(false);
        this.claim?.delist();
        this.hangUp();
        tell();
      }),
    );
  }

  private hangUp(): void {
    const line = this.line;
    if (line === null || !line.socket.isClosed) return;
    this.lost = line.buffered;
    this.isPaused = false;
    this.line = null;
  }

  fail(complaint: string, cause: JS): void {
    this.dial?.cancel();
    this.dial = null;
    this.conclude(() => this.tell("error", complaint, cause));
  }

  send(payload: JS, opcode: Opcode): int {
    return withPayload(payload, bytes => {
      if (opcode >= Opcode.Close) expectControlSize(bytes.length);
      this.line?.send(bytes, opcode);
      return bytes.length;
    });
  }

  end(how: (line: Line) => void): void {
    if (this.dial !== null) return this.fail("WebSocket is closed before the connection is established", undefined);
    const line = this.line;
    if (line !== null) how(line);
  }

  pause(yes: boolean): boolean {
    const socket = this.line?.socket;
    if (this.dial === null && socket?.isClosed !== false) return false;
    this.isPaused = yes;
    if (yes) socket?.pause();
    else socket?.resume();
    return true;
  }

  reference(yes: boolean): void {
    this.keep.set(yes && (this.dial !== null || this.line?.socket.isClosed === false));
  }
}

function makeShape(): E.Shape {
  const proto = E.newProto(realm.objectProto);
  const act = (name: Atom, body: Own<(w: Wire, args: Args) => JS>): void => void E.method(proto, name, 0, (self, args) => body(self instanceof Wire ? self : refuse("Illegal invocation"), args));
  act("send", (w, args) => w.send(args.at(0), opcodeOf(args.at(0))));
  act("ping", (w, args) => w.send(args.at(0), Opcode.Ping));
  act("pong", (w, args) => w.send(args.at(0), Opcode.Pong));
  act("sizeOf", (w, args) => withPayload(args.at(0), bytes => bytes.length));
  act("close", (w, args) => void w.end(line => line.close(E.toInt32(args.at(0)) & 65535, utf8(E.toStr(args.at(1))))));
  act("terminate", w => void w.end(line => line.terminate()));
  act("pause", (w, args) => w.pause(args.at(0) === true));
  act("isPaused", w => w.isPaused && w.line?.socket.isClosed !== true);
  act("reference", (w, args) => void w.reference(args.at(0) === true));
  act("traceFailure", (w, args) => void (w.trace?.failed(args.at(0), args.at(1) === true), w.trace?.tell()));
  act("buffered", w => w.line?.buffered ?? w.lost);
  act("setBinaryType", (w, args) => void (w.binaryType = E.toStr(args.at(0))));
  return E.rootShape(proto);
}

export function handshakeTimeout(): u32 {
  return Number(variable("BUN_CONFIG_WS_HANDSHAKE_TIMEOUT") || "120") >>> 0;
}

/** js/websocket.js has checked the URLs. */
export class Way {
  readonly url: Parts;
  readonly fields: Fields;
  readonly route = new Route();
  readonly place: Place;
  private readonly protocols: string;

  constructor(how: JSObject) {
    const url = new Parts(E.toStr(how.getProp("url"))), route = this.route;
    const headers = how.getProp("headers");
    const fields = headers === undefined ? new Fields() : fieldsFrom(headers);
    const credentials = basicAuthorization(url, false);
    if (credentials !== "" && !fields.has(AUTHORIZATION)) fields.prepend(AUTHORIZATION, valueOf(credentials));
    const tls = how.getProp("tls");
    if (tls instanceof JSObject) route.readTls(tls);
    route.unix = E.toStr(how.getProp("unix"));
    const proxy = how.getProp("proxy");
    const forProxy = how.getProp("proxyHeaders");
    if (proxy !== undefined) route.proxy = new Proxy(new Parts(E.toStr(proxy)), forProxy == null ? new Fields() : fieldsFrom(forProxy), true, false);
    route.readTlsOfProxy(how.getProp("proxyTls"));
    route.isDirect = proxy === undefined;
    this.url = url;
    this.fields = fields;
    this.place = placeFor(url, route, false);
    this.protocols = fields.get(PROTOCOL) ?? E.toStr(how.getProp("protocols"));
  }

  dial(listener: Listener | Caller, sent: Fields, offer: string): Dial {
    const valid = (text: string): FieldValue => FieldValue.of(text) ?? refuse("Invalid header value");
    const unlessEmpty = (text: string): FieldValue | null => (text === "" ? null : valid(text));
    return new Dial(listener, this.place, this.url.path, valid(this.url.host), sent, unlessEmpty(this.protocols), unlessEmpty(offer));
  }
}

function dial(how: JSObject, tell: JS): JS {
  const way = new Way(how), { url, fields } = way, headers = how.getProp("headers");
  const wire = new Wire(Handler.within(withoutGraphs(E.asyncContext.current), tell));
  const dialWith = (sent: Fields): Dial => way.dial(new Ear(wire, way.route), sent, how.getProp("compresses") === true ? USUAL_OFFER : "");
  const trace = (wire.trace = Trace.begin());
  let dialing = dialWith(fields);
  if (trace !== null) {
    const shown = textOfHead(dialing.question()).split("\r\n").slice(1, -1).filter(line => !line.startsWith("Host: ") || headers !== undefined);
    const changed = trace.create(true, "GET", url, shown.flatMap(line => [before(line, ":"), line.slice(line.indexOf(":") + 2)]), false, null);
    if (changed !== null) dialing = dialWith(changed);
    trace.head = textOfHead(dialing.question());
    dialing.onlooker = trace;
  }
  dialing.timeout = handshakeTimeout();
  wire.dial = dialing;
  dialing.start();
  return wire;
}

export function defineWebSocket(into: JSObject): void {
  expose(into, "checkTls", 2, (self, args) => {
    const tls = args.at(0);
    if (tls instanceof JSObject) new Route().readTls(tls);
    new Route().readTlsOfProxy(args.at(1));
    return undefined;
  });
  expose(into, "dial", 2, (self, args) => dial(E.toObject(args.at(0)), args.at(1)));
}
