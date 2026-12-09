"use dough";
"use on demand";
// The client without its socket, timers and script. From valkey/{client,command}.rs
import { asciiLower, latin1 } from "dough";
import { Queue } from "../net/queue.ts";
import { Kind } from "./reader.ts";
import type { Reader } from "./reader.ts";

export class Config {
  username = "";
  password = "";
  database: u32 = 0;
  idleTimeout: u32 = 0;
  connectionTimeout: u32 = 10000;
  mostRetries: u32 = 20;
  reconnects = true;
  queuesOffline = true;
  pipelines = true;
}

/** What the promise of a command resolves with */
export const enum Reply {
  Value,
  /** An integer, as whether it is above 0 */
  Bool,
  /** Bulk and verbatim strings, as buffers */
  Binary,
  /** The same, but for the cursor that comes first */
  Page,
  /** Status replies and big numbers too */
  Buffer,
}

export const enum Expect {
  Reply,
  /** Whichever acknowledgement comes next */
  Ack,
  /** Confirms the database to come back to. */
  Database,
  Multi,
  Exec,
}

/** What the name of a command tells */
export class Wire {
  readonly small: string;
  readonly canPipeline: boolean;
  /** Only a few have replies that mean something to the client. */
  readonly isPlain: boolean;

  constructor(readonly name: string) {
    this.small = name.length > 16 ? "" : (asciiLower(name) ?? "");
    this.canPipeline = !ALONE.includes(name);
    this.isPlain = !ACKS.includes(this.small) && !["exec", "multi", "reset", "select"].includes(this.small);
  }
}
const ACKS = ["subscribe", "unsubscribe", "psubscribe", "punsubscribe", "ssubscribe", "sunsubscribe"];
const ALONE =
  "AUTH EXEC INFO QUIT MULTI WATCH SCRIPT SELECT CLUSTER DISCARD UNWATCH PIPELINE SUBSCRIBE PSUBSCRIBE UNSUBSCRIBE UNPSUBSCRIBE".split(" ");
const PASSING = ["LOADING ", "BUSY ", "MASTERDOWN ", "TRYAGAIN ", "ERR max number of clients"];

export abstract class Request {
  next: Request | null = null;
  expect = Expect.Reply;
  database: u32 = 0;
  /** In bytes */
  length: usize = 0;
  canPipeline = true;

  constructor(public reply: Reply) {}
}

const enum State {
  /** It has never dialed. */
  Idle,
  /** The socket is connecting, or in its handshake. */
  Dialing,
  Greeting,
  Selecting,
  Ready,
  /** Inside of MULTI */
  Queuing,
  /** The socket is closing, and the policy for retries decides. */
  Ending,
  EndingOnRequest,
  /** No retry; what is queued until then is rejected. */
  EndingForGood,
  /** No retry; everything is rejected already, and new commands are refused. */
  Failed,
  /** A dial is due. */
  BackingOff,
  Closed,
}

const enum Goal {
  Connect,
  /** Replaces a connection that there was. */
  Reconnect,
  /** A busy or silent server has turned it away, which can go on for minutes. */
  Outlast,
}

export const enum Event {
  Ignored,
  /** `hello` is the reply. */
  Connected,
  Resolved,
  /** `replies` says what to make of each result. */
  Executed,
  Rejected,
  Message,
  PatternMessage,
  Subscribed,
  Unsubscribed,
  Broken,
  /** The server cannot take the handshake now. */
  Busy,
}

export const enum Awaited {
  No,
  ByWorkOrBytes,
  ByWorkOrHandlers,
  Yes,
}

export const enum Close {
  Nothing,
  Socket,
  /** There is no socket, only a retry to call off. */
  Retry,
}

export const enum Lost {
  OnRequest,
  ForGood,
  RetriesUsedUp,
  ForNow,
}

export class Client {
  /** For the next handshake */
  private database: u32;
  private state = State.Idle;
  private goal = Goal.Connect;
  /** Since the server last took a connection */
  private retries: u32 = 0;
  /** From the first SELECT or request for bytes on: the last results of EXEC answer them. */
  private inMulti: Request[] = [];
  isSubscriber = false;
  /** Until the script touches the client, there is one attempt that it has not asked for. */
  isClaimed = true;
  readonly output = new Queue();
  /** The bytes of those that are queued */
  readonly waiting = new Queue();
  /** Those in flight, then those that are queued */
  private first: Request | null = null;
  private firstQueued: Request | null = null;
  private last: Request | null = null;

  /** About the last event */
  request: Request | null = null;
  hello: Lasting<Uint8Array> = new Uint8Array(0);
  replies: Reply[] = [];
  /** It resolves with the push itself. */
  isRaw = false;
  /** The bytes, as Latin-1 */
  message = "";
  code = "";

