"use dough";
"use on demand";
import { latin1 } from "dough";
import { Tls, TlsState } from "../crypto/tls.ts";
import { Onlooker } from "../http/client.ts";
import { Place } from "../http/pool.ts";
import { CONNECTION, Fields, FieldValue, HOST, named, scanFields, UPGRADE, valueOf, writeField } from "../http/fields.ts";
import { Flaw, ResponseHead } from "../http/response-head.ts";
import { lowered } from "../net/ascii.ts";
import { soon, Task } from "../net/poller.ts";
import { Queue } from "../net/queue.ts";
import { Err, Peer, Socket } from "../net/socket.ts";
import { numberSetFor } from "../sys/switches.ts";
import { Plugged } from "./endpoint.ts";
import { Failure, Opcode } from "./frames.ts";
import { acceptFor, agreedIn, Agreement, base64, randomBytes } from "./handshake.ts";
import { closeCodeOf } from "./server.ts";

export const ACCEPT = named("sec-websocket-accept");
export const EXTENSIONS = named("sec-websocket-extensions");
export const KEY = named("sec-websocket-key");
export const PROTOCOL = named("sec-websocket-protocol");
export const VERSION = named("sec-websocket-version");
const NOTHING = new Uint8Array(0);
const MOST_HEAD_BYTES = 17408;
const LEAST_COMPRESSED = 1016;
const LEAST_COMPRESSED_BEHIND_OTHERS = 860;
const MOST_BYTES = 134217728;
const LEFT_EARLY = "TLS handshake failed: Client network socket disconnected before secure TLS connection was established";
const COMPLAINTS = (
  "|Protocol error - unexpected mask from server|Protocol error - RSV1 must be clear|Protocol error - RSV2 and RSV3 must be clear|" +
  "Protocol error - unsupported control frame|Protocol error - unexpected opcode|Protocol error - unexpected opcode|" +
  "Protocol error - control frame is fragmented|Protocol error - invalid control frame|Protocol error - invalid control frame|" +
  "Protocol error - invalid close code|Server sent invalid UTF8|Invalid compressed data|Message too big|Payload length over 2^53 - 1|Failed to allocate memory"
).split("|");
export const CODES = (
  "|WS_ERR_UNEXPECTED_MASK|WS_ERR_UNEXPECTED_RSV_1|WS_ERR_UNEXPECTED_RSV_2_3|WS_ERR_INVALID_OPCODE|WS_ERR_INVALID_OPCODE|WS_ERR_INVALID_OPCODE|" +
  "WS_ERR_EXPECTED_FIN|WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH|WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH|WS_ERR_INVALID_CLOSE_CODE|WS_ERR_INVALID_UTF8|" +
  "Z_DATA_ERROR|WS_ERR_UNSUPPORTED_MESSAGE_LENGTH|WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH|"
).split("|");

export const USUAL_OFFER = "permessage-deflate; client_max_window_bits";

abstract class Waiting {
  /** It is also asked if the handshake has failed. */
  abstract trusts(tls: Tls, isProxy: boolean): boolean;
  abstract failed(complaint: string, code: string, error: int): void;
}

/** One that judges the answer by itself, and has the socket from then on */
export abstract class Caller extends Waiting {
  abstract answeredOn(socket: Socket, head: ResponseHead, bytes: Uint8Array, rest: Uint8Array): void;
}

export abstract class Listener extends Waiting {
  abstract answered(head: ResponseHead, bytes: Uint8Array, rest: Uint8Array): void;
  abstract opened(line: Line, protocol: string, extensions: string): void;
  abstract gotText(text: string): void;
  abstract gotBytes(bytes: Uint8Array, opcode: Opcode): void;
  /** The open connection has failed. */
  abstract broke(error: int, socket: Socket): void;
  abstract closing(): void;
  /** It is either this or `failed`. */
  abstract closed(code: u16, reason: string, isClean: boolean): void;
}

/** The end of the client */
export class Line extends Plugged {
  private code: u16 = 1006;
  private reason = "";
  /** When the time to close began */
  private unsent: int = 0;

