"use dough";
// What threads share, from napi_body.rs
import { u64, wrapI64, wrapU64 } from "dough";
import { callLeaf, foreignPlace } from "dough/foreign";
import { add, allocate, at, C, Common, DOING, latest, libc, lock, low, peek, peek32, poke, poke32, replace, stubAt, swap, Text, textAt, unlock } from "./memory.ts";

export const enum Status {
  Ok,
  InvalidArg,
  ObjectExpected,
  StringExpected,
  NameExpected,
  FunctionExpected,
  NumberExpected,
  BooleanExpected,
  ArrayExpected,
  GenericFailure,
  PendingException,
  Cancelled,
  EscapeCalledTwice,
  QueueFull = 15,
  Closing,
  BigIntExpected,
  DateExpected,
  ArrayBufferExpected,
  DetachableExpected,
  CannotRunJs = 23,
}

/** The numbers of the stubs */
export const enum Name {
  Serve,
  FatalError,
  GetContext,
  Call,
  Acquire,
  Release,
  OpenCallbackScope,
  CloseCallbackScope,
  DataOfStore,
  DisposeStore,
  DestroyStore,
  Forward,
  Aborted,
  /** Handlers of signals call these. */
  CurrentIsolate,
  IsInUse = CurrentIsolate + 3,
  Now,
  CollectSample,
  Plain = 24,
  Unsupported = 128,
  /** From here on the isolate answers, if the thread has one. */
  Either = 512,
  Ref = Either,
  Unref,
  Register,
  RemoveAsyncHook,
  GetLastError,
  RegisterForV8,
  FetchSource,
  Log,
  OfLoop = 528,
  OfIsolate = 640,
  DeleteWork = OfIsolate,
  CancelWork,
  GetInstanceData,
  GetVersion,
  Frequent,
  OfV8 = 896,
}

const MINUS_ONE = 0xffffffffffffffffn;

// ── the end ──

function say(common: u64, text: u64, length: u64 = MINUS_ONE): void {
  if (text !== 0n) libc(common, C.Write, 2n, text, length === MINUS_ONE ? libc(common, C.Length, text) : length);
}

function sayPanic(common: u64): void {
  say(common, textAt(common, libc(common, C.Thread) === peek(common, Common.MainThread) ? Text.PanicOfMain : Text.Panic));
}

/** A handler of signals, for once */
export function aborted(common: u64, signal: u64): u64 {
  const isolate = libc(common, C.GetLocal, u64(peek32(common, Common.Key)));
  if (isolate !== 0n) say(common, peek(isolate, DOING));
  return libc(common, C.SignalThread, libc(common, C.Thread), signal);
}

function crash(common: u64): u64 {
  say(common, textAt(common, Text.Crashed));
  return libc(common, C.Abort);
}

export function panic(common: u64, message: u64): u64 {
  sayPanic(common);
  say(common, message);
  return crash(common);
}

function isEmpty(common: u64, text: u64, length: u64): boolean {
  return text === 0n || (length === MINUS_ONE ? libc(common, C.Length, text) : length) === 0n;
}

export function fatalError(common: u64, place: u64, placeLength: u64, message: u64, length: u64): u64 {
  sayPanic(common);
  if (isEmpty(common, place, placeLength)) {
    say(common, textAt(common, Text.Napi));
  } else {
    say(common, textAt(common, Text.Fatal));
    say(common, place, placeLength);
    say(common, textAt(common, Text.Space));
  }
  if (isEmpty(common, message, length)) say(common, textAt(common, Text.FatalError));
  else say(common, message, length);
  return crash(common);
}

export function unsupported(common: u64, name: u64): u64 {
  say(common, textAt(common, Text.TriedToCall));
  say(common, name);
  say(common, textAt(common, Text.Progress));
  sayPanic(common);
  say(common, textAt(common, Text.Unsupported));
  say(common, name);
  return crash(common);
}

export function unsupportedClose(common: u64): u64 {
  return unsupported(common, textAt(common, Text.Close));
}

export function nameOf(common: u64, number: u32): u64 {
  return at(common, peek32(wrapU64(common + peek(common, Common.Names) + u64(number) * 4n)));
}