  constructor(readonly config: Config) {
    this.database = config.database;
  }

  private get isOpening(): boolean {
    return this.state >= State.Dialing && this.state <= State.Selecting;
  }

  /** If TLS breaks down now, a connection is lost. */
  get outlivesSession(): boolean {
    return (this.isConnected || this.state === State.Selecting) && this.config.reconnects;
  }

  get isConnected(): boolean {
    return this.state === State.Ready || this.state === State.Queuing;
  }

  get isEnding(): boolean {
    return this.state >= State.Ending && this.state <= State.Failed;
  }

  private get hasFailed(): boolean {
    return this.state === State.Failed || this.state === State.Closed;
  }

  get awaited(): Awaited {
    if (!this.isClaimed || this.state === State.Idle || this.state === State.Closed) return Awaited.No;
    if (this.isConnected) return Awaited.ByWorkOrBytes;
    const hasGoal = this.isOpening || this.state === State.Ending || this.state === State.BackingOff;
    return hasGoal && this.goal === Goal.Outlast ? Awaited.ByWorkOrHandlers : Awaited.Yes;
  }

  get hasCommands(): boolean {
    return this.first !== null;
  }

  private get inFlight(): Request | null {
    return this.first === this.firstQueued ? null : this.first;
  }

  /** What bounds the current state, or 0 */
  get timeout(): u32 {
    return this.isConnected ? this.config.idleTimeout : this.hasFailed ? 0 : this.config.connectionTimeout;
  }

  get retryDelay(): u32 {
    return Math.min(50 << (Math.min(this.retries, 10) - 1), 2000) >>> 0;
  }

  connect(): void {
    if (this.state === State.BackingOff || this.state === State.Closed) [this.state, this.retries] = [State.BackingOff, 0];
    else if (this.state === State.Failed) this.state = State.EndingForGood;
    else if (this.state === State.EndingOnRequest) this.state = State.Ending;
    this.goal = Goal.Connect;
    this.isClaimed = true;
  }

  close(): Close {
    const close = this.isOpening || this.isConnected ? Close.Socket : this.state === State.BackingOff ? Close.Retry : Close.Nothing;
    if (this.isConnected) this.retries = 0;
    this.isClaimed = true;
    if (close !== Close.Nothing || this.state === State.Ending) this.state = State.EndingOnRequest;
    return close;
  }

  /** Whether to dial */
  leaveIdle(isClaimed: boolean): boolean {
    this.isClaimed ||= isClaimed;
    if (this.state !== State.Idle) return false;
    this.isClaimed = isClaimed;
    this.state = State.Dialing;
    return true;
  }

  redial(): boolean {
    if (this.state !== State.BackingOff) return false;
    this.state = State.Dialing;
    return true;
  }

  dialFailed(): void {
    if (this.state === State.Dialing) this.state = State.Ending;
  }

  private write(words: string[]): void {
    this.output.addLatin1("*" + words.length + "\r\n" + words.map(word => "$" + word.length + "\r\n" + word + "\r\n").join(""));
  }

  private writeSelect(): void {
    if (this.database > 0) this.write(["SELECT", String(this.database)]);
  }

  /** The transport is up. */
  start(): void {
    if (this.state !== State.Dialing) return;
    const { username, password } = this.config;
    this.state = State.Greeting;
    this.write(username === "" && password === "" ? ["HELLO", "3"] : ["HELLO", "3", "AUTH", username || "default", password]);
    this.writeSelect();
  }

  takeInFlight(): Request[] {
    const all: Request[] = [];
    for (let it = this.first; it !== null && it !== this.firstQueued; it = it.next) all.push(it);
    this.first = this.firstQueued;
    return all;
  }

  takePending(): Request[] {
    this.firstQueued = null;
    this.waiting.clear();
    return this.takeInFlight();
  }

  /** Whether there is an attempt to give up. The caller rejects what is pending and closes the socket. */
  fail(): boolean {
    if (this.state === State.Idle || this.state >= State.Failed) return false;
    this.state = State.Failed;
    return true;
  }

  /** For a reason that passes. Whether that costs only this attempt */
  abandonHandshake(): boolean {
    if (!this.isOpening || this.goal === Goal.Connect) return false;
    [this.state, this.goal] = [State.Ending, Goal.Outlast];
    return true;
  }

  /** The socket has closed, or there never was one. */
  lost(isOwnerGone: boolean): Lost {
    const { config, state } = this, canRetry = this.isConnected || this.isOpening || state === State.Ending || state === State.BackingOff;
    this.output.clear();
    this.inMulti = [];
    if (this.isConnected) [this.goal, this.retries] = [Goal.Reconnect, 0];
    this.state = this.isClaimed ? State.Closed : State.Idle;
    if (state === State.EndingOnRequest) return Lost.OnRequest;
    if (!canRetry || !this.isClaimed || isOwnerGone || !config.reconnects) return Lost.ForGood;
    if (this.retries >= config.mostRetries) return Lost.RetriesUsedUp;
    this.retries++;
    this.state = State.BackingOff;
    return Lost.ForNow;
  }

