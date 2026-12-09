"use dough";
// The isolate's side of work and of thread-safe functions, from napi_body.rs
import { isToEnd, sys, u64, wrapU64 } from "dough";
import { callForeignWith, linger } from "dough/foreign";
import { claim, currentOwner, isLeftOver, KeepAlive, loop, Owner, raised, Ready, soon, Task, Watched } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import * as E from "../../index.ts";
import { JSObject } from "../../index.ts";
import type { JS } from "../../index.ts";
import { beside, checkpoint, enter, leave as leaveScripts } from "../loop.ts";
import { Box, cancel, Closing, drop, isBlocked, isClosing, Kind, leave, Letter, schedule, Shared, shift, State, Status, wake, Work } from "./shared.ts";
import { dropStore } from "./buffers.ts";
import { define, Env, giveWord, local, Tenant } from "./env.ts";
import { backTo, handleOf, top, valueOf } from "./handles.ts";
import { add, allocate, at, C, Common, latest, libc, lock, low, onStack, peek, poke, swap, unlock } from "./memory.ts";
import { completeRequest, dropTimers, pass, Turns } from "./uv-turns.ts";

// ── work ──

class Running {
  readonly keep = new KeepAlive();
  constructor(readonly env: Env) {}
}

const owners = new Map<u64, Owner>();
const running = new Map<u64, Running>();

function complete(work: u64): void {
  const { env, keep } = running.get(work)!;
  const f = peek(work, Work.Complete);
  const status = latest(work, Work.State) === u64(State.Cancelled) ? Status.Cancelled : Status.Ok;
  running.delete(work);
  keep.set(false);
  env.working--;
  if (f === 0n) return;
  env.onBehalf(owners.get(work) ?? null, () => env.callBack(f, env.address, u64(status), peek(work, Work.Data), 0n));
  env.report();
}

export function defineWork(): void {
  define("napi_create_async_work", 0, (env, resource, name, execute, completion, data, float, rest) => {
    const result = onStack(rest);
    if (result === 0n || execute === 0n) return Status.InvalidArg;
    const work = allocate(local.common, u64(Work.Size));
    poke(work, Letter.Kind, u64(Kind.Work));
    poke(work, Work.Env, env.address);
    poke(work, Work.Execute, execute);
    poke(work, Work.Data, data);
    poke(work, Work.Box, local.box);
    poke(work, Work.Complete, completion);
    const owner = currentOwner();
    if (owner !== null) owners.set(work, owner);
    else owners.delete(work);
    return giveWord(result, work);
  });
  define("napi_queue_async_work", 0, (env, work) => {
    if (work === 0n) return Status.InvalidArg;
    if (peek(work, Work.IsScheduled) !== 0n) return Status.Ok;
    if (peek(local.box, Box.IsClosed) !== 0n) return Status.CannotRunJs;
    const it = new Running(env);
    poke(work, Work.IsScheduled, 1n);
    running.set(work, it);
    it.keep.set(true);
    env.working++;
    schedule(local.common, work);
    return Status.Ok;
  });
}

export function deleteWork(env: Env, work: u64): Status {
  if (work === 0n) return Status.InvalidArg;
  owners.delete(work);
  libc(local.common, C.Free, work);
  return Status.Ok;
}

export function cancelWork(env: Env, work: u64): Status {
  return work === 0n ? Status.InvalidArg : cancel(work) ? Status.Ok : Status.GenericFailure;
}

// ── thread-safe functions ──

class InContext extends E.Builtin {
  private readonly context: JS = E.asyncContext.current;

  constructor(private readonly f: JSObject) {
    super(E.realm.functionShape, E.realm);
  }

  addOwnProperties(): void {}

  call(self: JS, args: E.Args): JS {
    return E.inContext<JS>(this.context, () => E.callWithCopy(this.f, self, args));
  }
}

const functions = new Map<u64, ThreadSafe>();
let isWorker = false;

class ThreadSafe extends Tenant {
  readonly keep = new KeepAlive();
  private readonly owner: Owner | null = currentOwner();
  private readonly claim: Possession | null = claim(() => this.keep.set(false));
  private isOver = false;

  constructor(
    private readonly env: Env,
    private readonly shared: u64,
    private readonly hasCallee: boolean,
    private readonly callee: JS,
    private readonly callJs: u64,
    private readonly finalizer: u64,
    private readonly data: u64,
  ) {
    super();
    this.keep.giveTo(null);
  }