// ── letters to an isolate ──

/** One for each isolate. It is never freed. */
export const enum Box {
  /** `uv_loop_t::data` */
  Data = 0,
  /** A lock takes 40 bytes, or 48 on arm64. */
  Lock = 8,
  Returned = 56,
  First = 104,
  Last = 128,
  /** One more than the number of the descriptor */
  Bell = 112,
  IsClosed = 120,
  /** How much work the pool has yet to return */
  Out = 136,
  IsStopped = 144,
  /** How many more things keep the loop alive */
  MoreAlive = 152,
  HasOtherTimers = 160,
  IsPassDue = 168,
  Pass = 176,
  Asyncs = 192,
  Idles = 224,
  Prepares = 256,
  Checks = 288,
  Timers = 320,
  Closing = 336,
  LastStart = 344,
  Size = 352,
}

export const enum Letter {
  Next = 0,
  Kind = 8,
}

export const enum Kind {
  Dispatch,
  RefRequest,
  Work,
  Pass,
  LoopWork,
  Store,
}

/** The letter, what `std::shared_ptr` counts with, and the `BackingStore` */
export const enum Store {
  Counted = 16,
  Counts = 24,
  Data = 32,
  Box = 40,
  Size = 48,
}

function ring(common: u64, box: u64): void {
  libc(common, C.Write, wrapU64(peek(box, Box.Bell) - 1n), at(common, Common.One), 8n);
}

export function wake(common: u64, box: u64): void {
  lock(common, box, Box.Lock);
  if (peek(box, Box.IsClosed) === 0n) ring(common, box);
  unlock(common, box, Box.Lock);
}

function append(letter: u64, list: u64, first: u32, last: u32): boolean {
  const before = peek(list, last);
  poke(letter, Letter.Next, 0n);
  if (before === 0n) poke(list, first, letter);
  else poke(before, Letter.Next, letter);
  poke(list, last, letter);
  return before === 0n;
}

/** False if it is refused. */
export function post(common: u64, box: u64, letter: u64): boolean {
  lock(common, box, Box.Lock);
  const isOpen = peek(box, Box.IsClosed) === 0n;
  if (isOpen && append(letter, box, Box.First, Box.Last)) ring(common, box);
  unlock(common, box, Box.Lock);
  return isOpen;
}

// ── work ──

export const enum Work {
  State = 16,
  Env = 24,
  Execute = 32,
  Data = 40,
  Box = 48,
  Complete = 56,
  IsScheduled = 64,
  Size = 72,
}

export const enum State {
  Pending,
  Started,
  Completed,
  Cancelled,
}

export function cancel(work: u64): boolean {
  return replace(work, Work.State, u64(State.Pending), u64(State.Cancelled)) === u64(State.Pending);
}

/** `uv_work_t` */
export const enum Request {
  Type = 8,
  Loop = 64,
  Work = 72,
  After = 80,
  State = 88,
}

export const enum Progress {
  Queued,
  Running,
  Cancelled,
}

function runRequest(request: u64): void {
  if (replace(request, Request.State, u64(Progress.Queued), u64(Progress.Running)) !== u64(Progress.Queued)) return;
  callLeaf(peek(request, Request.Work), request, 0n, 0n, 0n);
}

function carryOut(common: u64, work: u64): void {
  const box = peek(work, Work.Box);
  if (peek(work, Letter.Kind) === u64(Kind.LoopWork)) {
    if (latest(box, Box.IsStopped) === 0n) runRequest(peek(work, Work.Data));
  } else if (latest(box, Box.IsStopped) === 0n && replace(work, Work.State, u64(State.Pending), u64(State.Started)) !== u64(State.Cancelled)) {
    callLeaf(peek(work, Work.Execute), peek(work, Work.Env), peek(work, Work.Data), 0n, 0n);
    swap(work, Work.State, u64(State.Completed));
  } else {
    cancel(work);
  }
  lock(common, box, Box.Lock);
  if (append(work, box, Box.First, Box.Last) && peek(box, Box.IsClosed) === 0n) ring(common, box);
  poke(box, Box.Out, wrapU64(peek(box, Box.Out) - 1n));
  libc(common, C.Signal, at(box, Box.Returned));
  unlock(common, box, Box.Lock);
}