  /** Why a command can neither be sent nor wait, or nothing */
  get rejection(): string {
    if (this.hasFailed) return "Connection has failed";
    return !this.isConnected && !this.config.queuesOffline ? "Connection is closed and offline queue is disabled" : "";
  }

  /** `only` is the argument if there is just one, as far as it is of interest. */
  classify(request: Request, { small }: Wire, count: int, only: string): void {
    const isNumber = only !== "" && only.length <= 10 && [...only].every(c => c >= "0" && c <= "9") && Number(only) <= 0xffffffff;
    if (small === "exec") request.expect = Expect.Exec;
    else if (ACKS.includes(small)) request.expect = Expect.Ack;
    else if (small === "multi" && count === 0) request.expect = Expect.Multi;
    else if (small === "reset" && count === 0) [request.expect, request.database] = [Expect.Database, this.config.database];
    else if (small === "select" && count === 1 && isNumber) [request.expect, request.database] = [Expect.Database, Number(only) >>> 0];
    if (request.expect !== Expect.Reply && request.expect !== Expect.Exec) request.reply = Reply.Value;
  }

  batches(wire: Wire): boolean {
    return wire.canPipeline && this.config.pipelines;
  }

  /** Whether its bytes go to `output`, and not to `waiting` */
  goesNow(wire: Wire): boolean {
    return !this.batches(wire) && this.isConnected && this.first === null;
  }

  add(request: Request, isInFlight: boolean): void {
    if (this.first === null) this.first = request;
    else this.last!.next = request;
    this.last = request;
    if (!isInFlight) this.firstQueued ??= request;
  }

  private move(length: usize): void {
    this.output.add(this.waiting.waiting().subarray(0, length));
    this.waiting.drop(length);
  }

  /** Lets the first that is queued go if it travels alone. Whether `batch` is due */
  advance(): boolean {
    if (this.firstQueued === null || this.output.length > 0 || !this.isConnected) return false;
    if (this.first === this.firstQueued && !this.firstQueued.canPipeline) {
      this.move(this.firstQueued.length);
      this.firstQueued = this.firstQueued.next;
    }
    return this.firstQueued?.canPipeline === true;
  }

  /** Lets go what may share a write. Whether to come back */
  batch(): boolean {
    if (!this.isConnected) return false;
    let length = 0, it = this.firstQueued;
    for (; it !== null && it.canPipeline; it = it.next) length += it.length;
    this.firstQueued = it;
    this.move(length);
    return it !== null;
  }

  // ── replies ──

  broken(message: string, code: string): Event {
    [this.message, this.code] = [message, code];
    return Event.Broken;
  }

  private refused(message: string, code: string): Event {
    this.broken(message, code);
    return PASSING.some(start => message.startsWith(start)) ? Event.Busy : Event.Broken;
  }

  private greeted(): Event {
    this.state = this.database > 0 ? State.Selecting : State.Ready;
    return this.database > 0 ? Event.Ignored : Event.Connected;
  }

  private onHello(r: Reader, bytes: Uint8Array, start: usize): Event {
    const kind = r.kinds[0], failed = "AUTHENTICATION_FAILED";
    // Redis 5 has no HELLO. It echoes the arguments, and the password is one.
    if (kind === Kind.Error) return this.refused(latin1(r.bytesOf(bytes, 0)).split(", with args beginning with")[0], failed);
    if (kind === Kind.Simple && !r.isStatus(bytes, 0, "OK")) return this.broken("Authentication failed (unexpected response)", failed);
    if (kind !== Kind.Simple && kind !== Kind.Map) return this.broken("Authentication failed with unexpected response", failed);
    for (let key = 1; key < r.kinds.length; key = r.after(r.after(key))) {
      const isOther = r.isStatus(bytes, key, "proto") && r.kinds[key + 1] === Kind.Integer && r.numbers[key + 1] !== 3;
      if (isOther) return this.broken("Server does not support RESP3", "INVALID_RESPONSE");
    }
    this.hello = bytes.slice(start, r.at);
    return this.greeted();
  }

