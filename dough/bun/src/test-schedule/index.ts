"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { Pulled, Vec, mappedList, pinned } from "../../rust/vec.ts";
import { i64, swap, u64, wrapU64 } from "dough";

function equalsPhase(phase: Phase, phase2: Phase): boolean {
  switch (phase.kind) {
    case PhaseKind.Starting:
      return phase2.kind === PhaseKind.Starting;
    case PhaseKind.Running:
      return phase2.kind === PhaseKind.Running && phase.file === phase2.file && phase.sinceMs === phase2.sinceMs;
    case PhaseKind.WaitingForRoom:
      return phase2.kind === PhaseKind.WaitingForRoom;
    case PhaseKind.Idle:
      return phase2.kind === PhaseKind.Idle;
  }
}

export class TestFile implements Value {
  constructor(
    readonly path: Bytes,
    /** Megabytes by which its worker grew in an earlier compiled run. Most files take next to nothing, so one without a record has 0. */
    readonly growth: u64,
  ) {}
}

export function isHeavy(growth: u64): boolean {
  return growth > 0x400n;
}

/** What a slot that has run out of files takes from another. */
export const enum StealKind {
  /** Of the longest queue. Neighbours share imports, so both keep a contiguous range. */
  BackHalf,
  /** The next file of the queue with the most time left. Queues are sorted slowest first. */
  Slowest,
}
export type Steal = { readonly kind: StealKind.BackHalf } | { readonly kind: StealKind.Slowest; readonly costs: Pinned<Vec<u64>> };

export const enum PhaseKind {
  /** No process, or one that has not said that it is ready. */
  Starting,
  Running,
  /** Only heavy files are left for it, and there is no room for one. */
  WaitingForRoom,
  /** Between two files. It stays so once its `Free` is spent on a shutdown or dropped. */
  Idle,
}
export type Phase =
  | { readonly kind: PhaseKind.Starting }
  | { readonly kind: PhaseKind.Running; readonly file: usize; readonly sinceMs: i64 }
  | { readonly kind: PhaseKind.WaitingForRoom }
  | { readonly kind: PhaseKind.Idle };

/** The file, and when it was handed out. */
export function phaseRunning(self: Phase): [usize, i64] | null {
  "use inline";
  if (self.kind === PhaseKind.Running) return [self.file, self.sinceMs];
  return null;
}

export function phaseFile(self: Phase): usize | null {
  const running2 = phaseRunning(self);
  if (running2 === null) return null;
  return running2[0];
}

/** A slot that has just come free. No other can be given a file. */
export type Free = usize;

export const enum NextKind {
  Run,
  Wait,
  ShutDown,
}
export type Next =
  { readonly kind: NextKind.Run; readonly value: usize } | { readonly kind: NextKind.Wait } | { readonly kind: NextKind.ShutDown };

export class Slot implements Value {
  constructor(
    public phase: Phase,
    /** Of `files`. None of them has been handed out, so their order is free. */
    public queue: [usize, usize],
  ) {}
}