export function serve(common: u64): u64 {
  for (;;) {
    lock(common, common, Common.Lock);
    poke(common, Common.Idle, wrapU64(peek(common, Common.Idle) + 1n));
    while (peek(common, Common.First) === 0n) libc(common, C.Wait, at(common, Common.Wanted), at(common, Common.Lock));
    poke(common, Common.Idle, wrapU64(peek(common, Common.Idle) - 1n));
    poke(common, Common.Queued, wrapU64(peek(common, Common.Queued) - 1n));
    const work = peek(common, Common.First);
    const next = peek(work, Letter.Next);
    poke(common, Common.First, next);
    if (next === 0n) poke(common, Common.Last, 0n);
    unlock(common, common, Common.Lock);
    carryOut(common, work);
  }
}

export function schedule(common: u64, work: u64): void {
  const box = peek(work, Work.Box);
  lock(common, box, Box.Lock);
  poke(box, Box.Out, wrapU64(peek(box, Box.Out) + 1n));
  unlock(common, box, Box.Lock);
  lock(common, common, Common.Lock);
  append(work, common, Common.First, Common.Last);
  const queued = wrapU64(peek(common, Common.Queued) + 1n);
  const threads = peek(common, Common.Threads);
  poke(common, Common.Queued, queued);
  if (queued > peek(common, Common.Idle) && threads < peek(common, Common.MostThreads)) {
    const thread = allocate(common, 8n);
    const hasStarted = low(libc(common, C.StartThread, thread, 0n, stubAt(common, Name.Serve), 0n)) === 0;
    if (hasStarted) libc(common, C.DetachThread, peek(thread));
    if (hasStarted) poke(common, Common.Threads, wrapU64(threads + 1n));
    else if (threads === 0n) libc(common, C.Abort);
    libc(common, C.Free, thread);
  }
  libc(common, C.Signal, at(common, Common.Wanted));
  unlock(common, common, Common.Lock);
}

// ── thread-safe functions ──

export const enum Shared {
  RefRequest = 16,
  Lock = 32,
  Room = 80,
  Context = 128,
  Most = 136,
  Threads = 144,
  Closing = 152,
  /** The letter is here to be sent. */
  IsAtRest = 160,
  IsHeldForThreads = 168,
  /** 1 to let the loop end, 2 to keep it alive */
  Requested = 176,
  Items = 184,
  Capacity = 192,
  Head = 200,
  Count = 208,
  Holders = 216,
  Number = 224,
  Box = 232,
  Size = 240,
}

export const enum Closing {
  No,
  Begun,
  Closed,
  Finalized,
}

export function drop(common: u64, f: u64): void {
  if (add(f, Shared.Holders, MINUS_ONE) !== 1n) return;
  libc(common, C.Free, peek(f, Shared.Items));
  libc(common, C.Free, f);
  add(common, Common.Living, MINUS_ONE);
}

function hasThreads(f: u64): boolean {
  return wrapI64(peek(f, Shared.Threads)) > 0n;
}

export function isClosing(f: u64): boolean {
  return peek(f, Shared.Closing) !== u64(Closing.No);
}

export function isBlocked(f: u64): boolean {
  return peek(f, Shared.Most) > 0n && peek(f, Shared.Count) >= peek(f, Shared.Most);
}

/** Unlocks it, which may be its end. */
export function leave(common: u64, f: u64): void {
  const isOrphan = peek(f, Shared.Closing) === u64(Closing.Finalized) && !hasThreads(f) && peek(f, Shared.IsHeldForThreads) !== 0n;
  if (isOrphan) poke(f, Shared.IsHeldForThreads, 0n);
  unlock(common, f, Shared.Lock);
  if (isOrphan) drop(common, f);
}

function dispatchSoon(common: u64, f: u64): void {
  if (peek(f, Shared.IsAtRest) !== 0n && post(common, peek(f, Shared.Box), f)) poke(f, Shared.IsAtRest, 0n);
}

