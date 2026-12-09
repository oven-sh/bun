"use dough";
// The channel between a process and one that it has started: a line of JSON for each message, or its kind, its length and a clone.
import { Descriptor, load32, Parcel, staleBytes, store32, sys, utf8Length } from "dough";
import { Address, atPath, Family, lookUp } from "../../bun/net/address.ts";
import { KeepAlive, post, Ready, Task, Watched } from "../../bun/net/poller.ts";
import { indexOf } from "../../bun/simd/scan.ts";
import { close } from "../../bun/sys/disk.ts";
import { parseJSON } from "../builtins/json-quick.ts";
import { stringify } from "../builtins/json.ts";
import * as E from "../index.ts";
import { JSObject, Loose, method, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { Reader, Writer } from "../web/wire.ts";
import { isOver, onBehalfOf } from "./graphs.ts";
import { mostAllocated } from "./limits.ts";
import { callOnNextTick, checkpoint } from "./loop.ts";
import { copyOf, option, quietly } from "./net/shared.ts";
import { Handle } from "./processes.ts";
import { expose, integer, newError } from "./system.ts";
import { decode, encodeInto, Encoding } from "./text.ts";
import { eachGlobal, former } from "./renewal.ts";

const AGAIN = -11;
const VERSION = 1;
const PLAIN = 2;
const INTERNAL = 3;
const WITH_BUFFERS = 4;
const MOST_ATTEMPTS = 3;
const NEWLINE = new Uint8Array([10]);
const AT_ONCE = 65536;
const MOST_KEPT = 1 << 20;

function brokenPipe(): JSObject {
  const e = newError("write EPIPE");
  e.append("code", "EPIPE", P.All);
  e.append("syscall", "write", P.All);
  e.append("errno", -32, P.All);
  return e;
}

class Outgoing {
  at: int = 0;
  length: int;
  private readonly context: JS = E.asyncContext.current;
  /** The callbacks of what has been added, each with its context */
  private others: E.JSArray | null = null;

  /** `closes` is closed once it has arrived. */
  constructor(
    private bytes: Uint8Array,
    private along: Descriptor | null,
    readonly isAnswer: boolean,
    private readonly callback: JS = undefined,
    private readonly closes: JS = undefined,
    readonly sequence: JS = undefined,
  ) {
    this.length = this.bytes.length;
  }

  get bringsHandle(): boolean {
    return this.along !== null;
  }

  get takesMore(): boolean {
    return this.along === null && !this.isAnswer && this.at === 0;
  }

  add(bytes: Uint8Array, callback: JS): void {
    if (this.length + bytes.length > this.bytes.length) {
      const larger = new Uint8Array(E.byteCount((this.length + bytes.length) * 2));
      larger.set(this.bytes.subarray(0, this.length));
      this.bytes = larger;
    }
    this.bytes.set(bytes, this.length);
    this.length += bytes.length;
    if (E.isCallable(callback)) (this.others ??= E.newArray([])).elems.push(callback, E.asyncContext.current);
  }

  write(to: Descriptor, parcel: Parcel): int {
    const along = this.along;
    return along !== null && this.at === 0 ? parcel.send(to, this.bytes, along) : sys.send(to, this.bytes.subarray(this.at, this.length), 0x40);
  }

  finish(result: JS, answers: boolean = true): void {
    const along = this.along;
    this.along = null;
    along?.[Symbol.dispose]();
    const closes = this.closes;
    if (closes instanceof JSObject) callSoon(E.newNative("", 0, () => E.call0(closes.getProp("close"), closes)), undefined, undefined);
    if (!answers) return;
    if (E.isCallable(this.callback)) callSoon(this.callback, this.context, result);
    const others = this.others === null ? [] : E.listFrom(this.others);
    for (let i = 1; i < others.length; i += 2) callSoon(others[i - 1], others[i], result);
  }
}

function callSoon(f: JS, context: JS, value: JS): void {
  if (!isOver(context)) quietly(() => E.inContext(context, () => callOnNextTick(f, value)));
}

class Deferred extends Task {
  constructor(private readonly line: Line) {
    super();
  }

  run(): void {
    quietly(() => this.line.runPending());
  }
}

class Line extends Watched {
  private queue: Outgoing[] = [];
  private unanswered: Outgoing | null = null;
  private attempts = 0;
  private incoming: Uint8Array = new Uint8Array(0);
  private start: int = 0;
  private end: int = 0;
  /** Up to here, the line does not end. */
  private scanned: int = 0;
  /** The size of the clone that has come in part */
  private announced: int = 0;
  private received: Descriptor | null = null;
  private readonly parcel = new Parcel();
  private readonly whileSending = new KeepAlive();
  private readonly whileWanted = new KeepAlive();
  private isDeferred = false;
  private isToClose = false;
  private readsFirst = false;
  private closesWhenSent = false;
  private isToTell = false;
  private hasTold = false;
  private isBroken = false;

  constructor(
    fd: Own<Descriptor>,
    private readonly isAdvanced: boolean,
    private readonly owner: JSObject,
  ) {
    super(fd);
  }

  begin(): void {
    if (this.want(Ready.ToRead) < 0) return this.close();
    if (this.isAdvanced) this.queue.push(new Outgoing(new Uint8Array([VERSION, 2, 0, 0, 0]), null, false));
    this.goOn(true);
  }

  get isConnected(): boolean {
    return !this.isClosed && !this.isToClose && !this.closesWhenSent;
  }

  reference(yes: boolean): void {
    this.whileWanted.set(yes && !this.hasTold);
  }

  private tell(name: Atom, a: JS = undefined, b: JS = undefined, c: JS = undefined): JS {
    return E.call3(this.owner.getProp(name), this.owner, a, b, c);
  }

  abandon(): void {
    this.close();
  }

  private close(): void {
    if (this.isClosed) return;
    this.dispose();
    this.whileSending.set(false);
    this.isToTell = true;
    this.defer();
  }

  private defer(): void {
    if (!this.isDeferred) post(new Deferred(this), null);
    this.isDeferred = true;
  }

  private takeReceived(): Descriptor | null {
    const fd = this.received;
    this.received = null;
    return fd;
  }

  runPending(): void {
    this.isDeferred = false;
    if (this.isToClose) {
      onBehalfOf(this.ownedBy, () => {
        while (this.readsFirst && this.read() > 0);
      });
      this.isToClose = false;
      this.close();
    }
    if (!this.isToTell || this.hasTold) return;
    this.hasTold = true;
    this.takeReceived()?.[Symbol.dispose]();
    const left = this.queue.splice(0);
    const unanswered = this.unanswered;
    this.unanswered = null;
    if (unanswered !== null) left.unshift(unanswered);
    let answers = true;
    for (const item of left) {
      const bringsHandle = item.bringsHandle;
      item.finish(null, answers);
      answers &&= !bringsHandle;
    }
    quietly(() => onBehalfOf(this.ownedBy, () => void this.tell("closed")));
    this.whileWanted.set(false);
  }

  private closeSoon(): void {
    if (this.isClosed) return;
    this.closesWhenSent = false;
    this.isToClose = true;
    this.defer();
  }

  /** If the channel has ended too, that is told first. */
  beforeExit(): void {
    if (!this.isToClose) this.readOn(true);
    this.runPending();
  }

  closeAfterExit(): void {
    this.readsFirst ||= this.isConnected || this.closesWhenSent;
    this.closeSoon();
  }

  disconnect(isOfCluster: boolean): void {
    const waits = this.unanswered !== null || (!isOfCluster && this.queue.some(item => item.bringsHandle));
    if (waits && !this.isClosed && !this.isToClose) this.closesWhenSent = true;
    else this.closeSoon();
  }

  private putFirst(item: Outgoing): void {
    this.queue.splice(this.queue.length > 0 && this.queue[0].at > 0 ? 1 : 0, 0, item);
  }

  private write(item: Outgoing): int {
    const fd = this.descriptor();
    return fd === null ? -32 : item.write(fd, this.parcel);
  }

  /** `isAlone`: a message has been added to an empty queue. After a failure, there can still be something to read. */
  private goOn(isAlone: boolean): void {
    let isFull = false;
    while (this.queue.length > 0 && !isFull) {
      const first = this.queue[0];
      if (this.unanswered !== null && !first.isAnswer) break;
      const n = this.write(first);
      this.isBroken = n < 0 && n !== AGAIN && !isAlone;
      if (n < 0 && n !== AGAIN && isAlone) {
        if (first.at > 0) return this.close();
        this.queue.shift();
        first.finish(brokenPipe());
        break;
      }
      first.at += Math.max(n, 0);
      isFull = n <= 0;
      isAlone = false;
      if (first.at < first.length) continue;
      this.queue.shift();
      if (first.bringsHandle) this.unanswered = first;
      else first.finish(null);
    }
    if (this.closesWhenSent && this.unanswered === null && this.queue.length === 0) this.closeSoon();
    this.want(isFull ? Ready.ToRead | Ready.ToWrite : Ready.ToRead);
    this.whileSending.set(!this.isClosed && (this.unanswered !== null || this.queue.length > 0));
  }

  private packed(message: JS, isInternal: boolean): Uint8Array {
    if (this.isAdvanced) return this.cloned(message, isInternal);
    const made = stringify(message, undefined, undefined), text = typeof made === "string" ? made : "", ahead = isInternal ? 1 : 0;
    const bytes = staleBytes(E.byteCount(ahead + utf8Length(text) + 1));
    bytes[0] = 2;
    encodeInto(text, Encoding.Utf8, bytes.subarray(ahead));
    bytes[bytes.length - 1] = 10;
    return bytes;
  }

  private cloned(message: JS, isInternal: boolean): Uint8Array {
    const tagged = isInternal || !(message instanceof JSObject) ? null : this.tell("tag", message);
    const writer = new Writer(this.owner.getProp("encode"), 5);
    writer.add(tagged ?? message);
    const bytes = writer.finish();
    bytes[0] = isInternal ? INTERNAL : tagged === null ? PLAIN : WITH_BUFFERS;
    store32(bytes, 1, (bytes.length - 5) >>> 0);
    return bytes;
  }

  /** False: slow down. Or the number of an error. */
  send(message: JS, isInternal: boolean, callback: JS, fd: i32, closes: JS, sequence: JS): JS {
    const isBusy = this.unanswered !== null && this.queue.length > 0;
    const bytes = this.packed(message, isInternal);
    const along = fd < 0 ? null : sys.duplicate(fd, 1030, 3);
    if (typeof along === "number") return along;
    if (this.hasTold) return new Outgoing(bytes, along, false, callback, closes).finish(brokenPipe()), !isBusy;
    const isAlone = fd < 0 && this.queue.length === 0;
    const last = this.queue.at(-1);
    if (along === null && last?.takesMore === true) last.add(bytes, callback);
    else this.queue.push(new Outgoing(bytes, along, false, callback, closes, sequence));
    if (isAlone || this.queue[0].at === 0) this.goOn(isAlone);
    return !isBusy;
  }

  private answered(hasArrived: boolean): void {
    const item = this.unanswered;
    if (item === null) return;
    this.unanswered = null;
    if (!hasArrived && ++this.attempts < MOST_ATTEMPTS) {
      item.at = 0;
      this.putFirst(item);
      return this.goOn(false);
    }
    this.attempts = 0;
    item.finish(null);
    this.goOn(false);
    if (!hasArrived) this.tell("lost", item.sequence);
  }

  /** The number of what has come along, or -1. The sender hears which. */
  private accept(): i32 {
    const answer = E.newObject();
    answer.append("cmd", this.received === null ? "NODE_HANDLE_NACK" : "NODE_HANDLE_ACK", P.All);
    const next = this.queue.at(this.queue.length > 0 && this.queue[0].at > 0 ? 1 : 0);
    if (next?.isAnswer === true) next.add(this.packed(answer, false), undefined);
    else this.putFirst(new Outgoing(this.packed(answer, false), null, true));
    this.goOn(false);
    return this.takeReceived()?.release() ?? -1;
  }

  private deliver(message: JS, isInternal: boolean): void {
    const command = message instanceof JSObject && !isInternal ? option(message, "cmd") : undefined;
    if (command === "NODE_HANDLE_ACK" || command === "NODE_HANDLE_NACK") return this.answered(command === "NODE_HANDLE_ACK");
    const bringsHandle = isInternal ? message instanceof JSObject && E.toBoolean(option(message, "$hasHandle")) : command === "NODE_HANDLE";
    const fd = bringsHandle ? this.accept() : undefined;
    if (fd !== -1) this.tell(isInternal ? "internal" : bringsHandle ? "handle" : "message", message, fd);
  }

  private refuse(): boolean {
    this.start = this.end = this.scanned = 0;
    this.readsFirst = false;
    this.close();
    return false;
  }

  private nextLine(most: int): boolean {
    const at = indexOf(this.incoming.subarray(0, this.end), NEWLINE, this.scanned);
    if ((at < 0 ? this.end : at) - this.start > Math.min(most, E.MAX_STRING_LENGTH) * 3 + 1) return process.stderr.write("IPC message is too long.\n"), this.refuse();
    if (at < 0) return (this.scanned = this.end), false;
    const isInternal = this.incoming[this.start] === 2;
    const from = this.start + (isInternal ? 1 : 0);
    this.start = this.scanned = at + 1;
    const parsed = E.attempt<JS[] | null>(
      () => [parseJSON(decode(this.incoming.subarray(from, at), Encoding.Utf8))],
      () => null,
    );
    if (parsed === null) return this.refuse();
    quietly(() => this.deliver(parsed[0], isInternal));
    return true;
  }

  private letGo(): Uint8Array {
    const nothing = new Uint8Array(0);
    const all = this.incoming;
    this.incoming = nothing;
    this.start = this.end = this.scanned = 0;
    return all;
  }

  private justPassed(size: u32): E.TypedArray {
    const { start } = this;
    if (size < MOST_KEPT || start < this.end) return E.newBytes(E.blockOf(copyOf(this.incoming.subarray(start - size, start))));
    return E.newView(E.Elem.U8, E.realm.typedShapes[E.Elem.U8], E.blockOf(this.letGo()), E.realm, start - size, size);
  }

  private nextClone(most: int): boolean {
    if (this.end - this.start < 5) return false;
    const kind = this.incoming[this.start];
    const size = kind === VERSION ? 0 : load32(this.incoming, this.start + 1);
    if (kind < VERSION || kind > WITH_BUFFERS || size > Math.min(most, 2147483647)) return this.refuse();
    this.announced = this.end - this.start - 5 < size ? size : 0;
    if (this.announced > 0) return false;
    const from = this.start + 5;
    this.start = from + size;
    if (kind === VERSION) return true;
    let isSound = false;
    quietly(() => {
      const value = new Reader(this.justPassed(size), this.owner.getProp("decode")).value();
      const message = kind === WITH_BUFFERS ? this.tell("untag", value) : value;
      isSound = true;
      this.deliver(message, kind === INTERNAL);
    });
    return isSound || this.refuse();
  }

  private keep(n: usize): void {
    if (this.start === this.end) this.start = this.end = this.scanned = 0;
    if (this.end + n > this.incoming.length) {
      const needed = this.end - this.start + n;
      const larger = staleBytes(E.byteCount(Math.max(needed * 2, Math.min(this.announced + AT_ONCE, needed * 16))));
      larger.set(this.incoming.subarray(this.start, this.end));
      this.incoming = larger;
      this.end -= this.start;
      this.scanned = Math.max(this.scanned - this.start, 0);
      this.start = 0;
    }
    this.incoming.set(this.parcel.payload(n), this.end);
    this.end += n;
  }

  /** A reset is reported ahead of what has come before it, and only once. */
  private receive(): int {
    const fd = this.descriptor();
    if (fd === null) return 0;
    const n = this.parcel.receive(fd);
    return n === -104 ? this.parcel.receive(fd) : n;
  }

  private store(fd: Own<Descriptor>): void {
    const old = this.received;
    this.received = fd;
    old?.[Symbol.dispose]();
  }

  private read(): int {
    const n = this.receive();
    const along = this.parcel.take();
    if (along !== null) this.store(along);
    if (n <= 0) return n;
    const most = E.attempt<int>(
      () => (this.keep(n), mostAllocated()),
      () => (this.refuse(), -1),
    );
    while (most >= 0 && (this.isAdvanced ? this.nextClone(most) : this.nextLine(most))) checkpoint();
    if (this.start === this.end && this.incoming.length > MOST_KEPT) this.letGo();
    return n;
  }

  private readOn(toTheEnd: boolean): void {
    let n = this.read();
    while (n > 0 && (toTheEnd || this.end - this.start >= AT_ONCE)) n = this.read();
    if (n <= 0 && n !== AGAIN && n !== -4) this.close();
  }

  ready(events: u32): void {
    if ((events & Ready.ToWrite) !== 0) quietly(() => this.goOn(false));
    const isBroken = this.isBroken;
    if (events !== Ready.ToWrite || isBroken) this.readOn(isBroken || (events & Ready.HungUp) !== 0);
    if (isBroken) this.close();
  }
}

class Channel extends Loose {
  constructor(readonly line: Line) {
    super(channelShape);
  }
}

let channelShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(channelShape, (channelShape = it)), () => E.NO_SHAPE);

