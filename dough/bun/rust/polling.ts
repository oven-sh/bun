// Descriptors that translated code waits for. They are in a set of their own, which the loop of the host waits for.
import { Descriptor, sys, u64 } from "dough";
import { KeepAlive, loop, raised, Ready, Watched } from "../net/poller.ts";
import { unreachable } from "./core.ts";

const found = new Uint32Array(3 * 64);
const change = new Uint32Array(3);
let tell: (fd: i32, events: u32) => void = () => {};

class Set extends Watched {
  ready(): void {
    const poll = this.descriptor();
    const count = poll === null ? 0 : sys.poll(poll, found, 0);
    const all = found.slice(0, 3 * Math.max(count, 0));
    try {
      for (let i = 0; i < count; i++) tell(all[3 * i + 1] | 0, all[3 * i]);
    } catch {
      unreachable();
    }
  }
}

let set: Set | null = null;
let alive = new KeepAlive();
let awaited = 0;

class OwnBell extends Watched {
  private readonly count = new Uint8Array(8);

  ready(): void {
    sys.read(this.descriptor()!, this.count);
  }
}

const one = new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0]);
let clapper = -1;
let busy = new KeepAlive();

/** Whether there is one */
export function hangOwnBell(): boolean {
  if (clapper >= 0) return true;
  const fd = sys.newEvent(0, 0o2004000);
  if (typeof fd === "number") return false;
  const copy = sys.duplicate(fd.number, 1030, 3), bell = new OwnBell(raised(fd));
  bell.giveTo(null);
  if (typeof copy !== "number") clapper = copy.toNumber();
  if (bell.want(Ready.ToRead) === 0) loop.bystanders++;
  else clapper = -1;
  return clapper >= 0;
}

export const ringOwnBell = (): void => void Descriptor.lend(clapper, fd => sys.write(fd, one));
export const waitForTheBell = (yes: boolean): void => busy.set(yes);

export function keepAlive(yes: boolean): void {
  "use first";
  alive.set(yes);
}

let depth = 0, seen = 0, hidden = 0;

/** Turns of the loop, without those in which translated code has waited */
export const countOfTurns = (): u64 => u64(depth > 0 ? seen : loop.turns + loop.drains - hidden);

export function unseen(wait: () => void): void {
  if (depth++ === 0) seen = loop.turns + loop.drains - hidden;
  try {
    wait();
  } finally {
    if (--depth === 0) hidden = loop.turns + loop.drains - seen;
  }
}

export function whenReady(then: Own<(fd: i32, events: u32) => void>): void {
  "use first";
  tell = then;
}

function changeSet(how: i32, number: i32, events: u32): int {
  "use first";
  if (set === null) {
    const made = sys.newPoll(0o2000000);
    if (typeof made === "number") return made;
    set = new Set(made);
    set.giveTo(null);
    if (set.want(Ready.ToRead) === 0) loop.bystanders++;
  }
  if (how < 1 || how > 3) return -9;
  change[0] = events;
  change[1] = number >>> 0;
  const all = set, what = how;
  return Descriptor.lend(number, fd => sys.changePoll(all.descriptor()!, what, fd, change));
}

export function changeWatching(how: i32, number: i32, events: u32): int {
  "use first";
  const result = changeSet(how, number, events);
  if (result < 0 || how === 3) return result;
  const before = awaited;
  awaited = Math.max(awaited + (how === 1 ? 1 : -1), 0);
  if ((before === 0) !== (awaited === 0)) loop.bystanders += before === 0 ? -1 : 1;
  return result;
}

/** Nobody waits for it. */
export const watchAside = (number: i32, yes: boolean): void => void changeSet(yes ? 1 : 2, number, Ready.ToRead);