  constructor(
    socket: Socket,
    agreement: Agreement | null,
    private listener: Listener | null,
    private readonly isDirect: boolean,
  ) {
    super(socket, false, agreement);
    this.mostBytes = MOST_BYTES;
  }

  get buffered(): int {
    return this.socket.unsent();
  }

  received(bytes: Uint8Array): void {
    if (this.isReading) super.received(bytes);
  }

  send(payload: Uint8Array, opcode: Opcode): void {
    "use no js";
    const least = this.socket.blocked ? LEAST_COMPRESSED_BEHIND_OTHERS : LEAST_COMPRESSED;
    if (!this.hasSentClose) this.write(payload, opcode, opcode < Opcode.Close && payload.length >= least);
  }

  close(code: u16, reason: Uint8Array): void {
    if (this.hasSentClose) return;
    this.sendClose(code, reason);
    this.socket.resume();
    this.allowTimeToClose();
  }

  private allowTimeToClose(): void {
    this.unsent = this.socket.blocked ? this.socket.buffered : 0;
    this.socket.setTimeout(Math.min(numberSetFor("BUN_CONFIG_WS_CLOSE_TIMEOUT", 30), 0xffffffff) >>> 0);
  }

  private drop(): Listener | null {
    const listener = this.listener;
    this.listener = null;
    this.stopReading();
    this.socket.flush();
    this.socket.close();
    return listener;
  }

  terminate(): void {
    this.drop()?.closed(this.code, this.reason, this.code !== 1006 && this.socket.lost === 0);
  }

  protected gotText(text: string): void {
    this.listener?.gotText(text);
  }

  protected gotBytes(bytes: Uint8Array, opcode: Opcode): void {
    this.listener?.gotBytes(bytes, opcode);
  }

  protected gotClose(code: u16, reason: string, payload: Uint8Array): void {
    this.code = code;
    this.reason = reason;
    this.stopReading();
    this.close(code, payload.subarray(2));
    this.socket.shutDown();
    this.listener?.closing();
  }

  protected failed(failure: Failure): void {
    if (failure !== Failure.OutOfMemory) this.sendClose(closeCodeOf(failure), NOTHING);
    const hasDetail = failure >= Failure.Opcode && failure <= Failure.CloseCode && failure !== Failure.FragmentedControlFrame;
    this.drop()?.failed(COMPLAINTS[failure] + (hasDetail ? ": " + this.detailOf(failure) : ""), CODES[failure], 0);
  }

  timedOut(): void {
    if (this.socket.buffered < this.unsent) this.allowTimeToClose();
    else this.terminate();
  }

  closed(error: int): void {
    const listener = this.listener;
    this.listener = null;
    this.stopReading();
    if (error < 0) listener?.broke(error, this.socket);
    if (error === Err.Protocol && this.isDirect) listener?.failed("TLS handshake failed", "", error);
    else listener?.closed(this.code, this.reason, this.code !== 1006 && this.hasSentClose);
  }
}

class CannotConnect extends Task {
  constructor(
    private readonly dial: Dial,
    private readonly error: int,
  ) {
    super();
  }

  run(): void {
    this.dial.fail("Failed to connect", "", this.error);
  }
}

function elements(value: string): string[] {
  return value.split(",").map(part => part.trim()).filter(part => part !== "");
}

/** The handshake */
function newHead(): ResponseHead {
  const head = new ResponseHead();
  head.mostFields = MOST_HEAD_BYTES;
  return head;
}

export class Dial extends Peer implements Alone {
  timeout: u32 = 120;
  onlooker: Onlooker | null = null;
  private socket: Socket | null = null;
  private isConnected = false;
  private isTunnelling = false;
  private head = newHead();
  /** Of interim responses */
  private skipped: usize = 0;
  private readonly key: string;
  private accept = "";
  private readonly request = new Queue();
  private readonly partial = new Queue();

