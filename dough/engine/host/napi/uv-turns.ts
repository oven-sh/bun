"use dough";
// What the loop does for libuv's handles, from uv.rs
import { int, u64, wrapI64 } from "dough";
import { callForeignWith } from "dough/foreign";
import { loop, openFor } from "../../../bun/net/poller.ts";
import { Alarm, checkpoint, enter, leave, Neighbour } from "../loop.ts";
import { Box, Progress, Request, Work } from "./shared.ts";
import { allEnvs, local } from "./env.ts";
import { backTo, begin } from "./handles.ts";
import { C, latest, libc, lock, peek, swap, unlock } from "./memory.ts";
import { beginWalk, Closed, expire, Handle, unlink, walkOn } from "./uv-loop.ts";
import { clock, Errno, failure } from "./uv.ts";

function callBack(f: u64, a: u64, b: u64 = 0n): void {
  if (f === 0n) return;
  const mark = begin();
  callForeignWith(f, a, b, 0n, 0n);
  backTo(mark);
  for (const env of allEnvs()) if (env.barred !== 0) env.report();
}

function asEvent(f: u64, a: u64, b: u64 = 0n): void {
  enter();
  callBack(f, a, b);
  leave();
  checkpoint();
}

function walk(list: u32): void {
  if (peek(local.box, list) === 0n) return;
  beginWalk(local.common, local.box, list);
  for (let h = walkOn(local.common, local.box, list); h !== 0n; h = walkOn(local.common, local.box, list)) asEvent(peek(h, Handle.Callback), h);
}

let isCheckDue = false;

export function pass(): void {
  const { common, box } = local;
  swap(box, Box.IsPassDue, 0n);
  if (!local.isStopped) beginWalk(common, box, Box.Asyncs);
  enter();
  for (let h = walkOn(common, box, Box.Asyncs); h !== 0n; h = walkOn(common, box, Box.Asyncs)) {
    if (swap(h, Handle.Pending, 0n) === 0n) continue;
    isCheckDue = true;
    callBack(peek(h, Handle.Callback), h);
  }
  leave();
  checkpoint();
  lock(common, box, Box.Lock);
  let next = swap(box, Box.Closing, 0n);
  unlock(common, box, Box.Lock);
  for (let it = next; it !== 0n; it = next) {
    const [f, handle] = [peek(it, Closed.Callback), peek(it, Closed.Handle)];
    next = peek(it, Closed.Next);
    libc(common, C.Free, it);
    loop.alive--;
    asEvent(f, handle);
  }
}

export function completeRequest(letter: u64): void {
  const request = peek(letter, Work.Data);
  libc(local.common, C.Free, letter);
  loop.alive--;
  if (local.isStopped) return;
  const wasCancelled = swap(request, Request.State, u64(Progress.Running)) === u64(Progress.Cancelled);
  isCheckDue = true;
  asEvent(peek(request, Request.After), request, wasCancelled ? failure(Errno.Cancelled) : 0n);
}

class Due extends Alarm {
  constructor(
    private readonly handle: u64,
    readonly start: u64,
  ) {
    super();
  }

  outlastsScripts(): boolean {
    return true;
  }

  ring(): void {
    setAlarms();
    if (alarms.get(this.handle) !== this) return;
    expire(local.common, local.box, this.handle);
    callBack(peek(this.handle, Handle.Callback), this.handle);
  }
}

const alarms = new Map<u64, Due>();

function setAlarms(): void {
  const { common, box } = local;
  if (peek(box, Box.HasOtherTimers) === 0n) return;
  swap(box, Box.HasOtherTimers, 0n);
  const old = new Map<u64, Due>(alarms);
  const now = clock(common);
  alarms.clear();
  lock(common, box, Box.Lock);
  for (let t = peek(box, Box.Timers); t !== 0n; t = peek(t, Handle.Next)) {
    const known = old.get(t);
    const isCurrent = known?.start === peek(t, Handle.Start);
    const alarm = known !== undefined && isCurrent ? known : new Due(t, peek(t, Handle.Start));
    if (isCurrent) old.delete(t);
    else openFor(null, () => alarm.set(Number(wrapI64(peek(t, Handle.Due) - now)) / 1e6));
    alarms.set(t, alarm);
  }
  unlock(common, box, Box.Lock);
  for (const alarm of old.values()) alarm.silence();
}

export function dropTimers(): void {
  lock(local.common, local.box, Box.Lock);
  while (peek(local.box, Box.Timers) !== 0n) unlink(peek(local.box, Box.Timers));
  unlock(local.common, local.box, Box.Lock);
}

export class Turns extends Neighbour {
  hasNews(): boolean {
    if (peek(local.box, Box.MoreAlive) !== 0n) loop.alive += int(wrapI64(swap(local.box, Box.MoreAlive, 0n)));
    return latest(local.box, Box.First) !== 0n;
  }

  beforePoll(): boolean {
    const box = local.box;
    const mustCheck = isCheckDue && peek(box, Box.Checks) !== 0n;
    isCheckDue = false;
    walk(Box.Idles);
    walk(Box.Prepares);
    setAlarms();
    return mustCheck || peek(box, Box.Idles) !== 0n;
  }

  afterPoll(): void {
    walk(Box.Checks);
    setAlarms();
  }
}
