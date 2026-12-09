"use dough";
// What MessagePort, BroadcastChannel and Worker are made of.
import { alsoShared, atOnce, Broadcast, channel, expectIsolates, isCrowded, isolate, isShared, makePattern, processorsAtHand, stamp, swapWordOfAll, weak, wordOfAll } from "dough";
import { isMainThread } from "node:worker_threads";
import type { Port } from "dough";
import { hangBell, whenItRings } from "../../bun/net/bell.ts";
import { atThisPoint, betweenTasks, claim, KeepAlive, loop, openFor, Possession, post, Task } from "../../bun/net/poller.ts";
import { hasWaiters, settleWaiters } from "../builtins/atomics.ts";
import * as E from "../index.ts";
import { eachGlobal, former, withGlobal } from "./renewal.ts";
import { Args, JSObject, Loose, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { Opaque } from "../wasm/index.ts";
import { expectAllTransferable, expectCloneable, isUntransferable, mark, objectsIn, refuse } from "../web/clone.ts";
import { packetOf, Packing, Unpacking } from "../web/packet.ts";
import type { Packet } from "../web/packet.ts";
import { Reader, Writer } from "../web/wire.ts";
import { afterYield, Alarm, checkpoint, enter, later, leave, mayBeHeardOf, stage } from "./loop.ts";
import { succeeded } from "./processes.ts";
import { expose, misplaced, whenCollected } from "./system.ts";
import workerModule from "./worker.ts" with { type: "file" };

type End = Port<Packet, Packet>;

export const workers = { start: (): End => isolate(workerModule), makePattern: (): boolean => makePattern(workerModule), started: 0, haveEnded: false, haveJustEnded: false };

export class Holder {
  constructor(private end: End | null) {}

  view(): View<End> | null {
    return this.end;
  }

  take(): End | null {
    const end = this.end;
    this.end = null;
    return end;
  }
}

/** Threads that wait for their orders */
const spares: Holder[] = [];
let lastAsked: number = 0;
let dismissal: Dismissal | null = null;
let processors = 0;
/** In milliseconds */
const KEPT_READY = 300;
/** See engine/wasm/commons.ts */
const LAST_NUMBER = 1038;

export function dismissSpare(): void {
  for (const it of spares.splice(0)) it.view()?.terminate(), it.take()?.close();
  dismissal?.silence();
  dismissal = null;
}
withGlobal(dismissSpare);

export const countSpares = (): int => spares.length;

class Dismissal extends Alarm {
  ring(): void {
    dismissSpare();
  }
}

/** Where they come and go, the next one gets ready meanwhile, and one more if that takes longer than the last one has lived. */
function nextWorker(): Holder {
  if (workers.started === 2) expectIsolates();
  if (spares.some(it => it.view()?.hasNews === true)) dismissSpare();
  const it = spares.shift() ?? new Holder(workers.start()), now = performance.now(), isBrisk = workers.haveJustEnded && now - lastAsked < 2;
  lastAsked = now;
  workers.haveJustEnded = false;
  dismissal?.silence();
  if (workers.haveEnded && mayHaveSpares()) keepReady(isBrisk && processors >= 4 ? 2 : 1);
  return it;
}

const mayHaveSpares = (): boolean => isMainThread && (processors ||= processorsAtHand()) >= 2;

function keepReady(count: int): void {
  while (spares.length < count) spares.push(new Holder(workers.start()));
  const context = E.asyncContext.current;
  E.asyncContext.current = undefined;
  const it = (dismissal = new Dismissal());
  it.keepsHouse = true;
  openFor(null, () => it.set(KEPT_READY));
  E.asyncContext.current = context;
}

function closeWhenCollected(line: Line, holder: Holder): void {
  whenCollected(line, () => holder.take()?.close());
}

let listening = new Set<Source>();
withGlobal(() => void (listening = new Set<Source>([...listening])));
const MOST_AT_ONCE = 1024;

/** It does not keep its source alive. */
class Claim extends Possession {
  readonly source: Weak<Source> = weak<Source>(1);

  abandon(): void {
    this.source[0]?.abandon();
  }
}

function claimed(source: Source): Source {
  const claim = source.claim;
  if (claim.ownedBy === null) return source;
  claim.source[0] = source;
  claim.enlist();
  whenCollected(source, () => claim.delist());
  return source;
}

const isBefore = (a: u32, b: u32): boolean => ((a - b) | 0) < 0;

/** A heap of those that are due, so that news are told in the order in which they were sent */
const due: Source[] = [];

function lineUp(it: Source): void {
  let at = due.push(it) - 1;
  for (; at > 0 && isBefore(it.turn, due[(at - 1) >> 1].turn); at = (at - 1) >> 1) due[at] = due[(at - 1) >> 1];
  due[at] = it;
}

function putFirst(it: Source): void {
  let at = 0;
  for (let child = 1; child < due.length; child = 2 * at + 1) {
    if (child + 1 < due.length && isBefore(due[child + 1].turn, due[child].turn)) child++;
    if (!isBefore(due[child].turn, it.turn)) break;
    due[at] = due[child];
    at = child;
  }
  due[at] = it;
}

function takeFirst(): Source {
  const first = due[0];
  const last = due.pop()!;
  if (due.length > 0) putFirst(last);
  return first;
}

const isBehindOthers = (since: u32): boolean => due.length > 0 && isBefore(due[0].turn, since);

abstract class Source extends Loose {
  /** A `stamp`. What comes while it waits is later than that. */
  turn: u32 = 0;
  readonly claim = new Claim();
  private readonly keep = new KeepAlive();
  /** It is called until it returns false. */
  protected listener: JS = undefined;
  /** In its place */
  private loosened: Weak<JSObject> | null = null;
  waitsForEnd = false;
  /** It settles nothing that the program waits for, unless it is referenced. */
  keepsHouse = false;
  private isDue = false;
  /** It has told all that it may at once, and is due again already. */
  private isSpent = false;

  constructor() {
    super(realm.objectShape);
  }

  abstract take(): Packet | null;
  abstract expect(): void;
  abstract hasNews(): boolean;
  /** If it has news */
  abstract since(): u32;
  abstract close(): void;
  /** What is next does not go with what has just been told, and others have older news. */
  protected abstract givesWay(isFirst: boolean, until: u32): boolean;

  /** What comes from now on must not be told before it has been asked whether that gives way. */
  protected isThrough(): boolean {
    return false;
  }

  /** What came while the thread looked round may have overtaken news for those that it had passed. */
  lookAgain(): void {
    if (this.hasNews() && !isBefore(this.since(), lookedAt)) look(this);
  }

  /** There is no more to come, so all that is left is told when it is time for the end. */
  protected endsAt(): int {
    return -1;
  }

  abandon(): void {
    this.close();
  }

  reference(yes: boolean): void {
    this.keep.set(yes);
  }

  listen(listener: JS): void {
    this.listener = listener;
    this.loosened = null;
    if (listener === undefined) return void listening.delete(this);
    listening.add(this);
    expectNews();
    if (!this.isDue) post(this.dueAt(stamp()), null);
  }

  wake(): void {
    if (!this.isDue && (this.listener !== undefined || this.loosened !== null)) post(this.dueAt(this.hasNews() ? this.since() : stamp()), null);
  }

  dueAt(turn: u32): Turn {
    this.isDue = true;
    this.turn = turn;
    lineUp(this);
    return new Turn(turn);
  }

  /** From a turn, which goes on with all that is due by `until` */
  stepBack(until: u32): void {
    const turn = this.dueAt(this.since());
    if (isBefore(until, this.turn)) post(turn, null);
  }

  /** All that there is to tell is the end, and only if somebody can still find out. */
  loosen(): void {
    const listener = this.listener;
    if (this.waitsForEnd || !(listener instanceof JSObject)) return;
    const cell = weak<JSObject>(1);
    cell[0] = listener;
    this.listener = undefined;
    this.loosened = cell;
  }

  private goesOn(): boolean {
    enter();
    const isSo = E.attempt(
      () => this.listener !== undefined && E.call0(this.listener, undefined) !== false,
      thrown => (E.host.report(thrown), true),
    );
    leave();
    return isSo;
  }

  deliver(until: u32): void {
    if (this.isSpent) return this.rest();
    this.isDue = false;
    if (this.loosened !== null && (this.listener = this.loosened[0] ?? undefined) === undefined) {
      listening.delete(this);
      return this.reference(false);
    }
    this.expect();
    if (this.hasNews()) this.tell(until);
    if (this.loosened !== null) this.listener = undefined;
  }

  private tell(until: u32): void {
    const context = loop.owners === null ? undefined : E.asyncContext.current;
    const most = this.endsAt() === this.turn ? 2147483647 : MOST_AT_ONCE;
    for (let i = 0; i < most; i++) {
      if (this.isThrough()) return;
      if (this.givesWay(i === 0, until)) return this.isDue ? undefined : this.stepBack(until);
      E.asyncContext.current = context;
      if (!this.goesOn()) return;
      checkpoint();
    }
    if (this.listener === undefined) return;
    if (this.isDue) this.isSpent = true;
    else this.rest();
  }

  private rest(): void {
    const end = this.endsAt();
    this.isSpent = false;
    this.isDue = true;
    afterYield(new Resumption(this, end < 0 ? stamp() : end >>> 0), null);
  }
}

class Resumption extends Task {
  constructor(
    private readonly of: Source,
    private readonly turn: u32,
  ) {
    super();
  }

  run(): void {
    const turn = this.of.dueAt(this.turn);
    turn.broughtIn();
    turn.run();
  }
}

/** For all who are due when it is brought in. A turn of the loop within a turn does not get at the tasks of the others. */
class Turn extends Task {
  constructor(private until: u32) {
    super();
  }

  broughtIn(): void {
    this.until = stamp();
  }

  run(): void {
    for (; this.isTime(); betweenTasks()) {
      const first = takeFirst();
      const owner = first.claim.ownedBy;
      first.lookAgain();
      if (first.hasNews() && (isBefore(this.until, first.since()) || isBehindOthers(first.since()))) first.stepBack(this.until);
      else if (owner === null) first.deliver(this.until);
      else atThisPoint(new Delivery(first, this.until), owner);
      if (!this.isTime()) return;
    }
  }

  private isTime(): boolean {
    return due.length > 0 && !isBefore(this.until, due[0].turn);
  }
}

class Delivery extends Task {
  constructor(
    private readonly to: Source,
    private readonly until: u32,
  ) {
    super();
  }

  run(): void {
    this.to.deliver(this.until);
  }
}

class Line extends Source {
  /** The other end, if it is here too. It needs no bell. */
  near: Line | null = null;
  isToWorker = false;
  /** Nobody has closed the other end: it has been collected. */
  isDropped = false;
  private isLeftHere = false;
  /** 0 is for messages. They go together. */
  private lastKind: int = 0;
  private lookedFor: int = -1;

  /** One for a port is closed with that: the other end keeps it alive. */
  constructor(
    private readonly holder: Holder,
    isForPort: boolean,
  ) {
    super();
    if (!isForPort) closeWhenCollected(this, holder);
  }

  send(packet: Own<Packet>): boolean {
    const isSent = this.holder.view()?.send(packet) === true;
    this.near?.wake();
    return isSent;
  }

  take(): Packet | null {
    const packet = this.holder.view()?.poll() ?? null;
    if (packet !== null) this.lastKind = packet.kind;
    return packet;
  }

  since(): u32 {
    return this.holder.view()?.since ?? 0;
  }

  protected endsAt(): int {
    const end = this.holder.view();
    return end?.isLeft === true ? end.leftAt : -1;
  }

  protected isThrough(): boolean {
    return this.isToWorker && !this.hasNews();
  }

  lookAgain(): void {
    if (this.near === null && !this.isLeftHere) super.lookAgain();
  }

  protected givesWay(_: boolean, until: u32): boolean {
    if (!this.isToWorker) {
      if (!this.isOver() || !this.hasNews()) return false;
      this.lookAgain();
      return isBefore(until, this.since()) || isBehindOthers(this.since());
    }
    if ((this.lastKind === 0 && !this.isOver()) || this.lookedFor === this.since()) return false;
    this.lookedFor = this.since();
    look(this);
    return isBehindOthers(this.since());
  }

  expect(): void {
    if (this.near === null) this.holder.view()?.expect();
  }

  isClosed(): boolean {
    return this.holder.view() === null;
  }

  receive(): Packet | null {
    return this.holder.view()?.receive() ?? null;
  }

  isOver(): boolean {
    return this.holder.view()?.isOver !== false;
  }

  isLeft(): boolean {
    return this.holder.view()?.isLeft !== false;
  }

  hasNews(): boolean {
    return this.holder.view()?.hasNews === true;
  }

  terminate(): void {
    workers.haveEnded = workers.haveJustEnded = true;
    this.holder.view()?.terminate();
  }

  abandon(): void {
    if (this.isToWorker) this.terminate();
    this.close();
  }

  /** Nothing can be done with it afterwards. */
  release(): End | null {
    const near = this.near;
    this.listen(undefined);
    this.reference(false);
    this.near = null;
    if (near !== null) near.near = null;
    near?.wake();
    return this.holder.take();
  }

  drop(): void {
    if (this.near !== null) this.near.isDropped = true;
    this.close();
  }

  close(): void {
    const near = this.near;
    if (this.isToWorker) workers.haveEnded = workers.haveJustEnded = true;
    if (near !== null) near.isLeftHere = true;
    this.release()?.close();
    if (near?.isOver() === true) near.loosen();
  }
}

function copyOf(p: Packet): Packet {
  const buffers = p.buffers.map(bytes => (isShared(bytes) ? alsoShared(bytes) : bytes.slice()));
  return { kind: p.kind, ops: p.ops.slice(), numbers: p.numbers.slice(), texts: p.texts.slice(), buffers, tickets: [] };
}

class Station extends Source {
  constructor(private channel: Broadcast<Packet> | null) {
    super();
  }

  send(packet: Packet): void {
    this.channel?.send(() => copyOf(packet));
  }

  take(): Packet | null {
    return this.channel?.poll() ?? null;
  }

  expect(): void {
    this.channel?.expect();
  }

  hasNews(): boolean {
    return this.channel?.hasNews === true;
  }

  since(): u32 {
    return this.channel?.since ?? 0;
  }

  protected givesWay(isFirst: boolean): boolean {
    return !isFirst && this.hasNews() && isBehindOthers(this.since());
  }

  close(): void {
    this.listen(undefined);
    this.reference(false);
    const channel = this.channel;
    this.channel = null;
    channel?.close();
  }
}

/** What this thread has to tell itself, in turn with the messages */
class Notice extends Source {
  private readonly madeAt = stamp();

  constructor(tell: JS) {
    super();
    this.listener = tell;
    post(this.dueAt(this.madeAt), null);
  }

  take(): Packet | null {
    return null;
  }

  expect(): void {}

  lookAgain(): void {}

  hasNews(): boolean {
    return true;
  }

  since(): u32 {
    return this.madeAt;
  }

  protected givesWay(): boolean {
    return false;
  }

  protected endsAt(): int {
    return this.madeAt;
  }

  close(): void {}
}

/** What was sent before that `stamp` has been seen. */
let lookedAt: u32 = 0;

function look(asking: Source | null): void {
  lookedAt = stamp();
  for (const source of listening) {
    source.expect();
    if (source !== asking && source.hasNews()) source.wake();
  }
}

class Looking extends Task {
  run(): void {
    settleWaiters();
    look(null);
  }
}
const looking = new Looking();

function expectNews(): void {
  succeeded(whenItRings(looking), "eventfd");
}

export function isListening(): boolean {
  return listening.size > 0;
}

mayBeHeardOf.push(() => [...listening].some(it => !it.keepsHouse), hasWaiters);

export function awaitNotice(timeout: number): void {
  expectNews();
  if (timeout < Infinity) later(timeout, () => void settleWaiters());
}

const asLine = (v: JS): Line => (v instanceof Line ? v : misplaced());
const lineAt = (args: Args, i: u32): Line => asLine(args.at(i));

function sourceAt(args: Args, i: u32): Source {
  const source = args.at(i);
  return source instanceof Source ? source : misplaced();
}

function listAt(args: Args, i: u32): JS[] {
  return E.listFrom(args.at(i));
}

let messageShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(messageShape, (messageShape = it)), () => E.NO_SHAPE);

