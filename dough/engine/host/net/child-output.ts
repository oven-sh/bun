"use dough";
// What a child process writes to a pipe
import { sys } from "dough";
import type { Descriptor } from "dough";
import { loop } from "../../../bun/net/poller.ts";
import { Queue } from "../../../bun/net/queue.ts";
import { Gathered } from "../../../bun/sys/gathered.ts";
import { AGAIN } from "../../../bun/sys/disk.ts";
import * as E from "../../index.ts";
import { JSObject, JSPromise, Loose } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Alarm } from "../loop.ts";
import { chunk, Handle } from "../processes.ts";
import { eachGlobal, former } from "../renewal.ts";
import { asStream, streamOf } from "../streams/bodies.ts";
import { ReadableObject, Supply } from "../streams/readable.ts";
import { expose, text } from "../system.ts";
import { BlobObject } from "./blob.ts";
import { alreadyUsed, Failed, Message, Streamed, USED } from "./body.ts";
import { newError, newUint8Array, promiseOf, refuse, systemError } from "./shared.ts";

const AT_ONCE = 65536;
const ENOUGH = 16384;
const LARGE = 131072;
const IN_A_TURN = 32;
const MS_IN_A_TURN = 2;
const HUGE = 1 << 22;
const unread = new Int32Array(1), peeked = new Uint8Array(1);

function countUnread(fd: Descriptor): int {
  return sys.countUnread(fd, 0x541b, unread) < 0 ? 0 : unread[0];
}

/** Of a turn of the loop, so that a writer that stays ahead cannot hold the loop */
class Share {
  private turn = -1;
  private reads = 0;
  private spent: number = 0;
  /** What is left of what was queued when the share was used up, or -1 */
  private owed: int = -1;
  /** One call goes on for as long as the writer adds to the queue. */
  private chases = false;

  renew(anyway: boolean): void {
    if (!anyway && this.turn === loop.turns) return;
    this.turn = loop.turns;
    this.reads = 0;
    this.spent = 0;
    this.owed = -1;
  }

  private get isPaid(): boolean {
    return this.owed === 0 && this.reads > 0;
  }

  /** How much may be read now, or why nothing */
  of(fd: Descriptor, most: int): int {
    if (!this.chases && this.owed < 0 && this.reads < IN_A_TURN && this.spent < MS_IN_A_TURN) return most;
    let queued: int = this.isPaid ? 0 : countUnread(fd);
    if (this.owed < 0) this.owed = queued;
    const seen = queued === 0 ? sys.receive(fd, peeked, 0x42) : 0;
    if (seen < 0 || (seen > 0 && this.isPaid)) return seen < 0 ? seen : AGAIN;
    if (seen > 0) queued = countUnread(fd);
    if (queued >= AT_ONCE) this.chases = false;
    return Math.min(most, queued > 0 ? queued : most, this.owed > 0 ? this.owed : most);
  }

  use(count: int, ms: number): void {
    this.reads++;
    this.spent += ms;
    this.chases ||= ms > MS_IN_A_TURN;
    if (this.owed > 0 && count > 0) this.owed = Math.max(this.owed - count, 0);
  }
}

class Readiness extends Alarm {
  constructor(private readonly of: Output) {
    super();
  }

  ring(): void {
    this.of.readAll(true);
  }
}

class Output extends Supply {
  private readonly kept = new Queue();
  /** In place of that, if all is wanted */
  private readonly gathered = new Gathered();
  private gathers = false;
  private readonly readiness = new Readiness(this);
  private readonly share = new Share();
  private failure: JSObject | null = null;
  private waiter: JSPromise | null = null;
  private isDone = false;
  private isStarted = false;
  private flows = true;
  isTaken = false;

  /** `tooMuch` is called once it has read more than `left`. */
  constructor(
    private readonly handle: Handle,
    private left: number,
    private readonly tooMuch: JS,
  ) {
    super(null);
  }

  private get wantsMore(): boolean {
    return !this.isDone && (!this.isStarted || (this.flows && this.kept.length < ENOUGH && this.gathered.length < HUGE));
  }

  private get hasSome(): boolean {
    return this.kept.length > 0 || this.gathered.length >= (this.isDone ? 1 : HUGE);
  }

  private gather(most: int): int {
    const fd = this.handle.waiting.descriptor();
    return fd === null ? 0 : E.attempt<int>(() => this.gathered.receive(fd, most, chunk), () => -12);
  }

  private receive(): int {
    const fd = this.handle.waiting.descriptor();
    if (fd === null) return 0;
    const most = this.share.of(fd, Math.min(Math.max(this.left, 0) + AT_ONCE, 4 * AT_ONCE) as int), start = performance.now();
    if (most < 0) return most;
    const n = this.gathers ? this.gather(most) : sys.receive(fd, this.kept.room(AT_ONCE).subarray(0, most), 0x40);
    this.share.use(n, performance.now() - start);
    return n;
  }

  /** False if there is nothing now */
  private readOnce(): boolean {
    const n = this.receive();
    if (n === AGAIN) return this.handle.waiting.trouble < 0 && this.fail(systemError(this.handle.waiting.trouble, "epoll_ctl", ""));
    if (n > 0 && !this.gathers) this.kept.wrote(n);
    if (n > 0 && (this.left -= n) < 0) E.call0(this.tooMuch, undefined);
    if (n < 0 || this.kept.hasGap) this.fail(systemError(n < 0 ? n : -12, "recv", ""));
    else if (n === 0 || this.left < 0) this.finish();
    return true;
  }

