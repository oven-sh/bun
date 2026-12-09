"use dough";
// Handles and requests, from uv.rs. A `uv_loop_t` is a box.
import { u64, wrapU64 } from "dough";
import { Box, Kind, Letter, Name, post, Progress, Request, schedule, unsupportedClose, wake, Work } from "./shared.ts";
import { add, allocate, at, C, latest, libc, lock, peek, peek32, poke, poke32, replace, swap, unlock, Word } from "./memory.ts";
import { clock, Errno, failure } from "./uv.ts";

const enum Call {
  NewAsync = Name.OfLoop,
  Send,
  NewIdle,
  StartIdle,
  StopIdle,
  NewPrepare,
  StartPrepare,
  StopPrepare,
  NewCheck,
  StartCheck,
  StopCheck,
  NewTimer,
  StartTimer,
  StopTimer,
  Again,
  SetRepeat,
  GetRepeat,
  GetDueIn,
  Close,
  Ref,
  Unref,
  HasRef,
  IsActive,
  IsClosing,
  QueueWork,
  Cancel,
}

export const ON_LOOP =
  "async_init async_send idle_init idle_start idle_stop prepare_init prepare_start prepare_stop check_init check_start check_stop timer_init " +
  "timer_start timer_stop timer_again timer_set_repeat timer_get_repeat timer_get_due_in close ref unref has_ref is_active is_closing " +
  "queue_work cancel";

const enum Type {
  Async = 1,
  Check = 2,
  Idle = 6,
  Work = 7,
  Prepare = 9,
  Timer = 13,
}

export const enum Handle {
  Loop = 8,
  Type = 16,
  Next = 24,
  Before = 32,
  List = 40,
  State = 48,
  /** The box in whose list a timer is */
  Home = 56,
  Start = 64,
  Flags = 88,
  Callback = 96,
  Busy = 104,
  Pending = 112,
  Due = 104,
  Repeat = 112,
}

export const enum Closed {
  Next = 0,
  Handle = 8,
  Callback = 16,
  Size = 24,
}

const enum Is {
  Active = 1,
  Referenced = 2,
  Both = 3,
}

// ── lists: the first and the last, and the same again for those that a walk has yet to get to ──

function link(list: u64, handle: u64, before: u64, next: u64): void {
  poke(handle, Handle.List, list);
  poke(handle, Handle.Before, before);
  poke(handle, Handle.Next, next);
  if (before === 0n) poke(list, 0, handle);
  else poke(before, Handle.Next, handle);
  if (next === 0n) poke(list, 8, handle);
  else poke(next, Handle.Before, handle);
}

export function unlink(handle: u64): void {
  const [list, before, next] = [peek(handle, Handle.List), peek(handle, Handle.Before), peek(handle, Handle.Next)];
  if (list === 0n) return;
  if (before === 0n) poke(list, 0, next);
  else poke(before, Handle.Next, next);
  if (next === 0n) poke(list, 8, before);
  else poke(next, Handle.Before, before);
  poke(handle, Handle.List, 0n);
}

function enlist(common: u64, box: u64, list: u32, handle: u64, isFirst: boolean): void {
  lock(common, box, Box.Lock);
  if (isFirst) link(at(box, list), handle, 0n, peek(box, list));
  else link(at(box, list), handle, peek(box, list + 8), 0n);
  unlock(common, box, Box.Lock);
}

function delist(common: u64, box: u64, handle: u64): void {
  lock(common, box, Box.Lock);
  unlink(handle);
  unlock(common, box, Box.Lock);
}

/** The one that has been moved, or 0 */
function moveFirst(from: u64, to: u64): u64 {
  const handle = peek(from);
  if (handle === 0n) return 0n;
  unlink(handle);
  link(to, handle, peek(to, 8), 0n);
  return handle;
}

export function beginWalk(common: u64, box: u64, list: u32): void {
  lock(common, box, Box.Lock);
  while (moveFirst(at(box, list), at(box, list + 16)) !== 0n);
  unlock(common, box, Box.Lock);
}

