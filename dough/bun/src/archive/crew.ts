"use on demand";
import { nanoseconds } from "../../rust/system.ts";
import { PackingAsWork_2, ReadExtractionAsWork_2, ReadReadingAsWork_2 } from "../ahead.ts";
import type { Extraction, Reading } from "./zip/read.ts";
import type { Packing } from "./zip/write.ts";
import { invite, isOver, lead } from "../model/archive/crew.ts";
import type { Instant } from "../model/std/time.ts";
import type { Condition } from "../threading/condition.ts";
import type { GuardedBy } from "../threading/guarded.ts";

export abstract class Work {
  abstract run(a: Shift): void;
}
export class State implements Value {
  constructor(
    /** Gone when it is too late to join. */
    public work: Work | null,
    /** Those who help, or have been asked to. */
    public invited: usize,
    public helping: usize,
    public hasMoreToBegin: boolean,
  ) {}

  moved(): State {
    return new State(this.work, this.invited, this.helping, this.hasMoreToBegin);
  }
}

export class Crew implements Value {
  constructor(
    readonly state: Inline<Pinned<GuardedBy<Pinned<State>, State>>>,
    readonly changed: Condition,
  ) {}
}

export class Shift implements Value {
  constructor(
    readonly crew: Pinned<Crew>,
    /** `null` on the calling thread. */
    readonly started: Instant | null,
  ) {}
}

export function help(crew: Pinned<Crew>): void {
  const state = crew.state.lock();
  let stateLives = true;
  try {
    const work = state.unsynchronizedValue.work;
    if (work === null) return;
    state.unsynchronizedValue.helping++;
    stateLives = false;
    state.drop();
    const shift = new Shift(crew, nanoseconds(true));
    work.run(shift);
    const mayHaveLeftSome = isOver(shift);
    const crewState = crew.state.lock();
    crewState.unsynchronizedValue.helping--;
    crewState.unsynchronizedValue.invited--;
    crewState.unsynchronizedValue.hasMoreToBegin ||= mayHaveLeftSome;
    crewState.drop();
    if (mayHaveLeftSome) {
      invite(shift, 1);
      return;
    }
    crew.changed.notifyOne();
    return;
  } finally {
    if (stateLives) state.drop();
  }
}

export function workTogether(work: Pinned<Packing>, helpers: usize): Pinned<Packing> {
  "use inline";
  lead(new PackingAsWork_2(work), helpers);
  return work;
}

export function workTogether_ReadExtraction(work: Pinned<Extraction>, helpers: usize): Pinned<Extraction> {
  "use inline";
  lead(new ReadExtractionAsWork_2(work), helpers);
  return work;
}

export function workTogether_ReadReading(work: Pinned<Reading>, helpers: usize): Pinned<Reading> {
  "use inline";
  lead(new ReadReadingAsWork_2(work), helpers);
  return work;
}