  get isForsaken(): boolean {
    return this.owner?.isStopped === true;
  }

  reference(yes: boolean): void {
    if (!this.isOver) this.keep.set(yes);
  }

  private deliver(item: u64): void {
    const env = this.env;
    if (this.callJs === 0n) {
      return E.attempt(
        () => void E.call0(this.callee, undefined),
        thrown => E.host.report(thrown),
      );
    }
    const mark = top();
    const callee = this.hasCallee ? handleOf(this.callee) : 0n;
    env.onBehalf(this.owner, () => env.callBack(this.callJs, env.address, callee, peek(this.shared, Shared.Context), item));
    backTo(mark);
    env.report();
  }

  private handBack(items: u64[]): void {
    if (this.callJs !== 0n) for (const item of items) callForeignWith(this.callJs, 0n, 0n, peek(this.shared, Shared.Context), item);
  }

  /** It is locked. */
  private close(): u64[] {
    const items: u64[] = [];
    poke(this.shared, Shared.Closing, u64(Closing.Closed));
    libc(local.common, C.Broadcast, at(this.shared, Shared.Room));
    while (peek(this.shared, Shared.Count) !== 0n) items.push(shift(this.shared));
    return items;
  }

  dispatch(): void {
    const [f, common] = [this.shared, local.common];
    for (;;) {
      lock(common, f, Shared.Lock);
      const isEmpty = peek(f, Shared.Count) === 0n;
      const hasThreads = peek(f, Shared.Threads) !== 0n;
      if (isClosing(f) || (isEmpty && !hasThreads)) break;
      if (isEmpty || E.ending.isOn) return poke(f, Shared.IsAtRest, 1n), leave(common, f);
      const wasBlocked = isBlocked(f);
      const item = shift(f);
      if (peek(f, Shared.Count) === 0n && !hasThreads) poke(f, Shared.Closing, u64(Closing.Begun));
      if (wasBlocked) libc(common, C.Signal, at(f, Shared.Room));
      leave(common, f);
      enter();
      this.deliver(item);
      leaveScripts();
      checkpoint();
      if (this.isOver) return drop(common, f);
    }
    const left = this.close();
    leave(common, f);
    this.handBack(left);
    this.keep.set(false);
    soon(new Finalizing(this), null);
  }

  /** With the hold of the letter */
  finalize(): void {
    if (!this.isOver) this.env.tenants?.delete(this);
    if (!this.isOver) this.release();
    drop(local.common, this.shared);
  }

  private release(): void {
    const [f, common] = [this.shared, local.common];
    this.isOver = true;
    this.env.finalize(this.finalizer, this.data, peek(f, Shared.Context));
    this.keep.set(false);
    this.claim?.delist();
    functions.delete(f);
    lock(common, f, Shared.Lock);
    poke(f, Shared.Closing, u64(Closing.Finalized));
    const wasAtRest = swap(f, Shared.IsAtRest, 0n) !== 0n;
    leave(common, f);
    if (wasAtRest) drop(common, f);
    drop(common, f);
  }

  evict(): void {
    const [f, common] = [this.shared, local.common];
    lock(common, f, Shared.Lock);
    const wasClosing = isClosing(f);
    const left = this.close();
    leave(common, f);
    if (isWorker && wasClosing) this.handBack(left);
    else if (isWorker && this.callJs !== 0n) for (const item of left) this.deliver(item);
    this.release();
  }
}

class Finalizing extends Task {
  constructor(private readonly f: ThreadSafe) {
    super();
    finalizing.add(this);
  }

  run(): void {
    if (!finalizing.delete(this)) return;
    enter();
    this.f.finalize();
    leaveScripts();
    checkpoint();
  }
}

const finalizing = new Set<Finalizing>();