export function walkOn(common: u64, box: u64, list: u32): u64 {
  lock(common, box, Box.Lock);
  const handle = moveFirst(at(box, list + 16), at(box, list));
  unlock(common, box, Box.Lock);
  return handle;
}

// ── handles ──

function keepAlive(common: u64, own: u64, box: u64, more: u64): void {
  if (more === 0n) return;
  add(box, Box.MoreAlive, more);
  if (box !== own) wake(common, box);
}

/** How many more things keep the loop alive */
function setState(handle: u64, flag: Is, yes: boolean): u64 {
  for (;;) {
    const old = latest(handle, Handle.State);
    const state = yes ? old | u64(flag) : old & u64(Is.Both - flag);
    if (replace(handle, Handle.State, old, state) === old) return wrapU64((state === u64(Is.Both) ? 1n : 0n) - (old === u64(Is.Both) ? 1n : 0n));
  }
}

function setActive(common: u64, own: u64, handle: u64, yes: boolean): void {
  keepAlive(common, own, peek(handle, Handle.Loop), setState(handle, Is.Active, yes));
}

function has(handle: u64, flag: Is): boolean {
  return (latest(handle, Handle.State) & u64(flag)) !== 0n;
}

function isClosing(handle: u64): boolean {
  return (peek32(handle, Handle.Flags) & 1) !== 0;
}

function isKnown(handle: u64): boolean {
  const type = peek32(handle, Handle.Type);
  return type === Type.Async || type === Type.Timer || type === Type.Idle || type === Type.Prepare || type === Type.Check;
}

function initialize(loop: u64, handle: u64, type: Type): u64 {
  if (loop === 0n || handle === 0n) return failure(Errno.Invalid);
  for (let offset: u32 = Handle.Type; offset <= Handle.Repeat; offset += 8) poke(handle, offset, 0n);
  poke(handle, Handle.Loop, loop);
  poke32(handle, Handle.Type, type);
  poke(handle, Handle.State, u64(Is.Referenced));
  return 0n;
}

export function passSoon(common: u64, box: u64): void {
  if (swap(box, Box.IsPassDue, 1n) !== 0n) return;
  poke(box, Box.Pass + Letter.Kind, u64(Kind.Pass));
  if (!post(common, box, at(box, Box.Pass))) swap(box, Box.IsPassDue, 0n);
}

function newAsync(common: u64, own: u64, loop: u64, handle: u64, callback: u64): u64 {
  if (initialize(loop, handle, Type.Async) !== 0n) return failure(Errno.Invalid);
  poke(handle, Handle.Callback, callback);
  setActive(common, own, handle, true);
  enlist(common, loop, Box.Asyncs, handle, false);
  return 0n;
}

function send(common: u64, handle: u64): u64 {
  if (peek32(handle, Handle.Type) !== Type.Async) return failure(Errno.Invalid);
  if (add(handle, Handle.Pending, 0n) !== 0n) return 0n;
  add(handle, Handle.Busy, 1n);
  if (swap(handle, Handle.Pending, 1n) === 0n) passSoon(common, peek(handle, Handle.Loop));
  add(handle, Handle.Busy, 0xffffffffffffffffn);
  return 0n;
}

function startWatcher(common: u64, own: u64, handle: u64, type: Type, list: u32, callback: u64): u64 {
  if (peek32(handle, Handle.Type) !== type) return failure(Errno.Invalid);
  if (has(handle, Is.Active) || isClosing(handle)) return 0n;
  if (callback === 0n) return failure(Errno.Invalid);
  poke(handle, Handle.Callback, callback);
  enlist(common, peek(handle, Handle.Loop), list, handle, true);
  setActive(common, own, handle, true);
  return 0n;
}

function stopWatcher(common: u64, own: u64, handle: u64, type: u32): u64 {
  if (peek32(handle, Handle.Type) !== type) return failure(Errno.Invalid);
  delist(common, peek(handle, Handle.Loop), handle);
  setActive(common, own, handle, false);
  return 0n;
}