function openedAlone(packet: Own<Packet>, revive: JS, noPorts: JS): JS {
  if (messageShape === E.NO_SHAPE) messageShape = E.rootShape(null).with("kind", E.P.All).with("ports", E.P.All).with("data", E.P.All);
  const message = new E.PlainObject(messageShape, 4);
  message.slots[0] = packet.kind;
  message.slots[1] = noPorts;
  const rest = new Unread(packet);
  const data = E.attempt<JS>(
    () => new Unpacking(rest.take(), revive).next(),
    thrown => {
      if (E.ending.isOn) throw thrown;
      return void message.append("error", thrown, E.P.All);
    },
  );
  message.slots[2] = data;
  return message;
}

/** The message, or else the kind, the lines, and a function that gives the value. What the sender has notified before comes first. */
function opened(packet: Own<Packet | null>, revive: JS, noPorts: JS): JS {
  if (packet === null) return undefined;
  if (hasWaiters()) settleWaiters();
  if (packet.tickets.length === 0) return openedAlone(packet, revive, noPorts);
  const lines: JS[] = [];
  for (let t = packet.tickets.shift(); t !== undefined; t = packet.tickets.shift()) lines.push(claimed(new Line(new Holder(t.port()), true)));
  const kind = packet.kind;
  const rest = new Unread(packet);
  return E.arrayOf([kind, E.arrayOf(lines), E.newNative("", 1, (self, args) => new Unpacking(rest.take(), args.at(0)).next())]);
}