function defineChannel(): void {
  const proto = E.newProto(realm.objectProto);
  const act = (name: Atom, body: Own<(line: Line, args: E.Args) => JS>): void =>
    void method(proto, name, 0, (self, args) => (self instanceof Channel ? body(self.line, args) : E.throwType("Not a channel")));
  act("isConnected", line => line.isConnected);
  act("reference", (line, args) => void line.reference(args.at(0) === true));
  act("disconnect", (line, args) => void line.disconnect(args.at(0) === true));
  act("beforeExit", line => void line.beforeExit());
  act("closeAfterExit", line => void line.closeAfterExit());
  act("send", (line, args) => line.send(args.at(0), args.at(1) === true, args.at(2), E.toInt32(args.at(3)), args.at(4), args.at(5)));
  channelShape = E.rootShape(proto);
}

function openChannel(handle: JS, isAdvanced: boolean, owner: JSObject): JS {
  if (channelShape === E.NO_SHAPE) defineChannel();
  const fd = handle instanceof Handle ? handle.waiting.take() : null;
  if (fd === null) return undefined;
  const line = new Line(fd, isAdvanced, owner);
  line.begin();
  return new Channel(line);
}

function bound(address: Address, isForDatagrams: boolean, flags: i32): JS {
  const family = address.family === Family.V6 ? 10 : address.family === Family.V4 ? 2 : 1;
  const fd = sys.socket(family, isForDatagrams ? 0o4002 : 0o4001);
  if (typeof fd === "number") return fd;
  if (family !== 1 && (!isForDatagrams || (flags & 4) !== 0)) sys.setOption(fd, 1, 2, 1);
  if (family === 10) sys.setOption(fd, 41, 26, flags & 1);
  const result = sys.bind(fd, address.bytes);
  const port = family === 1 ? -1 : (Address.local(fd)?.port ?? address.port);
  const number = fd.release();
  if (result < 0) return close(number), result;
  const made = E.newObject();
  made.append("fd", number, P.All);
  made.append("port", port, P.All);
  return made;
}