  constructor(
    private listener: Listener | Caller | null,
    private readonly place: Place,
    target: string,
    host: FieldValue,
    fields: Fields,
    /** Null if there are none */
    private readonly protocols: FieldValue | null,
    private readonly offer: FieldValue | null,
  ) {
    super();
    const given = fields.get(KEY);
    const key = given !== null && given.length === 24 && given.endsWith("==") ? given : base64(randomBytes(16));
    const out = this.request;
    this.key = key;
    out.addLatin1("GET " + target + " HTTP/1.1\r\n");
    const otherHost = fields.get(HOST);
    writeField(out, "Host", otherHost === null ? host : valueOf(otherHost));
    out.addLatin1("Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n");
    if (offer !== null) writeField(out, EXTENSIONS.spelled, offer);
    writeField(out, KEY.spelled, valueOf(key));
    if (protocols !== null) writeField(out, PROTOCOL.spelled, protocols);
    for (const name of [HOST, CONNECTION, UPGRADE, VERSION, EXTENSIONS, KEY, PROTOCOL]) fields.delete(name);
    fields.writeSortedTo(out, [], true);
    out.addLatin1("\r\n");
  }

  question(): View<Uint8Array> {
    return this.request.waiting();
  }

  start(): void {
    this.onlooker?.connecting();
    const socket = this.place.unusable === "" ? this.place.connect() : Err.Refused;
    if (typeof socket === "number") return soon(new CannotConnect(this, socket));
    this.socket = socket;
    socket.peer = this;
    socket.setTimeout(this.timeout);
  }

  cancel(): void {
    const socket = this.socket;
    this.listener = this.socket = null;
    socket?.close();
  }

  fail(complaint: string, code: string, error: int): void {
    const listener = this.listener;
    this.cancel();
    listener?.failed(complaint, code, error);
  }

  private ask(socket: Socket, isHeard: boolean = true): void {
    this.onlooker?.sentHead(socket.remoteAddress(), socket.localAddress(), 1);
    this.onlooker?.sentAll(false);
    if (isHeard) this.sendRequest(socket);
    this.accept = acceptFor(this.key);
  }

  private sendRequest(socket: Socket): void {
    using cork = socket.cork();
    cork.add(this.request.take());
  }

  get speaksFirst(): boolean {
    return true;
  }

  private secureOrAsk(socket: Socket, early: Uint8Array): void {
    const context = this.place.tls;
    if (context === null) this.ask(socket);
    else socket.secure(Tls.client(context, this.place.serverName), early);
  }

  opened(): void {
    const socket = this.socket;
    const tunnel = this.place.tunnel;
    if (socket === null) return;
    this.isConnected = true;
    socket.setTimeout(this.timeout);
    if (tunnel === null) return this.secureOrAsk(socket, NOTHING);
    this.isTunnelling = true;
    this.place.dig(socket, tunnel);
  }

  /** The other side has changed its mind about the handshake. */
  broken(tls: Tls): void {
    this.secured(tls);
  }

  secured(tls: Tls): void {
    if (this.listener?.trusts(tls, this.isTunnelling) !== true) return this.cancel();
    const socket = this.socket;
    const tunnel = this.place.tunnel;
    if (socket === null) return;
    if (this.isTunnelling && tunnel !== null) this.place.dig(socket, tunnel);
    else this.ask(socket, tls.state !== TlsState.Ended);
  }

  private complaintAbout(head: ResponseHead, bytes: Uint8Array): string {
    const seen = new Map<string, string>();
    let complaint = "", upgrades = false;
    scanFields(bytes, head.fieldsStart, (at, colon, start, end) => {
      const name = lowered(latin1(bytes.subarray(at, colon))), value = latin1(bytes.subarray(start, end)), isAgain = seen.has(name);
      if (!isAgain) seen.set(name, value);
      if (name === "connection") upgrades ||= elements(lowered(value)).includes("upgrade");
      if (name === "sec-websocket-version" && value !== "13") complaint = "Invalid websocket version";
      if (name === "sec-websocket-protocol" && (isAgain || elements(value).length !== 1 || !elements(this.protocols?.text ?? "").includes(elements(value)[0]))) {
        complaint = "Mismatch client protocol";
      }
      if (name === "sec-websocket-extensions" && (isAgain || this.offer === null || agreedIn(value) === null)) complaint = "Unsupported websocket extension";
      return complaint !== "";
    });
    const upgrade = seen.get("upgrade") ?? "", accept = seen.get("sec-websocket-accept") ?? "";
    if (complaint !== "") return complaint;
    if (upgrade === "") return "Missing upgrade header";
    if (!seen.has("connection")) return "Missing connection header";
    if (accept === "") return "Missing websocket accept header";
    if (!seen.has("sec-websocket-protocol") && this.protocols !== null) return "Missing client protocol";
    if (!upgrades) return "Invalid connection header";
    if (lowered(upgrade) !== "websocket") return "Invalid upgrade header";
    return accept === this.accept ? "" : "Mismatch websocket accept header";
  }

