"use on demand";
import { Pooled, Scoping, giveToPool, withScope } from "../../../rust/threads.ts";
import { only, pinned } from "../../../rust/vec.ts";
import { joinCrew, leaveCrew, prepareToPackAmongThreads, takeRoomsBack } from "../../../rust/zlib.ts";
import { Relaxed, isWithThreads, mostThreads } from "dough";
import { ENDED } from "../../ahead.ts";
import { Crew, Shift, State, type Work, help, workTogether } from "../../archive/crew.ts";
import type { Packing } from "../../archive/zip/write.ts";
import { Condition } from "../../threading/condition.ts";
import { GuardedBy } from "../../threading/guarded.ts";
import { CompressionKind } from "../../zip/compress.ts";

const IS_ALONE: Lasting<boolean[]> = only<boolean>(false);
const ROOM: Lasting<usize[]> = only<usize>(0);

/** How many have been invited before there were threads. The shift of the calling one ends with that. */
const WANTED: Lasting<usize[]> = only<usize>(0);

export function isOver(given: Shift): boolean {
  return WANTED[0] > 0;
}

export function invite(it: Shift, count: usize): void {
  const state = it.crew.state.lock();
  let stateLives = true;
  try {
    const count2 = Math.min(count, Math.max(ROOM[0] - state.unsynchronizedValue.invited, 0));
    state.unsynchronizedValue.hasMoreToBegin = true;
    if (!isWithThreads()) {
      WANTED[0] = count2;
      return;
    }
    state.unsynchronizedValue.invited += count2;
    stateLives = false;
    state.drop();
    it.crew.changed.notifyOne();
    for (let i = 0; i < count2; i++) {
      const crew = it.crew;
      giveToPool(given => {
        joinCrew();
        help(crew);
        leaveCrew();
      });
    }
    return;
  } finally {
    if (stateLives) state.drop();
  }
}

/** The encoder of zstd is not for threads. */
export function workTogetherToPack(work: Pinned<Packing>, helpers: usize): Packing {
  const given = work.settings.compression.kind === CompressionKind.Zstd;
  IS_ALONE[0] = given;
  const work2 = workTogether(work, helpers);
  IS_ALONE[0] = false;
  return work2.moved();
}

export function lead(work: Work, helpers: usize): void {
  const state = pinned(new State(work, /* invited */ 0, /* helping */ 0, /* hasMoreToBegin */ false));
  const crew = pinned(new Crew(GuardedBy.init<Pinned<State>, State>(state).moved(), Condition.default()));
  const shift = new Shift(crew, null);
  const goOn = (helpers: usize): void => {
    invite(shift, helpers);
    let state = crew.state.lock();
    let state2Lives = true;
    try {
      while (!isOver(shift) && (state.unsynchronizedValue.hasMoreToBegin || state.unsynchronizedValue.helping !== 0)) {
        const old = state.unsynchronizedValue.hasMoreToBegin;
        state.unsynchronizedValue.hasMoreToBegin = false;
        if (old) {
          state2Lives = false;
          state.drop();
          work.run(shift);
          const next = crew.state.lock();
          if (state2Lives) state.drop();
          state = next;
          state2Lives = true;
        } else {
          crew.changed.waitGuarded(state);
        }
      }
      return;
    } finally {
      if (state2Lives) state.drop();
    }
  };
  const hasRoom = !IS_ALONE[0] && prepareToPackAmongThreads();
  const given = hasRoom ? mostThreads() - 1 : 0;
  ROOM[0] = given;
  goOn(helpers);
  const wanted = Relaxed.exchange(WANTED, 0, 0);
  if (wanted > 0) {
    const run = (given: Scoping, given2: Pooled): void => {
      if (!isWithThreads()) ROOM[0] = 0;
      goOn(wanted);
      using made = crew.state.lock();
      made.unsynchronizedValue.work = null;
    };
    withScope(run);
  }
  takeRoomsBack();
  using made = ENDED.lock();
  made.unsynchronizedValue.length = 0;
}
