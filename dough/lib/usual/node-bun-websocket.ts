import { errorOf } from "dough";
import type { Tls } from "../../bun/crypto/tls.ts";
import { isOfLookUp } from "../../bun/dns/at-once.ts";
import { FieldValue, named, valueOf } from "../../bun/http/fields.ts";
import { basicAuthorization } from "../../bun/http/proxy.ts";
import type { ResponseHead } from "../../bun/http/response-head.ts";
import { Parts } from "../../bun/http/url.ts";
import { KeepAlive } from "../../bun/net/poller.ts";
import type { Socket } from "../../bun/net/socket.ts";
import { Dial, Line, Listener, PROTOCOL, USUAL_OFFER } from "../../bun/websocket/client.ts";
import { Opcode } from "../../bun/websocket/frames.ts";
import { $Handler, CloseEvent, DOMException, ErrorEvent, Event, EventTarget, MessageEvent } from "./abort.ts";
import { Headers } from "./bodies.ts";
import { Buffer } from "./bytes.ts";
import { $CodedError } from "./coded.ts";
import { binaryValue, expectControlSize, refuse, withPayload } from "./sockets-of-servers.ts";
import { setImmediate } from "./timers.ts";
import { decodeURIComponent } from "./uri.ts";
import { URL } from "./url.ts";
import { option, Route, Trouble, variable } from "./ways.ts";

const AUTHORIZATION = named("authorization"), IN_TOKENS = "!#$%&'*+-.^_`|~";

function withoutCredentials(href: string): string {
  const from = href.indexOf("//") + 2, end = href.indexOf("/", from), at = href.indexOf("@", from);
  return at >= 0 && (end < 0 || at < end) ? href.slice(0, from) + href.slice(at + 1) : href;
}