  readAll(isItsTurn: boolean = false): void {
    const wants = this.wantsMore;
    this.share.renew(isItsTurn || !this.isStarted);
    while (wants && !this.isDone && (!this.isStarted || this.kept.length <= LARGE) && this.readOnce());
    if (this.kept.length === 0) this.kept.clear();
    this.tell();
    this.handle.waiting.once(false, this.wantsMore ? this.readiness : null);
  }

  /** What the child has written comes before its exit. */
  readBeforeExit(): boolean {
    const isDue = this.isStarted && this.wantsMore;
    if (isDue) this.readAll(true);
    return isDue;
  }

  private tell(): void {
    const waiter = this.waiter;
    if (waiter === null || (!this.hasSome && !this.isDone)) return;
    this.waiter = null;
    waiter.resolve(promiseOf(() => this.next()));
  }

  private finish(): void {
    this.isDone = true;
    this.handle.waiting.take()?.[Symbol.dispose]();
  }

  /** False if it is too late */
  fail(e: JSObject): boolean {
    if (this.isDone) return false;
    this.failure = e;
    this.finish();
    return true;
  }

  start(): void {
    this.isStarted = true;
  }

  wantAll(): boolean {
    return (this.gathers = true);
  }

  next(): JS {
    this.isStarted = true;
    if (!this.hasSome && this.wantsMore) this.readAll();
    if (this.hasSome) {
      const some = newUint8Array(this.kept.length > 0 ? this.kept.take() : this.gathered.take());
      this.handle.waiting.once(false, this.wantsMore ? this.readiness : null);
      return some;
    }
    if (this.failure !== null) throw this.failure;
    return this.isDone ? null : (this.waiter ??= E.newPromise());
  }

  cancel(): void {
    this.finish();
    if (this.isTaken) this.kept.clear();
    this.tell();
  }

  reference(yes: boolean): void {
    this.handle.waiting.reference(yes);
  }

  canPause(): boolean {
    return true;
  }

  flow(yes: boolean): void {
    if (!this.isStarted || this.flows === yes) return;
    this.flows = yes;
    this.readAll();
  }

  isOver(): boolean {
    return this.isDone && !this.hasSome && this.failure === null;
  }

  isReadOnce(): boolean {
    return true;
  }

  toStream(): JSObject {
    this.isTaken = true;
    return this.isDone && this.failure === null ? BlobObject.of(this.kept.take()).toStream() : streamOf(this);
  }
}

class OutputObject extends Loose {
  constructor(readonly output: Output) {
    super(outputShape ?? makeShape());
  }
}

let outputShape: E.Shape | null = null;
eachGlobal<E.Shape | null>(it => former(outputShape, (outputShape = it)), () => null);

function makeShape(): E.Shape {
  const proto = E.newProto(E.realm.objectProto);
  const act = (name: Atom, body: Own<(output: Output, given: JS) => JS>): void =>
    expose(proto, name, 0, (self, args) => (self instanceof OutputObject ? body(self.output, args.at(0)) : refuse("Not an output")));
  /** Once it has been taken, it is for the stream to say. */
  const unlessTaken = (name: Atom, body: Own<(output: Output, given: JS) => JS>): void =>
    act(name, (output, given) => (output.isTaken ? false : body(output, given)));
  act("toStream", output => output.toStream());
  act("readBeforeExit", output => output.readBeforeExit());
  unlessTaken("resume", output => void output.readAll());
  unlessTaken("close", output => void output.cancel());
  unlessTaken("reference", (output, yes) => void output.reference(yes === true));
  unlessTaken("fail", output => output.fail(systemError(-9, "read", "")));
  return (outputShape = E.rootShape(proto));
}

/** A blob, unless it has to be read as a stream. Then it is that, if `wantsStream`. */
function inputFrom(message: Message, wantsStream: boolean): JS {
  if (message.body === USED) throw alreadyUsed("Body already used");
  const blob = message.takeInMemory();
  if (message.body instanceof Failed) throw message.body.reason;
  return blob ?? (wantsStream ? message.toStream() : undefined);
}

class Bare extends Message {
  print(): void {}
}

function blobOfStream(stream: ReadableObject): JS {
  const message = new Bare(E.NO_SHAPE);
  message.body = new Streamed(stream);
  return message.takeInMemory() ?? undefined;
}

export function exposeChildOutputs(into: JSObject): void {
  expose(into, "inputFrom", 2, (self, args) => {
    const v = args.at(0);
    return v instanceof Message ? inputFrom(v, args.at(1) === true) : v instanceof ReadableObject ? blobOfStream(v) : undefined;
  });
  expose(into, "asStream", 1, (self, args) => asStream(E.toObject(args.at(0))) ?? undefined);
  expose(into, "systemError", 3, (self, args) => systemError(E.toInt32(args.at(0)), text(args.at(1), "call"), text(args.at(2), "path")));
  expose(into, "isUnusable", 1, (self, args) => (v => v instanceof ReadableObject && v.isUnusable)(args.at(0)));
  expose(into, "cancelOnDrain", 1, (self, args) => {
    const v = args.at(0), body = v instanceof ReadableObject ? new Streamed(v).feed(true) : null;
    if (body === null) throw newError("expected a ByteStream-backed ReadableStream");
    return void body.cancelOnDrain();
  });
  expose(into, "newChildOutput", 3, (self, args) => {
    const [handle, most] = [args.at(0), args.at(1)];
    if (!(handle instanceof Handle)) refuse("Not a handle");
    return new OutputObject(new Output(handle, typeof most === "number" ? most : Infinity, args.at(2)));
  });
}
