"use dough";
// What cannot keep anybody waiting is done at once, and the rest by other threads.
import { Filling, hasRoomFor, setToSend } from "dough";
import * as sys from "../../bun/sys/calls.ts";
import { watchesNothingUrgent } from "../../bun/net/bell.ts";
import { soon, Task } from "../../bun/net/poller.ts";
import * as Disk from "../../bun/sys/disk.ts";
import { callOff, describeAtOnce, errand, files, isDoubtful, LARGE, Op, openOrCloseAtOnce, readAtOnce, WANTS_ROOM } from "../../bun/sys/errands.ts";
import type { Errand } from "../../bun/sys/errands.ts";
import { Client, compute, isInUse, isQuiet, report, runBriefly, runElsewhere, runHere, runLast } from "../../bun/sys/pool.ts";
import * as E from "../index.ts";
import { JSPromise } from "../index.ts";
import type { JS } from "../index.ts";
import { isListening } from "./lines.ts";
import { enter, hasTimers, leave } from "./loop.ts";
import { copyForThread, reportValue } from "./net/shared.ts";
import { bytesOf } from "./system.ts";
import { nodeAbortError } from "./validators.ts";
import type { SignalObject } from "./web/signals.ts";
import { COPIED, roomFor } from "../../bun/sys/rooms.ts";

export type Finish = (e: Own<Errand>) => JS;

/** How many errands have been started in this turn. From so many on, other threads help. */
let burst = 0;
/** What long ones have added to that */
let added = 0;
/** How many the last turn has started that had any. Who has asked for many at once is going to do so again. */
let before = 0;
const MANY = 8;
const WORTH_A_ROOM = 4096;
const WORTH_A_TRIP = 1 << 18;

class Pause extends Task {
  run(): void {
    before = burst - added;
    burst = added = 0;
  }

  dropped(): void {
    burst = added = 0;
  }
}
const pause = new Pause();

export function isFirstInTurn(): boolean {
  return burst === 0;
}

export function isLikelyAlone(): boolean {
  return burst === 0 && before <= 1;
}

export function isOneOfMany(): boolean {
  if (burst === 0) soon(pause);
  return Math.max(++burst, before) > MANY;
}

/** What is long counts several times, and is not for a thread that has more to do. */
export function readsAtOnce(e: Errand): boolean {
  const waits = mayWait(), isDone = readAtOnce(e, waits, waits && burst <= 1 ? LARGE : WORTH_A_TRIP);
  if (isDone) (burst += e.bytes.length >> 16), (added += e.bytes.length >> 16);
  return isDone;
}

/** To go by the last file */
export function isLikelyBrief(): boolean {
  return files.usual < WORTH_A_TRIP;
}

/** `to` is a promise or a function, which gets `also` after the value. */
export class Awaiting extends Client {
  readonly pinned: E.Block[] = [];
  private readonly context: JS = E.asyncContext.current;

  constructor(
    private readonly to: JS,
    private readonly finish: Finish,
    private readonly also: JS = undefined,
    private readonly signal: SignalObject | null = null,
  ) {
    super();
  }

  private outcome(): JS {
    const value = this.finish(this.take()!);
    if (this.signal?.isAborted === true) throw nodeAbortError(this.signal.reason);
    return value;
  }

  private tell(value: JS, hasFailed: boolean): void {
    const { to, also } = this;
    E.asyncContext.current = this.context;
    if (to instanceof JSPromise) hasFailed ? to.reject(value) : to.resolve(value);
    else if (also !== undefined) E.call3(to, undefined, hasFailed ? value : null, hasFailed ? 0 : value, also);
    else if (hasFailed) E.call1(to, undefined, value);
    else E.call2(to, undefined, null, value);
  }

  done(e: Own<Errand>): void {
    if (e.tries && e.op !== Op.ReadPart) {
      e.tries = false;
      return runElsewhere(e, this);
    }
    if (e.result === WANTS_ROOM && e.count <= e.most && hasRoomFor(e.count)) {
      e.room = new Filling(e.count);
      return runElsewhere(e, this);
    }
    if (e.result === WANTS_ROOM) e.result = -12;
    this.errand = e;
    for (const block of this.pinned) block.pins--;
    let hasFailed = false;
    enter();
    const value = E.attempt<JS>(
      () => this.outcome(),
      thrown => ((hasFailed = true), thrown),
    );
    E.attempt(
      () => this.tell(value, hasFailed),
      thrown => reportValue(thrown),
    );
    leave();
  }
}