  private tunnelled(socket: Socket, head: ResponseHead, bytes: Uint8Array, rest: Uint8Array): void {
    if (head.status < 200 || head.status > 299) {
      const line = (head.status + " " + latin1(bytes.subarray(head.textStart, head.textEnd))).trim();
      return this.fail((head.status === 407 ? "Proxy authentication required: " : "Proxy connection failed: ") + line, "", 0);
    }
    this.isTunnelling = false;
    this.secureOrAsk(socket, rest);
    if (this.place.tls === null && rest.length > 0) this.received(rest);
  }

  private upgrade(socket: Socket, head: ResponseHead, bytes: Uint8Array, rest: Uint8Array): void {
    const first = this.listener;
    if (first instanceof Caller) {
      this.listener = this.socket = null;
      return first.answeredOn(socket, head, bytes, rest);
    }
    first?.answered(head, bytes, head.status === 101 ? NOTHING : rest);
    if (head.status !== 101) return this.fail("Expected 101 status code: " + head.status, "", 0);
    const fields = Fields.parse(bytes, head.fieldsStart, false);
    const complaint = this.complaintAbout(head, bytes);
    const listener = this.listener;
    if (complaint !== "" || !(listener instanceof Listener)) return this.fail(complaint, "", 0);
    const agreement = agreedIn(fields.get(EXTENSIONS) ?? "");
    const extensions = agreement?.response ?? "";
    const line = new Line(socket, agreement, listener, this.place.tunnel === null);
    this.listener = this.socket = null;
    socket.peer = line;
    socket.setTimeout(0);
    listener.opened(line, elements(fields.get(PROTOCOL) ?? "").join(""), extensions);
    if (rest.length === 0) return;
    if (socket.paused) socket.handBack(rest);
    else line.received(rest);
  }

  received(bytes: Uint8Array): void {
    this.partial.add(bytes);
    for (let socket = this.socket; socket !== null; ) {
      const flaw = this.head.parse(this.partial.waiting().subarray(0, MOST_HEAD_BYTES));
      if (flaw === Flaw.Malformed) return this.fail("Invalid response", "HPE_INVALID_CONSTANT", 0);
      if (flaw === Flaw.Short) return this.partial.length > MOST_HEAD_BYTES ? this.fail("Response headers too large", "", 0) : undefined;
      const fresh = newHead();
      const head = this.head;
      this.head = fresh;
      if (head.status < 200 && head.status !== 101) {
        this.partial.drop(head.length);
        this.skipped += head.length;
        if (this.skipped > MOST_HEAD_BYTES) return this.fail("Response headers too large", "", 0);
        continue;
      }
      this.skipped = 0;
      const all = this.partial.take();
      if (this.isTunnelling) return this.tunnelled(socket, head, all.subarray(0, head.length), all.subarray(head.length));
      return this.upgrade(socket, head, all.subarray(0, head.length), all.subarray(head.length));
    }
  }

  timedOut(): void {
    this.fail("Timeout", "", 0);
  }

  closed(error: int): void {
    if (!this.isConnected) this.fail("Failed to connect", "", error || Err.Refused);
    else if (this.place.tunnel !== null && this.place.tls !== null && !this.isTunnelling) this.fail("Connection ended", "ECONNRESET", 0);
    else if (error === 0 && this.socket?.tls?.wasOpen === false) this.fail(LEFT_EARLY, "ECONNRESET", 0);
    else this.fail("Connection ended", "ECONNRESET", error);
  }
}