export function defineThreadSafeFunctions(): void {
  define("napi_create_threadsafe_function", 0, (env, given, resource, name, most, threads, float, rest) => {
    const further = (i: u8): u64 => onStack(rest, i);
    const [data, finalizer, context, callJs, result] = [further(0), further(1), further(2), further(3), further(4)];
    if (result === 0n) return Status.InvalidArg;
    const callee = given === 0n ? undefined : valueOf(given);
    if (callJs === 0n && !E.isCallable(callee)) return Status.FunctionExpected;
    const tenants = env.tenants;
    if (tenants === null) return Status.GenericFailure;
    const f = allocate(local.common, u64(Shared.Size));
    poke(f, Letter.Kind, u64(Kind.Dispatch));
    poke(f, Shared.RefRequest + Letter.Kind, u64(Kind.RefRequest));
    poke(f, Shared.Box, local.box);
    poke(f, Shared.Context, context);
    poke(f, Shared.Most, most);
    poke(f, Shared.Threads, threads);
    poke(f, Shared.IsAtRest, 1n);
    poke(f, Shared.IsHeldForThreads, 1n);
    poke(f, Shared.Holders, 3n);
    add(local.common, Common.Living, 1n);
    const bound = E.asyncContext.current !== undefined && E.isCallable(callee) ? new InContext(callee) : callee;
    const made = new ThreadSafe(env, f, given !== 0n, bound, callJs, finalizer, data);
    functions.set(f, made);
    tenants.add(made);
    made.reference(!isLeftOver());
    return giveWord(result, f);
  });
}

/** False if it is not of this isolate */
export function reference(f: u64, yes: boolean): boolean {
  if (f === 0n || peek(f, Shared.Box) !== local.box) return false;
  if (yes && isLeftOver()) return true;
  swap(f, Shared.Requested, 0n);
  functions.get(f)?.reference(yes);
  return true;
}

function heedRequest(f: u64): void {
  lock(local.common, f, Shared.Lock);
  const wanted = swap(f, Shared.Requested, 0n);
  leave(local.common, f);
  const it = functions.get(f);
  if (wanted === 1n || (wanted === 2n && it?.isForsaken === false)) it?.reference(wanted === 2n);
  drop(local.common, f);
}

// ── letters ──

function open(letter: u64): void {
  const kind = low(peek(letter, Letter.Kind));
  if (kind === Kind.RefRequest) return heedRequest(wrapU64(letter - u64(Shared.RefRequest)));
  if (kind === Kind.Dispatch) {
    const f = functions.get(letter);
    return f === undefined ? drop(local.common, letter) : f.dispatch();
  }
  if (kind === Kind.Pass) return pass();
  if (kind === Kind.Store) return dropStore(letter);
  if (kind === Kind.LoopWork) return completeRequest(letter);
  enter();
  complete(letter);
  leaveScripts();
  checkpoint();
}

/** What has been taken out of the box */
let next: u64 = 0n;

/** What arrives meanwhile rings the bell again. */
function openAll(): void {
  for (let isEmptied = false; ; ) {
    if (next === 0n && !isEmptied) {
      lock(local.common, local.box, Box.Lock);
      next = peek(local.box, Box.First);
      poke(local.box, Box.First, 0n);
      poke(local.box, Box.Last, 0n);
      unlock(local.common, local.box, Box.Lock);
      isEmptied = true;
    }
    const letter = next;
    if (letter === 0n || (E.farewell.isSaid && !local.isStopped)) return;
    next = peek(letter, Letter.Next);
    loop.owners?.enter(null);
    open(letter);
  }
}

class Bell extends Watched {
  private readonly count = new Uint8Array(8);

  ready(events: u32): void {
    sys.read(this.descriptor()!, this.count);
    if (isToEnd()) E.sayFarewell();
    else openAll();
  }
}

export function openBox(isOfWorker: boolean): void {
  const fd = sys.newEvent(0, 0o2004000);
  if (typeof fd === "number") E.throwRange("Out of memory");
  const bell = new Bell(raised(fd));
  const box = (local.box = isOfWorker ? allocate(local.common, u64(Box.Size)) : at(local.common, Common.MainBox));
  isWorker = isOfWorker;
  poke(box, Box.Bell, u64(bell.descriptor()!.number + 1));
  if (isOfWorker) linger(bell.descriptor()!.number >>> 0), E.discardAll();
  E.ending.isExpected ||= isOfWorker;
  beside.neighbour = new Turns();
  wake(local.common, box);
  bell.giveTo(null);
  if (bell.want(Ready.ToRead) === 0) loop.bystanders++;
}

/** It waits for what other threads are doing, and takes no letters after that. */
export function closeBox(): void {
  const [box, common] = [local.box, local.common];
  do {
    lock(common, box, Box.Lock);
    poke(box, Box.IsClosed, 1n);
    while (peek(box, Box.Out) !== 0n && peek(box, Box.First) === 0n) libc(common, C.Wait, at(box, Box.Returned), at(box, Box.Lock));
    unlock(common, box, Box.Lock);
    openAll();
  } while (latest(box, Box.Out) !== 0n || latest(box, Box.First) !== 0n);
  dropTimers();
  for (const each of finalizing) each.run();
}