class Unread {
  constructor(private packet: Packet | null) {}

  take(): Packet {
    const packet = this.packet;
    this.packet = null;
    return packet!;
  }
}

export const parent = { line: undefined as JS };

export function setParent(end: Holder): void {
  parent.line = new Line(end, false);
  stage.isInWorker = true;
}

function needRoom(): void {
  if (isCrowded()) E.throwRange("Out of memory");
}

/** For what is open as far as only the host's scripts know */
class Closer extends Loose {
  constructor(public close: JS) {
    super(E.rootShape(null));
  }

  run(): void {
    if (this.close !== undefined) E.call0(this.close, undefined);
  }
}

class Hold extends Loose {
  readonly keep = new KeepAlive();
  readonly claim: Possession | null;
  private readonly closer: Closer;

  constructor(close: JS) {
    super(realm.objectShape);
    const closer = (this.closer = new Closer(close));
    this.claim = claim(() => void E.call0(close, undefined));
    const from = E.runningSite()?.fn.realm ?? realm;
    if (from !== realm && from.modules !== null) whenCollected(from.global, () => closer.run());
  }

  letGo(): void {
    this.closer.close = undefined;
    this.keep.set(false);
    this.claim?.delist();
  }
}

function holdAt(args: Args): Hold {
  const hold = args.at(0);
  return hold instanceof Hold ? hold : misplaced();
}