function placeOf(f: u64, index: u64): u64 {
  return wrapU64(peek(f, Shared.Items) + (wrapU64(peek(f, Shared.Head) + index) & wrapU64(peek(f, Shared.Capacity) - 1n)) * 8n);
}

export function shift(f: u64): u64 {
  const item = peek(placeOf(f, 0n));
  poke(f, Shared.Head, wrapU64(peek(f, Shared.Head) + 1n));
  poke(f, Shared.Count, wrapU64(peek(f, Shared.Count) - 1n));
  return item;
}

function push(common: u64, f: u64, item: u64): void {
  const count = peek(f, Shared.Count);
  if (count === peek(f, Shared.Capacity)) {
    const capacity = count === 0n ? 16n : wrapU64(count * 2n);
    const items = allocate(common, wrapU64(capacity * 8n));
    for (let i = 0n; i < count; i = wrapU64(i + 1n)) poke(wrapU64(items + i * 8n), 0, peek(placeOf(f, i)));
    libc(common, C.Free, peek(f, Shared.Items));
    poke(f, Shared.Items, items);
    poke(f, Shared.Capacity, capacity);
    poke(f, Shared.Head, 0n);
  }
  poke(placeOf(f, count), 0, item);
  poke(f, Shared.Count, wrapU64(count + 1n));
}

function enqueue(common: u64, f: u64, item: u64, blocks: boolean): Status {
  while (isBlocked(f) && !isClosing(f)) {
    if (!blocks) return Status.QueueFull;
    libc(common, C.Wait, at(f, Shared.Room), at(f, Shared.Lock));
  }
  if (isClosing(f)) {
    if (!hasThreads(f)) return Status.InvalidArg;
    poke(f, Shared.Threads, wrapU64(peek(f, Shared.Threads) - 1n));
    return Status.Closing;
  }
  push(common, f, item);
  dispatchSoon(common, f);
  return Status.Ok;
}

function acquire(f: u64): Status {
  if (isClosing(f)) return Status.Closing;
  poke(f, Shared.Threads, wrapU64(peek(f, Shared.Threads) + 1n));
  return Status.Ok;
}

function release(common: u64, f: u64, aborts: boolean): Status {
  if (!hasThreads(f)) return Status.InvalidArg;
  poke(f, Shared.Threads, wrapU64(peek(f, Shared.Threads) - 1n));
  if ((!aborts && hasThreads(f)) || isClosing(f)) return Status.Ok;
  if (aborts) poke(f, Shared.Closing, u64(Closing.Begun));
  if (aborts) libc(common, C.Broadcast, at(f, Shared.Room));
  dispatchSoon(common, f);
  return Status.Ok;
}

function requestRef(common: u64, f: u64, wanted: u64): Status {
  const isFirst = !isClosing(f) && swap(f, Shared.Requested, wanted) === 0n;
  if (isFirst && post(common, peek(f, Shared.Box), at(f, Shared.RefRequest))) add(f, Shared.Holders, 1n);
  return Status.Ok;
}

export function underLock(common: u64, who: u32, f: u64, a: u64, b: u64): u64 {
  if (f === 0n) return u64(Status.InvalidArg);
  lock(common, f, Shared.Lock);
  const status =
    who === Name.Call
      ? enqueue(common, f, a, low(b) === 1)
      : who === Name.Acquire
        ? acquire(f)
        : who === Name.Release
          ? release(common, f, low(a) === 1)
          : requestRef(common, f, who === Name.Ref ? 2n : 1n);
  leave(common, f);
  return u64(status);
}

// ── environments ──

/** What a `napi_env` points to. It is never freed. */
export const enum Outer {
  Owner = 0,
  Number = 8,
  InstanceData = 16,
  /** `napi_extended_error_info` */
  Message = 24,
  Status = 44,
  Common = 48,
  Size = 56,
}

export function describeError(common: u64, env: u64, status: u32, result: u64): void {
  poke(env, Outer.Message, status === 0 || status > Status.CannotRunJs ? 0n : textAt(common, Text.Messages + status - 1));
  poke32(env, Outer.Status, status);
  poke(result, 0, at(env, Outer.Message));
}

export function here(): u64 {
  return foreignPlace(3);
}