// ── timers ──

function homeOf(timer: u64): u64 {
  return peek(timer, Handle.List) === 0n ? 0n : peek(timer, Handle.Home);
}

function noteTimers(common: u64, own: u64, home: u64): void {
  if (swap(home, Box.HasOtherTimers, 1n) === 0n && home !== own) wake(common, home);
}

function arm(common: u64, own: u64, timer: u64, ms: u64): u64 {
  if (isClosing(timer)) return 0n;
  const known = homeOf(timer);
  const home = known !== 0n ? known : own !== 0n ? own : peek(timer, Handle.Loop);
  if (known === 0n) setState(timer, Is.Active, false);
  const more = setState(timer, Is.Active, true);
  const due = wrapU64(clock(common) + (ms < 1000000000000n ? ms : 1000000000000n) * 1000000n);
  lock(common, home, Box.Lock);
  const isWanted = latest(home, Box.IsStopped) === 0n;
  poke(timer, Handle.Home, home);
  poke(timer, Handle.Due, due);
  poke(timer, Handle.Start, wrapU64(add(home, Box.LastStart, 1n) + 1n));
  if (isWanted && known === 0n) link(at(home, Box.Timers), timer, peek(home, Box.Timers + 8), 0n);
  unlock(common, home, Box.Lock);
  if (isWanted) keepAlive(common, own, home, more), noteTimers(common, own, home);
  return 0n;
}

function stopTimer(common: u64, own: u64, timer: u64): u64 {
  const [more, home] = [setState(timer, Is.Active, false), homeOf(timer)];
  if (home === 0n) return 0n;
  delist(common, home, timer);
  keepAlive(common, own, home, more);
  noteTimers(common, own, home);
  return 0n;
}

export function expire(common: u64, own: u64, timer: u64): void {
  stopTimer(common, own, timer);
  if (peek(timer, Handle.Repeat) !== 0n) arm(common, own, timer, peek(timer, Handle.Repeat));
}

function onTimer(common: u64, own: u64, who: u32, timer: u64, a: u64, b: u64, c: u64): u64 {
  if (peek32(timer, Handle.Type) !== Type.Timer) return who >= Call.SetRepeat ? 0n : failure(Errno.Invalid);
  if (who === Call.StopTimer) return stopTimer(common, own, timer);
  if (who === Call.GetRepeat) return peek(timer, Handle.Repeat);
  if (who === Call.SetRepeat) return poke(timer, Handle.Repeat, a), 0n;
  if (who === Call.GetDueIn) {
    const [due, now] = [peek(timer, Handle.Due) / 1000000n, clock(common) / 1000000n];
    return has(timer, Is.Active) && due > now ? due - now : 0n;
  }
  if (who === Call.Again) {
    if (peek(timer, Handle.Callback) === 0n) return failure(Errno.Invalid);
    return peek(timer, Handle.Repeat) === 0n ? 0n : arm(common, own, timer, peek(timer, Handle.Repeat));
  }
  if (a === 0n || isClosing(timer)) return failure(Errno.Invalid);
  poke(timer, Handle.Callback, a);
  poke(timer, Handle.Repeat, c);
  return arm(common, own, timer, b);
}

// ── all handles ──

function reference(common: u64, own: u64, handle: u64, yes: boolean): u64 {
  if (!isKnown(handle)) return 0n;
  const more = setState(handle, Is.Referenced, yes);
  const box = peek32(handle, Handle.Type) === Type.Timer ? homeOf(handle) : peek(handle, Handle.Loop);
  if (box !== 0n) keepAlive(common, own, box, more);
  return 0n;
}