export class Schedule implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<TestFile>>>,
    readonly slots: Inline<Pinned<Vec<Pinned<Slot>>>>,
    public steal: Steal,
    /** A run needs room for its heaviest file, so heavy files that took no more together may run at once. */
    readonly roomForHeavy: u64,
    /** What the other slots take together where each runs an average file. */
    readonly roomBesideHeavy: u64,
    /** One that a thief begins its half with is not chosen, so it stays in the count. */
    public heavyFilesToChoose: usize,
  ) {}

  moved(): Schedule {
    return new Schedule(
      this.files.moved(),
      this.slots.moved(),
      this.steal,
      this.roomForHeavy,
      this.roomBesideHeavy,
      this.heavyFilesToChoose,
    );
  }

  /** One queue per slot. Together they hold each of `files` once. */
  static new(files: Pinned<Vec<TestFile>>, queues: Pinned<Vec<[usize, usize]>>, steal: Steal): Pinned<Schedule> {
    const growths = (): Lasting<u64[]> => {
      return mappedList<TestFile, u64>(files.all(), item => item.growth).all();
    };
    const otherSlots = u64(Math.max(queues.length - 1, 0));
    const slot = (queue: [usize, usize]): Pinned<Slot> => new Slot({ kind: PhaseKind.Starting }, queue);
    const left = growths();
    let best: u64 | null = null;
    let top: u64 | null = null;
    for (const item of left) {
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    const roomForHeavy = best ?? 0n;
    const left2 = growths();
    let sum: u64 = 0n;
    for (const item of left2) sum += item;
    const roomBesideHeavy: u64 = wrapU64(sum * otherSlots) / u64(Math.max(files.length, 1));
    const left3 = growths();
    let heavyFilesToChoose = 0;
    for (const item of left3) {
      if (!isHeavy(item)) continue;
      heavyFilesToChoose++;
    }
    const all = queues.all();
    const vec = pinned(new Vec<Pinned<Slot>>());
    vec.reserve(all.length);
    for (const item of all) vec.push(slot(item));
    return new Schedule(files.moved(), /* slots */ vec.moved(), steal, roomForHeavy, roomBesideHeavy, heavyFilesToChoose);
  }

  path(this: Pinned<Schedule>, file: usize): Bytes {
    return this.files.room[file].path;
  }

  phase(this: Pinned<Schedule>, slot: usize): Phase {
    return this.slots.room[slot].phase;
  }

  hasQueued(this: Pinned<Schedule>): boolean {
    "use inline";
    return this.slots.all().some(x => !(x.queue[0] >= x.queue[1]));
  }

  /** For a run that cannot go on: the next file that nobody will run. */
  giveUpQueued(this: Pinned<Schedule>): usize | null {
    const all = this.slots.all();
    let found: usize | null = null;
    for (const item of all) {
      const range = item.queue;
      if (range[0] < range[1]) {
        item.queue = [range[0] + 1, range[1]];
        const x: usize | null = range[0];
        if (x !== null) {
          found = x;
          break;
        }
      }
    }
    return found;
  }

  ready(this: Pinned<Schedule>, slot: usize): Free | null {
    return this.free(slot, { kind: PhaseKind.Starting });
  }

  askAgain(this: Pinned<Schedule>, slot: usize): Free | null {
    return this.free(slot, { kind: PhaseKind.WaitingForRoom });
  }

  /** With the time at which `file` was handed out. `null` unless `slot` runs it. */
  finish(this: Pinned<Schedule>, slot: usize, file: usize): [Free, i64] | null {
    const running2 = phaseRunning(this.phase(slot));
    if (running2 === null) return null;
    const sinceMs = running2[1];
    const free = this.free(slot, { kind: PhaseKind.Running, file, sinceMs });
    if (free === null) return null;
    return [free, sinceMs];
  }

  free(this: Pinned<Schedule>, slot: usize, from: Phase): Free | null {
    "use inline";
    if (equalsPhase(this.slots.room[slot].phase, from)) {
      this.slots.room[slot].phase = { kind: PhaseKind.Idle } as Phase;
      return slot;
    }
    return null;
  }

  /** The process of `slot` is gone. The caller accounts for what it was at. */
  vacate(this: Pinned<Schedule>, slot: usize): Phase {
    "use inline";
    const old = this.slots.room[slot].phase;
    this.slots.room[slot].phase = { kind: PhaseKind.Starting } as Phase;
    return old;
  }

  assign(this: Pinned<Schedule>, given: Free, sinceMs: i64): Next {
    const queue = this.slots.room[given].queue;
    const hasOwn = queue[0] < queue[1];
    const owner = hasOwn ? given : this.victim();
    if (owner === null) return { kind: NextKind.ShutDown };
    const file = this.steal.kind === StealKind.BackHalf && owner !== given ? this.stealBackHalf(given, owner) : this.takeFrom(owner);
    let phase: Phase;
    let next: Next;
    if (file !== null) {
      phase = { kind: PhaseKind.Running, file, sinceMs };
      next = { kind: NextKind.Run, value: file };
    } else {
      phase = { kind: PhaseKind.WaitingForRoom };
      next = { kind: NextKind.Wait };
    }
    this.slots.room[given].phase = phase;
    return next;
  }

  /** The first file of the half, whatever its growth. */
  stealBackHalf(this: Pinned<Schedule>, thief: usize, victim: usize): usize | null {
    const range = this.slots.room[victim].queue;
    const stolen: [usize, usize] = [
      this.slots.room[victim].queue[0] + Math.trunc(Math.max(range[1] - range[0], 0) / 2),
      this.slots.room[victim].queue[1],
    ];
    this.slots.room[victim].queue = [this.slots.room[victim].queue[0], stolen[0]];
    this.slots.room[thief].queue = stolen;
    const range2 = this.slots.room[thief].queue;
    if (range2[0] < range2[1]) {
      this.slots.room[thief].queue = [range2[0] + 1, range2[1]];
      return range2[0];
    }
    return null;
  }

  /** The first of the slots that have the most left. It need not have a process yet. */
  victim(this: Pinned<Schedule>): usize | null {
    const queue = (slot: usize): [usize, usize] => this.slots.room[slot].queue;
    const end = this.slots.length;
    let best: usize | null = null;
    let top: u64 | null = null;
    for (let item = 0; item < end; item++) {
      const queue2 = queue(item);
      if (!!(queue2[0] >= queue2[1])) continue;
      const steal = this.steal;
      let x: u64;
      if (steal.kind === StealKind.BackHalf) {
        const range = queue(item);
        x = u64(Math.max(range[1] - range[0], 0));
      } else {
        const costs = steal.costs;
        const [from, to]: [usize, usize] = queue(item);
        let sum: u64 = 0n;
        for (let i = from; i < to; i++) sum += costs.room[i];
        x = sum;
      }
      if (top === null || orderOf(top, x) < 0) {
        best = item;
        top = x;
      }
    }
    return best;
  }

  takeFrom(this: Pinned<Schedule>, owner: usize): usize | null {
    if (isHeavy(this.roomForHeavy)) {
      const queue = this.slots.room[owner].queue;
      const next = this.chooseByGrowth(queue);
      if (next === null) return null;
      if (isHeavy(this.files.room[next].growth)) this.heavyFilesToChoose = Math.max(this.heavyFilesToChoose - 1, 0);
      swap(this.files.room, queue[0], next);
      const steal = this.steal;
      if (steal.kind === StealKind.Slowest) swap(steal.costs.room, queue[0], next);
    }
    const range = this.slots.room[owner].queue;
    if (range[0] < range[1]) {
      this.slots.room[owner].queue = [range[0] + 1, range[1]];
      return range[0];
    }
    return null;
  }

  /** While heavy files run or are left: one that has room, else the first that fits beside them, else the lightest unless it is heavy. */
  chooseByGrowth(this: Pinned<Schedule>, queue: [usize, usize]): usize | null {
    const [from, end] = queue;
    const all = pinned(new Vec<usize>());
    all.reserve(Math.max(end - from, 0));
    for (let item = from; item < end; item++) all.push(item);
    const queue2 = new Pulled<usize>(all.all());
    const growth = (file: usize): u64 => this.files.room[file].growth;
    const running = (): Lasting<u64[]> => {
      const slots = this.slots.all();
      const vec = pinned(new Vec<u64>());
      for (const slot of slots) {
        const running2 = phaseRunning(slot.phase);
        if (running2 === null) continue;
        vec.push(growth(running2[0]));
      }
      return vec.all();
    };
    const left = running();
    let sum: u64 = 0n;
    for (const item of left) {
      if (!isHeavy(item)) continue;
      sum += item;
    }
    if (sum === 0n && this.heavyFilesToChoose === 0) return queue2.has() ? queue2.take() : null;
    const isLight = (file: usize): boolean => !isHeavy(growth(file));
    const left2 = running();
    let sum2: u64 = 0n;
    for (const item of left2) {
      if (isHeavy(item)) continue;
      sum2 += item;
    }
    const hasRoom = (file: usize): boolean => !isLight(file) && wrapU64(sum + growth(file)) <= this.roomForHeavy;
    const fits = (file: usize): boolean => isLight(file) && wrapU64(sum2 + growth(file)) <= this.roomBesideHeavy;
    const cursor = queue2.clone();
    let found: usize | null = null;
    while (!!cursor.has()) {
      const item = cursor.take();
      if (hasRoom(item)) {
        found = item;
        break;
      }
    }
    const result = found;
    let x: usize | null;
    if (result !== null) {
      x = result;
    } else {
      const cursor = queue2.clone();
      let found: usize | null = null;
      while (!!cursor.has()) {
        const item = cursor.take();
        if (fits(item)) {
          found = item;
          break;
        }
      }
      x = found;
    }
    if (x !== null) return x;
    let best: usize | null = null;
    let top: u64 | null = null;
    while (!!queue2.has()) {
      const item = queue2.take();
      const key = growth(item);
      if (top === null || orderOf(key, top) < 0) {
        best = item;
        top = key;
      }
    }
    return best !== null && isLight(best) ? best : null;
  }
}
