"use dough";
// When the compiler's own memory is collected. What a round makes lasts as long as the round, or is not worth looking for.
import { beginOneGo, collectGarbage, collectYoung, endOneGo, heapInUse, heapLeft, heapMade, wipeNativeStack } from "dough";

let going: i32 = -1;
let room: u32 = 0;
let madeBefore: number = 0;
let lasting = 0;

function hold(bytes: u32): void {
  going = beginOneGo((room = bytes));
  madeBefore = heapMade();
}

export function letCollect(): void {
  if (going >= 0) endOneGo(room, going);
  going = -1;
}

/** Where much has just become garbage, which the collector cannot know. */
export function clearUp(): void {
  if (heapInUse() <= 1 << 29) return;
  collectGarbage();
  lasting = heapLeft();
}

export function beginRound(): void {
  wipeNativeStack();
  collectYoung();
  clearUp();
  hold(1 << 30);
}

export function endOfLooks(): void {
  const isHeld = going >= 0;
  letCollect();
  clearUp();
  if (isHeld) hold(1 << 28);
}

export function isHeld(): boolean {
  return going >= 0;
}

/** `share`: of the room, what may be needed until the next time */
export function breathe(share: number): void {
  if (going < 0 || heapMade() - madeBefore < room * (1 - share)) return;
  letCollect();
  if (heapLeft() > lasting * 2 + (1 << 29)) clearUp();
  else collectYoung();
  hold(room);
}