/** The other thread collects according to the size of the whole. */
function isWorthShowing(v: JS, length: int): v is E.BufferView | E.BufferObject {
  if (length < WORTH_A_ROOM || !(v instanceof E.BufferView || v instanceof E.BufferObject)) return false;
  return length >= WORTH_A_TRIP || length * 16 >= v.block.byteLength;
}

export function copyInto(e: Errand, part: Uint8Array): void {
  if (part.length < WORTH_A_ROOM) return void (e.bytes = copyForThread(part));
  e.bytes = roomFor(Math.max(E.byteCount((e.to = part.length)), COPIED + 1));
  setToSend(e.bytes, part);
}

/** What is sent once is better copied: it is slow to write where another processor has read, as the next owner of the memory will. */
function wasSent(block: E.Block): boolean {
  const was = block.wasSent;
  block.wasSent = true;
  return was;
}

/** The bytes of `v` from `from` on, which is pinned until the errand is done */
export function hand(e: Errand, v: JS, from: int, length: int): void {
  e.shown = isWorthShowing(v, length) && (length >= WORTH_A_TRIP || wasSent(v.block)) ? v.block.show() : null;
  if (e.shown === null) return copyInto(e, bytesOf(v, "data").subarray(from, from + length));
  e.from = from + (v instanceof E.BufferView ? v.offset : 0);
  e.to = e.from + length;
}

/** To be filled */
export function lend(e: Errand, v: JS, from: int): void {
  e.shown = isWorthShowing(v, e.count) && v.block.staysIfPinned() ? v.block.show() : null;
  e.into = from + (v instanceof E.BufferView ? v.offset : 0);
}

function expectsOnlyErrands(): boolean {
  return watchesNothingUrgent() && !hasTimers() && !isListening();
}

/** Nothing else can happen in the meantime. */
export function mayWait(): boolean {
  return isQuiet() && expectsOnlyErrands();
}

let putOff = 0;

/** What is hardly worth another thread waits for the end of the turn. The last one is for this thread, if it has nothing else to do. */
export abstract class PutOff extends Task {
  constructor() {
    super();
    putOff++;
  }

  abstract catchUp(isForHere: boolean): void;

  run(): void {
    const isForHere = --putOff === 0 && expectsOnlyErrands();
    E.attempt<void>(
      () => this.catchUp(isForHere),
      thrown => E.host.report(thrown),
    );
  }

  dropped(): void {
    putOff--;
  }
}

function sendAway(e: Own<Errand>, client: Client): void {
  if (e.op === Op.Labour) compute(e, client);
  else if (e.op === Op.List) runBriefly(e, client);
  else runElsewhere(e, client);
}

class Held extends PutOff {
  constructor(private readonly client: Client) {
    super();
  }

  catchUp(isForHere: boolean): void {
    const e = this.client.take();
    if (e === null) return;
    if (isForHere) runHere(e, this.client);
    else sendAway(e, this.client);
  }

  dropped(): void {
    super.dropped();
    callOff(this.client.take());
  }
}

/** Only what leaves nothing behind but its result */
function hold(e: Own<Errand>, client: Client): void {
  client.errand = e;
  soon(new Held(client));
}

export function runWhereItPays(e: Own<Errand>, client: Client): void {
  if (mayWait()) hold(e, client);
  else sendAway(e, client);
}

export const enum Manner {
  /** It has been done. */
  Done,
  /** It is short, and waits for nothing but a disk. */
  Briefly,
  /** To a path, which may be that of a pipe */
  AtPath,
  Reading,
  Describing,
  Writing,
  Elsewhere,
}

function isShort(e: Errand): boolean {
  return e.bytes.length < LARGE && e.to - e.from < LARGE && !e.asText && !e.flushes;
}

function isBrief(e: Errand, manner: Manner): boolean {
  if (manner !== Manner.AtPath) return (manner === Manner.Briefly || manner === Manner.Describing) && mayWait();
  return isShort(e) && !e.isInBytes && mayWait() && Disk.regularSizeAt(e.path, true) !== Disk.AGAIN;
}

function isDone(e: Errand, manner: Manner): boolean {
  if (e.isInBytes) return false;
  if (e.op === Op.Open || e.op === Op.Close) return openOrCloseAtOnce(e);
  return manner === Manner.Reading ? readsAtOnce(e) : manner === Manner.Describing && describeAtOnce(e);
}

function mayLineUp(e: Errand, manner: Manner): boolean {
  if (manner === Manner.AtPath) return !isQuiet() && isShort(e) && !e.isInBytes && Disk.regularSizeAt(e.path, false) !== Disk.AGAIN;
  if (manner === Manner.Writing) return e.count < WORTH_A_TRIP && Disk.writesBriefly(e.fd);
  return manner === Manner.Describing || (manner === Manner.Briefly && e.op > Op.WriteFile && e.op !== Op.Read && e.op !== Op.Write);
}

