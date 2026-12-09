"use on demand";
import { nanoseconds } from "../../../rust/system.ts";
import { isInTask } from "../../../rust/threads.ts";
import { u64, wrapU64 } from "dough";

export type Timer = u64;

export function timerStart(): Timer {
  "use inline";
  return isInTask() ? 0n : nanoseconds(true);
}

export function timerRead(self: Timer): u64 {
  return wrapU64(nanoseconds(true) - self);
}

export function timerReset(self: Timer): Timer {
  "use inline";
  self = nanoseconds(true);
  return self;
}