  private onSelect(r: Reader, bytes: Uint8Array): Event {
    if (r.isStatus(bytes, 0, "OK")) return (this.state = State.Ready), Event.Connected;
    const message = r.kinds[0] === Kind.Error ? latin1(r.bytesOf(bytes, 0)) : "";
    // The script has selected after an AUTH of its own, and needs `onconnect` to send it again.
    if (this.database !== this.config.database && (message.startsWith("NOPERM ") || message.startsWith("NOAUTH "))) {
      this.database = this.config.database;
      this.writeSelect();
      return this.greeted();
    }
    const event =
      r.kinds[0] === Kind.Error ? this.refused(message, "INVALID_COMMAND")
      : r.kinds[0] === Kind.Simple ? this.broken("SELECT command failed with non-OK response", "INVALID_RESPONSE")
      : this.broken("Received non-SELECT response while in the SELECT state.", "INVALID_RESPONSE");
    if (event === Event.Broken) this.database = this.config.database;
    return event;
  }

  private leaveMulti(): void {
    this.state = State.Ready;
    this.inMulti = [];
  }

  private aheadOfReplyInMulti(r: Reader, bytes: Uint8Array): void {
    const request = this.inFlight, kind = r.kinds[0];
    if (request === null || kind === Kind.Push) return;
    if (request.expect === Expect.Exec ? kind === Kind.Array : kind === Kind.Error) return;
    if (request.expect === Expect.Exec || !r.isStatus(bytes, 0, "QUEUED")) this.leaveMulti();
    else if (this.inMulti.length > 0 || request.expect === Expect.Database || request.reply >= Reply.Binary) this.inMulti.push(request);
  }

  private takeFirst(): Request | null {
    const request = (this.request = this.inFlight);
    if (request !== null) this.first = request.next;
    return request;
  }

  private executed(r: Reader, bytes: Uint8Array, others: Reply): Event {
    const queued = this.inMulti.slice(), skipped = r.numbers[0] - queued.length;
    this.leaveMulti();
    this.replies = [];
    if (queued.length === 0 && others < Reply.Binary) return Event.Resolved;
    for (let at = 1, i = 0; at < r.kinds.length; at = r.after(at), i++) {
      const own = i >= skipped ? queued[(i - skipped) as int] : null;
      if (own?.expect === Expect.Database && r.isStatus(bytes, at, "OK")) this.database = own.database;
      this.replies.push(own !== null && own.expect === Expect.Reply && own.reply >= Reply.Binary ? own.reply : others);
    }
    return Event.Executed;
  }

  private answer(r: Reader, bytes: Uint8Array): Event {
    const request = this.takeFirst();
    if (request === null) return Event.Ignored;
    if (r.kinds[0] === Kind.Error) return Event.Rejected;
    if (request.expect === Expect.Reply) return Event.Resolved;
    if (request.expect === Expect.Database && (r.isStatus(bytes, 0, "OK") || r.isStatus(bytes, 0, "RESET")))
      this.database = request.database;
    else if (request.expect === Expect.Multi && this.state === State.Ready) this.state = State.Queuing;
    else if (request.expect === Expect.Exec && this.state === State.Queuing && r.kinds[0] === Kind.Array)
      return this.executed(r, bytes, request.reply);
    return Event.Resolved;
  }

  private onPush(r: Reader, bytes: Uint8Array): Event {
    const kind = r.startOf(bytes, 1, 16), ack = ACKS.indexOf(kind), isExpected = this.inFlight?.expect === Expect.Ack;
    if (this.isSubscriber && kind === "message") return Event.Message;
    if (this.isSubscriber && (kind === "pmessage" || kind === "smessage")) return Event.PatternMessage;
    if (ack < 0) {
      // A second prefix counts as a reply.
      if ((!kind.startsWith("p") && !kind.startsWith("s")) || !ACKS.includes(kind.slice(1))) return Event.Ignored;
      if (!isExpected && !this.isSubscriber) return this.answer(r, bytes);
      return this.broken("Unexpected push message kind without promise", "INVALID_RESPONSE_TYPE");
    }
    if (!isExpected && !this.isSubscriber) return Event.Ignored;
    this.request = isExpected ? this.takeFirst() : null;
    this.isRaw = ack >= 2;
    if ((ack & 1) === 1) return Event.Unsubscribed;
    this.isSubscriber = true;
    return Event.Subscribed;
  }

  /** For the reply that has been read from `start` on */
  route(r: Reader, bytes: Uint8Array, start: usize): Event {
    if (this.state !== State.Ready) {
      if (this.state === State.Greeting) return this.onHello(r, bytes, start);
      if (this.state === State.Selecting) return this.onSelect(r, bytes);
      if (this.state !== State.Queuing) return Event.Ignored;
      this.aheadOfReplyInMulti(r, bytes);
    }
    if (r.kinds[0] === Kind.Push) return this.onPush(r, bytes);
    // The request that it answers stays in flight, to be rejected first.
    if (r.kinds[0] === Kind.Error && this.isSubscriber) return this.broken(latin1(r.bytesOf(bytes, 0)), "SERVER_ERROR");
    return this.answer(r, bytes);
  }
}