export function start(e: Own<Errand>, manner: Manner, client: Client): void {
  const shares = isOneOfMany();
  if (manner === Manner.Done) return report(e, client);
  if (e.op === Op.Close && isInUse(e.fd) && isRegular(e.fd)) return runLast(e, client);
  const follows = Math.max(burst, before) > 1 && manner === Manner.AtPath && isShort(e) && (shares || !mayWait());
  const adds = manner === Manner.Writing && e.count < WORTH_A_TRIP && !isDoubtful(e.fd);
  e.tries = follows || adds || (shares && ((manner === Manner.Reading && isLikelyBrief()) || e.op === Op.Copy));
  if (e.tries || (shares && mayLineUp(e, manner))) runBriefly(e, client, true);
  else if (isBrief(e, manner)) runHere(e, client);
  else if (isDone(e, manner)) report(e, client);
  else if (mayLineUp(e, manner)) runBriefly(e, client);
  else runElsewhere(e, client);
}

class Share extends Client {
  constructor(private readonly of: Survey) {
    super();
  }

  done(e: Own<Errand>): void {
    this.of.add(e);
  }
}

/** Several threads list a tree. */
export class Survey {
  private underWay = 0;
  private error: int = 0;
  private failedAt = "";

  constructor(
    private readonly path: string,
    private readonly isInBytes: boolean,
    private readonly goesDown: boolean,
    private readonly keep: (found: Disk.Listing) => void,
    private readonly client: Client,
  ) {}

  /** What is alone comes back early, when there may be enough to share. */
  share(below: string[]): void {
    const helps = mayWait();
    const shares = Math.min(Math.max(below.length >> 1, 1), 4);
    const size = Math.trunc((below.length + shares - 1) / shares);
    for (let i = shares - 1; i >= 0; i--) {
      const e = errand(Op.List, this.goesDown ? "open" : "scandir", this.path, this.goesDown ? 1 : 0);
      e.isInBytes = this.isInBytes;
      e.found = Disk.toList(this.path, below.slice(i * size, (i + 1) * size));
      e.count = Math.max(this.underWay > 0 || shares > 1 ? 64 : below[0] === "" ? 1 : 8, size);
      this.underWay++;
      if (i === 0 && helps) hold(e, new Share(this));
      else runBriefly(e, new Share(this), !this.goesDown && isOneOfMany());
    }
  }

  add(e: Own<Errand>): void {
    this.underWay--;
    const found = e.found;
    if (e.result === 0 && found !== null && this.error === 0) {
      e.result = E.attempt<int>(
        () => (this.keep(found), 0),
        () => -12,
      );
      if (found.listed < found.below.length) this.share(found.below.slice(found.listed));
    }
    if (e.result < 0 && this.error === 0) {
      this.error = e.result;
      this.failedAt = e.path;
    }
    if (this.underWay > 0) return;
    e.result = this.error;
    e.path = this.failedAt;
    this.client.done(e);
  }
}

const facts = new BigInt64Array(32);

export function isRegular(fd: i32): boolean {
  return Disk.describeNumber(fd, facts) === 0 && ((facts[3] >> 32n) & 0o170000n) === 0o100000n;
}

/** What a pipe takes whole or not at all */
const WHOLE = 4096;

function writeAtOnce(fd: i32, part: Uint8Array, at: int): int {
  if (mayWait() && isRegular(fd)) return at < 0 ? sys.writeNumber(fd, part) : sys.writeNumberAt(fd, part, at);
  const n = at < 0 && part.length <= WHOLE && !isInUse(fd) ? sys.writeNumberWithoutWaiting(fd, part) : Disk.AGAIN;
  return n === -95 || n === -38 || n === -22 ? Disk.AGAIN : n;
}

/** `AGAIN` if it has to be left to another thread */
export function transferAtOnce(fd: i32, part: Uint8Array, at: int, writes: boolean): int {
  if (part.length >= WORTH_A_TRIP && !(isFirstInTurn() && mayWait())) return Disk.AGAIN;
  if (writes) return writeAtOnce(fd, part, at);
  if (!mayWait()) return Disk.readWithoutWaiting(fd, part, at);
  const n = sys.readNumberWithoutWaiting(fd, part, at, 0, 8);
  if (n !== Disk.AGAIN && n !== -95 && n !== -38) return n;
  return !isRegular(fd) ? Disk.AGAIN : at < 0 ? sys.readNumber(fd, part) : sys.readNumberAt(fd, part, at);
}
