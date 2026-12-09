// The loop of bun/net within that of the library
import { sys } from "dough";
import { hasTasks, Leaves, loop, wait, Watched } from "../../bun/net/poller.ts";
import { $asTask } from "./timers.ts";

/** It only ends the wait. */
class Bell extends Watched {
  ready(events: u32): void {}
}

const news: (() => void)[] = [];
let isInTurn = false;

/** What the program hears of in a turn is a task of its own. */
export function $tellLater(run: Own<() => void>): void {
  if (isInTurn) $asTask(run);
  else news.push(run);
}

export function $tellAll(): void {
  if (news.length > 0) for (const run of news.splice(0)) run();
}

export function $below(work: () => void): void {
  work();
  $tellAll();
}

export function $hasErrands(): boolean {
  return loop.alive > 0 || hasTasks();
}

/** `rows` as for `sys.pollNumbers` */
export function $takeTurn(rows: Int32Array, ms: number): void {
  const bells: Bell[] = [], asked = rows.slice(), waits = ms !== 0 && sys.pollNumbers(rows, 0) === 0;
  for (let i = 0; waits && i < asked.length; i += 2) {
    const copy = asked[i] < 0 ? -1 : sys.duplicate(asked[i], 1030, 3);
    if (typeof copy !== "number") bells.push(new Bell(copy)), bells.at(-1)!.want(asked[i + 1] >>> 0);
  }
  isInTurn = true;
  wait(!waits ? 0 : ms < 0 ? 1000 : Math.min(ms, 1000), Leaves.None);
  isInTurn = false;
  for (const bell of bells) bell.abandon();
  if (bells.length > 0) sys.pollNumbers(rows, 0);
}