function bindForCluster(type: JS, host: JS, port: u16, flags: i32): JS {
  const isForDatagrams = typeof type === "string";
  if (type === -1) {
    let made: JS = -22;
    const result = typeof host === "string" ? atPath(host, address => ((made = bound(address, false, 0)), 0)) : 0;
    return result < 0 ? result : made;
  }
  if (typeof host !== "string") {
    const made = bound(Address.parse("::", port)!, isForDatagrams, flags);
    return typeof made === "number" && made !== -98 ? bound(Address.parse("0.0.0.0", port)!, isForDatagrams, flags) : made;
  }
  const family = type === 6 || type === "udp6" ? Family.V6 : Family.V4;
  const address = lookUp(host, port).find(a => a.family === family);
  return address === undefined ? -22 : bound(address, isForDatagrams, flags);
}

function checkForCluster(given: number, wantsDatagrams: boolean): int {
  if ((given | 0) !== given || given < 0) return given < 0 && (given | 0) === given ? -9 : -22;
  const copy = sys.duplicate(given | 0, 1030, 3);
  if (typeof copy === "number") return -22;
  using fd = copy;
  const type = new Uint8Array(4);
  if (sys.getOption(fd, 1, 3, type) < 0 || type[0] !== (wantsDatagrams ? 2 : 1)) return -22;
  if (!wantsDatagrams && Address.remote(fd) !== null) return -22;
  return !wantsDatagrams && Descriptor.isOwned(given | 0) ? -17 : 0;
}

export function exposeChannels(b: JSObject): void {
  expose(b, "openChannel", 3, (self, args) => openChannel(args.at(0), args.at(1) === true, E.toObject(args.at(2))));
  expose(b, "clusterRawBind", 4, (self, args) =>
    bindForCluster(args.at(0), args.at(1), E.toInt32(args.at(2)) & 0xffff, E.toInt32(args.at(3))),
  );
  expose(b, "clusterValidateFd", 2, (self, args) => checkForCluster(E.toNumber(args.at(0)), args.at(1) === true));
  expose(b, "clusterCloseHandle", 1, (self, args) => void close(integer(args.at(0), "fd", -2147483648, 2147483647) | 0));
}