function escaped(text: string): string {
  let all = "";
  for (let i = 0; i < text.length; i++) {
    if (all.length >= 1024) return all + "...";
    all += text[i] >= " " && text[i] <= "~" ? text[i] : "\\u" + text.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return all;
}

function protocolsIn<T>(given: T): string[] {
  const all: string[] = [];
  $asMade(given, it => {
    if ($kindOf(it) === $Kind.List) for (const each of it) all.push($textOf(each));
    else if (it != null) all.push($textOf(it));
  });
  return all;
}

function mustBeProtocols(all: string[]): void {
  const isInToken = (c: string): boolean => (c >= "0" && c <= "9") || (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || IN_TOKENS.includes(c), seen = new Set<string>();
  for (const it of all) if (it === "" || ![...it].every(isInToken)) throw new SyntaxError("Wrong protocol for WebSocket '" + escaped(it) + "'");
  for (const it of all) if (seen.size === seen.add(asciiLower(it)!).size) throw new SyntaxError("WebSocket protocols contain duplicates: '" + escaped(it) + "'");
}

function unlessEmpty(text: string): FieldValue | null {
  return text === "" ? null : (FieldValue.of(text) ?? refuse("Invalid header value"));
}

function clamped(given: number): number {
  const n = Math.min(Math.max(given || 0, 0), 65535), rounded = Math.round(n);
  return rounded - n === 0.5 && rounded % 2 === 1 ? rounded - 1 : rounded;
}

class Ear extends Listener {
  constructor(private readonly to: WebSocket) {
    super();
  }

  trusts(tls: Tls, isProxy: boolean): boolean {
    try {
      const trouble = Trouble.of(tls);
      if (trouble !== null) this.to.$fail("TLS handshake failed: " + trouble.message, trouble.code);
      return trouble === null;
    } catch {
      return this.to.$fail("TLS handshake failed", ""), false;
    }
  }

  answered(head: ResponseHead, bytes: Uint8Array, rest: Uint8Array): void {}

  opened(line: Line, protocol: string, extensions: string): void {
    this.to.$opened(line, protocol, extensions);
  }

  gotText(text: string): void {
    $tellLater(() => this.to.$deliver(text));
  }

  gotBytes(bytes: Uint8Array, opcode: Opcode): void {
    const copy = Buffer.$of(bytes.slice());
    $tellLater(() => this.to.$got(copy, opcode));
  }

  broke(error: int, socket: Socket): void {}

  closing(): void {
    $tellLater(() => this.to.$closing());
  }

  closed(code: u16, reason: string, isClean: boolean): void {
    this.to.$conclude(() => this.to.$closed(code, reason, isClean));
  }

  failed(complaint: string, code: string, error: int): void {
    this.to.$failBy(complaint, code, error);
  }
}

export class WebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly #keep = new KeepAlive();
  #href = "";
  #origin = "";
  readonly #handlers: $Handler[] = ["open", "message", "error", "close"].map(type => new $Handler(type));
  #state: number = 0;
  #protocol = "";
  #extensions = "";
  #type = "nodebuffer";
  #line: Line | null = null;
  #dial: Dial | null = null;
  #isPaused = false;
  /** What has not been sent and is not going to be */
  #dropped: number = 0;

  constructor(url, second?) {
    super();
    const isPlain = typeof second !== "object" || Array.isArray(second), protocols = isPlain ? protocolsIn(second) : protocolsIn(option(second, "protocols") ?? option(second, "protocol"));
    const text = $textOf(url).toWellFormed(), parsed = URL.parse(text);
    if (parsed === null) throw new SyntaxError("Invalid url for WebSocket " + text);
    const { protocol } = parsed, scheme = protocol === "http:" ? "ws:" : protocol === "https:" ? "wss:" : protocol, href = scheme + parsed.href.slice(protocol.length);
    if (!["ws:", "wss:", "ws+unix:", "wss+unix:"].includes(scheme)) throw new SyntaxError("Wrong url scheme for WebSocket " + withoutCredentials(href));
    if (href.includes("#")) throw new SyntaxError("URL has fragment component " + withoutCredentials(href));
    mustBeProtocols(protocols);
    const isUnix = scheme.endsWith("+unix:"), [path, ...rest] = parsed.pathname.split(":"), target = rest.join(":");
    if (isUnix && path === "") throw new SyntaxError("Invalid url for WebSocket " + href + " (missing unix socket path)");
    const to = new Parts(isUnix ? scheme.slice(0, -6) + "://" + (parsed.host || "localhost") + (target.startsWith("/") ? "" : "/") + target + parsed.search : href);
    const route = new Route(second, true), fields = new Headers(option(second, "headers") ?? undefined).$fields, who = basicAuthorization(to, false);
    if (isUnix) route.unix = decodeURIComponent(path);
    if (who !== "" && !fields.has(AUTHORIZATION)) fields.prepend(AUTHORIZATION, valueOf(who));
    const offer = isPlain || !("perMessageDeflate" in second) || second.perMessageDeflate ? USUAL_OFFER : "", wanted = unlessEmpty(fields.get(PROTOCOL) ?? protocols.join(", "));
    const place = route.placeFor(to, false), timeout = Number(variable("BUN_CONFIG_WS_HANDSHAKE_TIMEOUT") || "120") >>> 0;
    this.#href = href;
    this.#origin = isUnix ? "null" : scheme + "//" + parsed.host;
    this.#dial = new Dial(new Ear(this), place, to.path, valueOf(to.host), fields, wanted, unlessEmpty(offer));
    this.#dial.timeout = timeout;
    this.#keep.set(true);
    this.#dial.start();
  }

  private $isNeverShown(): void {}

  $opened(line: Line, protocol: string, extensions: string): void {
    this.#dial = null;
    this.#line = line;
    if (this.#isPaused) line.socket.pause();
    $tellLater(() => {
      this.#state = 1;
      this.#protocol = protocol;
      this.#extensions = extensions;
      this.$dispatch(new Event("open", undefined), true);
    });
  }

  $deliver(data: unknown): void {
    if (this.#state !== 1) return;
    const message = new MessageEvent("message", { data, origin: this.#origin });
    if (this.$heardBy("message").length > 0) this.$dispatch(message, true);
    else setImmediate(() => void (this.#state === 1 && this.$dispatch(message, true)));
  }

  $got(bytes: Buffer, opcode: Opcode): void {
    const data = binaryValue(bytes, this.#type);
    if (opcode === Opcode.Binary) this.$deliver(data);
    else if (this.#state !== 3) this.$dispatch(new MessageEvent(opcode === Opcode.Ping ? "ping" : "pong", { data }), true);
  }

  $closing(): void {
    if (this.#state !== 3) this.#state = 2;
  }

  /** The program is never told while it is in the middle of closing it. */
  $conclude(tell: Own<() => void>): void {
    $asTask(() => {
      const line = this.#line;
      this.#keep.set(false);
      if (line !== null && line.socket.isClosed) (this.#dropped += line.buffered), (this.#isPaused = false), (this.#line = null);
      if (this.#state !== 3) tell();
    });
  }

  $closed(code: number, reason: string, wasClean: boolean): void {
    this.#state = 3;
    this.$dispatch(new CloseEvent("close", { code, reason, wasClean }), true);
  }

  #failed(complaint: string, code: string): void {
    const message = "WebSocket connection to '" + withoutCredentials(this.#href) + "' failed: " + complaint;
    this.#state = 3;
    this.$dispatch(new ErrorEvent("error", { message, error: code === "" ? new Error(message) : new $CodedError(code, message) }), true);
    this.$closed(1006, "", false);
  }

  #hangUp(): void {
    this.#dial?.cancel();
    this.#dial = null;
  }

  $fail(complaint: string, code: string): void {
    this.#hangUp();
    this.$conclude(() => this.#failed(complaint, code));
  }

  $failBy(complaint: string, code: string, error: int): void {
    this.#hangUp();
    this.$conclude(() => {
      const name = error < 0 && !isOfLookUp(error) ? errorOf(error, "", "", undefined).code : "";
      this.#failed(complaint + (code === "ECONNRESET" && error < 0 ? ": read " + name : ""), isOfLookUp(error) ? "ENOTFOUND" : code || name);
    });
  }

  get URL(): string {
    return this.#href;
  }

  get url(): string {
    return this.#href;
  }

  get readyState(): number {
    return this.#state;
  }

  get bufferedAmount(): number {
    return (this.#line?.buffered ?? 0) + this.#dropped;
  }

  get protocol(): string {
    return this.#protocol;
  }

  get extensions(): string {
    return this.#extensions;
  }

  get binaryType(): string {
    return this.#type;
  }

  set binaryType(type: string) {
    if (["blob", "arraybuffer", "nodebuffer"].includes(type)) this.#type = type;
    else console.error("'" + type + "' is not a valid value for binaryType; binaryType remains unchanged.");
  }

  get onopen(): unknown {
    return this.#handlers[0].given;
  }

  set onopen(f: Own<unknown>) {
    this.#handlers[0].set(this, f);
  }

  get onmessage(): unknown {
    return this.#handlers[1].given;
  }

  set onmessage(f: Own<unknown>) {
    this.#handlers[1].set(this, f);
  }

  get onerror(): unknown {
    return this.#handlers[2].given;
  }

  set onerror(f: Own<unknown>) {
    this.#handlers[2].set(this, f);
  }

  get onclose(): unknown {
    return this.#handlers[3].given;
  }

  set onclose(f: Own<unknown>) {
    this.#handlers[3].set(this, f);
  }

  #transmit<T>(name: string, data: T, control: Opcode | null): void {
    withPayload(name, data, (bytes, opcode) => {
      if (this.#state === 0) throw new DOMException("The object is in an invalid state.", "InvalidStateError");
      if (this.#state !== 1) return void (control === null && (this.#dropped += bytes.length));
      if (control !== null) expectControlSize(bytes.length);
      this.#line?.send(bytes, control ?? opcode);
    });
    $tellAll();
  }

  send<T>(data: T): void {
    this.#transmit("send", data, null);
  }

  ping(data?): void {
    this.#transmit("ping", data ?? "", Opcode.Ping);
  }

  pong(data?): void {
    this.#transmit("pong", data ?? "", Opcode.Pong);
  }

  #end(how: (line: Line) => void): void {
    const line = this.#line;
    this.#state = 2;
    if (this.#dial !== null) this.$fail("WebSocket is closed before the connection is established", "");
    else if (line !== null) $below(() => how(line));
  }

  close(code?: number, reason: string = ""): void {
    const number = code === undefined ? 0 : clamped(code), bytes = new TextEncoder().encode(reason);
    if (code !== undefined && !((number >= 1000 && number <= 1014 && (number < 1004 || number > 1006)) || (number >= 3000 && number <= 4999))) {
      throw new DOMException("The close code must be a valid WebSocket close code (1000-1014, excluding the reserved codes 1004-1006, or in the range of 3000 to 4999). Received " + number + ".", "InvalidAccessError");
    }
    if (bytes.length > 123) throw new SyntaxError("The close reason must not be greater than 123 UTF-8 bytes. Received " + bytes.length + " bytes.");
    if (this.#state < 2) this.#end(line => line.close((number || (reason === "" ? 0 : 1000)) & 65535, bytes));
  }

  terminate(): void {
    if (this.#state !== 3) this.#end(line => line.terminate());
  }

  #pause(yes: boolean): boolean {
    const socket = this.#line?.socket;
    if (this.#state > 1 || (this.#dial === null && socket?.isClosed !== false)) return false;
    this.#isPaused = yes;
    if (yes) socket?.pause();
    else socket?.resume();
    return true;
  }

  pause(): boolean {
    return this.#pause(true);
  }

  resume(): boolean {
    return this.#pause(false);
  }

  get isPaused(): boolean {
    return this.#state <= 1 && this.#isPaused;
  }

  get [Symbol.toStringTag](): string {
    return "WebSocket";
  }
}