function close(common: u64, own: u64, handle: u64, callback: u64): u64 {
  if (!isKnown(handle)) return unsupportedClose(common);
  if (isClosing(handle)) return 0n;
  const [box, type] = [peek(handle, Handle.Loop), peek32(handle, Handle.Type)];
  poke32(handle, Handle.Flags, 1);
  add(box, Box.MoreAlive, 1n);
  if (type === Type.Async) swap(handle, Handle.Pending, 1n);
  while (type === Type.Async && latest(handle, Handle.Busy) !== 0n) libc(common, C.Yield);
  if (type === Type.Timer) stopTimer(common, own, handle);
  else stopWatcher(common, own, handle, type);
  const closed = allocate(common, u64(Closed.Size));
  poke(closed, Closed.Handle, handle);
  poke(closed, Closed.Callback, callback);
  lock(common, box, Box.Lock);
  poke(closed, Closed.Next, peek(box, Box.Closing));
  poke(box, Box.Closing, closed);
  unlock(common, box, Box.Lock);
  passSoon(common, box);
  return 0n;
}

// ── work ──

function queueWork(common: u64, own: u64, loop: u64, request: u64, work: u64, after: u64): u64 {
  if (loop === 0n || request === 0n || work === 0n) return failure(Errno.Invalid);
  const box = own !== 0n ? own : loop;
  if (latest(box, Box.IsClosed) !== 0n) return failure(Errno.Cancelled);
  poke32(request, Request.Type, Type.Work);
  poke(request, Request.Loop, loop);
  poke(request, Request.Work, work);
  poke(request, Request.After, after);
  poke(request, Request.State, u64(Progress.Queued));
  const letter = allocate(common, u64(Work.Size));
  poke(letter, Letter.Kind, u64(Kind.LoopWork));
  poke(letter, Work.Data, request);
  poke(letter, Work.Box, box);
  add(box, Box.MoreAlive, 1n);
  schedule(common, letter);
  return 0n;
}

function cancel(request: u64): u64 {
  if (request === 0n || peek32(request, Request.Type) !== Type.Work) return failure(Errno.Invalid);
  return replace(request, Request.State, u64(Progress.Queued), u64(Progress.Cancelled)) === u64(Progress.Running) ? failure(Errno.Busy) : 0n;
}

/** `own` is the box of this thread, or 0. */
export function onLoop(common: u64, own: u64, who: u32, registers: u64): u64 {
  const [a, b, c, d] = [peek(registers), peek(registers, Word.Second), peek(registers, Word.Third), peek(registers, Word.Fourth)];
  switch (who) {
    case Call.NewAsync:
      return newAsync(common, own, a, b, c);
    case Call.Send:
      return send(common, a);
    case Call.NewIdle:
      return initialize(a, b, Type.Idle);
    case Call.NewPrepare:
      return initialize(a, b, Type.Prepare);
    case Call.NewCheck:
      return initialize(a, b, Type.Check);
    case Call.NewTimer:
      return initialize(a, b, Type.Timer);
    case Call.StartIdle:
      return startWatcher(common, own, a, Type.Idle, Box.Idles, b);
    case Call.StartPrepare:
      return startWatcher(common, own, a, Type.Prepare, Box.Prepares, b);
    case Call.StartCheck:
      return startWatcher(common, own, a, Type.Check, Box.Checks, b);
    case Call.StopIdle:
      return stopWatcher(common, own, a, Type.Idle);
    case Call.StopPrepare:
      return stopWatcher(common, own, a, Type.Prepare);
    case Call.StopCheck:
      return stopWatcher(common, own, a, Type.Check);
    case Call.Close:
      return close(common, own, a, b);
    case Call.Ref:
    case Call.Unref:
      return reference(common, own, a, who === Call.Ref);
    case Call.HasRef:
      return isKnown(a) && has(a, Is.Referenced) ? 1n : 0n;
    case Call.IsActive:
      return isKnown(a) && has(a, Is.Active) ? 1n : 0n;
    case Call.IsClosing:
      return isKnown(a) && isClosing(a) ? 1n : 0n;
    case Call.QueueWork:
      return queueWork(common, own, a, b, c, d);
    case Call.Cancel:
      return cancel(a);
    default:
      return onTimer(common, own, who, a, b, c, d);
  }
}
