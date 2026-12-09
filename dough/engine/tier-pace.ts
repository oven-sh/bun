"use dough";
// How far a program has got by when. Where there is the same to do as in a run without an addition, it meets the same functions after the same work.
import { getenv, heapMade } from "dough";
import { writeFileSync } from "node:fs";
import { Compiled, generations, linesIn, lookUpSoon, processorTime, shadowing } from "./index.ts";
import { command, hasBegunWithOwn, name, startedAt, succeeds, tell, trial } from "./tier-places.ts";

/** The command. Then for each function that has first been called after a while: ms of a processor, and KB that had been made by then */
const PACE = ".pace";
const MOST = 4000;
/** In ms */
const A_WHILE = Number(getenv("DOUGH_PACE_FROM") ?? 500);
const STRETCH = 2 * A_WHILE;
const ENOUGH = 6 * A_WHILE;
const SLOWER = Number(getenv("DOUGH_SLOWER") ?? 1.15);

const marks: string[] = [];
let former: Map<string, string> | null = null;
const last = { busy: 0 as number, made: 0 as number, busyThen: 0 as number, madeThen: 0 as number };
let took: number = 0;
let tookThen: number = 0;
export let isBehind = false;

export function noteFirstUse(c: Compiled): void {
  if (performance.now() - startedAt < A_WHILE || trial > 0 || shadowing.isOn || c.code.source.isInternal) return;
  if (generations.current === 0 && marks.length < MOST) marks.push(c.brief + " " + Math.trunc(processorTime()) + " " + Math.trunc(heapMade() / 1024));
  if (!hasBegunWithOwn || c.entry % 2 === 1 || isBehind) return;
  former ??= formerMarks();
  const [, busyThen, madeThen] = former.get(c.brief)?.split(" ").map(n => Number(n)) ?? [0, 0, 0];
  if (busyThen - last.busyThen < STRETCH) return;
  const busy = processorTime(), made = heapMade() / 1024, part = (made - last.made) / (madeThen - last.madeThen);
  // It has been compiled ahead of its time.
  if (part < LEAST_MADE) return;
  if (isAsMuch(part)) [took, tookThen] = [took + busy - last.busy, tookThen + busyThen - last.busyThen];
  tell(["is where it was after", busyThen, "ms, has made", part.toFixed(2), "times as much, and has taken", Math.trunc(took), "for", tookThen].join(" "));
  last.busy = busy;
  last.made = made;
  last.busyThen = busyThen;
  last.madeThen = madeThen;
  isBehind = tookThen > ENOUGH && took > SLOWER * tookThen;
  if (isBehind) lookUpSoon();
}

function formerMarks(): Map<string, string> {
  const [then, ...lines] = [...linesIn(name + PACE), ""];
  return new Map<string, string>((then === command ? lines : []).map<[string, string]>(line => [line.split(" ")[0], line]));
}

/** Copies do without some of it, and plaits without other things. */
const LEAST_MADE = 0.5;

export function isAsMuch(partMade: number): boolean {
  return partMade >= LEAST_MADE && partMade < 2;
}

export function notePace(): void {
  if (marks.length > 0 && processorTime() > ENOUGH) succeeds(() => writeFileSync(name + PACE, [command, ...marks].join("\n")));
}