export function exposeLines(binding: JSObject): void {
  expose(binding, "hangBell", 0, () => void (isMainThread && hangBell()));
  expose(binding, "newLines", 0, () => {
    needRoom();
    const [first, second] = channel<Packet, Packet>();
    const [a, b] = [new Holder(first), new Holder(second)].map(holder => new Line(holder, true));
    a.near = b;
    b.near = a;
    return E.arrayOf([claimed(a), claimed(b)]);
  });
  /** It gets ready while its orders are written. */
  expose(binding, "expectWorker", 0, () => {
    if (spares.length > 0 || isCrowded() || !isMainThread) return undefined;
    hangBell();
    return void keepReady(1);
  });
  expose(binding, "numberForWorker", 0, () => {
    let last = wordOfAll(LAST_NUMBER);
    while (!swapWordOfAll(LAST_NUMBER, last, (last + 1) >>> 0)) last = wordOfAll(LAST_NUMBER);
    return last + 1;
  });
  expose(binding, "startWorker", 0, () => {
    needRoom();
    hangBell();
    workers.started++;
    const line = new Line(nextWorker(), false);
    line.isToWorker = true;
    return claimed(line);
  });
  /** The line, the kind, the value, the buffers and the lines that go with it, and what describes the objects of the host. */
  expose(binding, "send", 6, (self, args) => {
    needRoom();
    const packing = new Packing(listAt(args, 3), args.at(5));
    packing.add(args.at(2));
    const lines = listAt(args, 4).map(asLine);
    if (lines.some(line => line.isClosed())) refuse("MessagePort in transfer list is already detached");
    const packet = packing.finish(E.toInt32(args.at(1)) & 255);
    const from = args.at(0);
    const isLost = !(from instanceof Line) || from.isClosed() || from.isLeft() || lines.some(line => line === from.near);
    for (const line of lines) {
      if (isLost) line.close();
      const end = line.release();
      if (end !== null) packet.tickets.push(end.ticket());
    }
    return from instanceof Line ? from.send(packet) : from instanceof Station ? void from.send(packet) : false;
  });
  expose(binding, "sendText", 3, (self, args) => {
    needRoom();
    const from = args.at(0);
    const packet = packetOf(E.toInt32(args.at(1)) & 255, E.toStr(args.at(2)));
    return from instanceof Line ? from.send(packet) : from instanceof Station ? void from.send(packet) : false;
  });
  expose(binding, "serialize", 3, (self, args) => {
    const writer = new Writer(args.at(1));
    writer.add(args.at(0));
    const block = E.blockOf(writer.finish());
    block.isShared = args.at(2) === true;
    return block.isShared ? E.newBuffer(block) : E.newBytes(block);
  });
  expose(binding, "deserialize", 2, (self, args) => {
    const data = args.at(0);
    return data instanceof E.TypedArray ? new Reader(data, args.at(1)).value() : misplaced();
  });
  expose(binding, "newStation", 1, (self, args) => (needRoom(), new Station(new Broadcast<Packet>(E.toStr(args.at(0))))));
  expose(binding, "newInbox", 1, (self, args) => {
    needRoom();
    return new Line(new Holder(new Broadcast<Packet>(E.toStr(args.at(0))).ticket().port()), true);
  });
  expose(binding, "take", 4, (self, args) => opened(args.at(1) === true ? lineAt(args, 0).receive() : sourceAt(args, 0).take(), args.at(2), args.at(3)));
  expose(binding, "listen", 4, (self, args) => {
    sourceAt(args, 0).waitsForEnd = args.at(2) === true;
    sourceAt(args, 0).listen(args.at(1));
    if (args.at(3) === true) sourceAt(args, 0).loosen();
    return undefined;
  });
  expose(binding, "closeWith", 2, (self, args) => {
    const line = lineAt(args, 0);
    return void whenCollected(E.toObject(args.at(1)), () => line.drop());
  });
  expose(binding, "post", 1, (self, args) => void new Notice(args.at(0)));
  expose(binding, "keepHouse", 1, (self, args) => void (sourceAt(args, 0).keepsHouse = true));
  expose(binding, "areEnds", 2, (self, args) => lineAt(args, 1).near === args.at(0));
  expose(binding, "isLeft", 1, (self, args) => lineAt(args, 0).isLeft());
  expose(binding, "isClosedOverThere", 1, (self, args) => lineAt(args, 0).isLeft() && !lineAt(args, 0).isDropped);
  expose(binding, "isOver", 1, (self, args) => lineAt(args, 0).isOver());
  expose(binding, "referenceLine", 2, (self, args) => void lineAt(args, 0).reference(args.at(1) === true));
  expose(binding, "atOnce", 1, (self, args) => atOnce(() => E.call0(args.at(0), undefined)));
  expose(binding, "newHold", 1, (self, args) => new Hold(args.at(0)));
  expose(binding, "keepAlive", 2, (self, args) => void holdAt(args).keep.set(args.at(1) === true));
  expose(binding, "isForsaken", 1, (self, args) => holdAt(args).claim?.isForsaken === true);
  expose(binding, "letGo", 1, (self, args) => void holdAt(args).letGo());
  expose(binding, "closeLine", 1, (self, args) => void sourceAt(args, 0).close());
  expose(binding, "terminate", 1, (self, args) => void lineAt(args, 0).terminate());
  expose(binding, "mark", 2, (self, args) => {
    const o = args.at(0);
    return o instanceof JSObject && !(o instanceof Opaque) ? void mark(o, args.at(1) === true) : undefined;
  });
  expose(binding, "expectCloneable", 1, (self, args) => void expectCloneable(E.toObject(args.at(0))));
  expose(binding, "objectsIn", 3, (self, args) => E.arrayOf(objectsIn(args.at(0), E.toStr(args.at(1)), args.at(2) === true)));
  expose(binding, "expectAllTransferable", 1, (self, args) => void expectAllTransferable(listAt(args, 0)));
  expose(binding, "isUntransferable", 1, (self, args) => {
    const o = args.at(0);
    return o instanceof JSObject && isUntransferable(o);
  });
  binding.append("parentLine", parent.line, E.P.All);
}
