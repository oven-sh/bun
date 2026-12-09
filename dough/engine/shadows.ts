"use dough";
// Copies of the process that are watched in its place: see nucleus/README.md, "Shadows"
import { awaitShadows, castShadow, environment, excused, getenv, Launch, Path, sys, whenResumed } from "dough";
import { closeSync, openSync, writeSync } from "node:fs";
import { Lines } from "../bun/net/lines.ts";
import { beginToHear, prepareEcho } from "../bun/sys/echo.ts";
import { remove, tellOthers, wasOpened } from "./index.ts";

export const shadowing = { isOn: false, hasLoadedCode: false, /** The system, for files or processes */ hasAsked: false, isPossible: (isBusy: boolean): boolean => false, getsReady: (): boolean => false, turns: (): int => 0, events: (): int => 0, away: (isWaiting: boolean): number => 0, measure: (does: boolean): void => {}, isAwaited: (): boolean => false, begin: (isFromTheStart: boolean): void => {} };

export const enum Guise {
  Program,
  /** It runs along, and talks to the compiler. */
  Scout,
  /** It runs along too, and only says what it has seen. */
  Student,
  /** It begins at the beginning when the program has ended, and is for the next run. */
  Trainee,
  /** It finds out how long the program takes with the addition, or without. */
  Racer,
}

/** Seconds */
export const LONGEST_LIFE = 900;

/** To see what becomes of them */
const TELLS = getenv("DOUGH_TELL") === "all";

/** It is locked for as long as anybody has it open. */
export function openReport(path: string): Lines {
  const opened = sys.open(-100, Path.of(path)!, 0o2000301, 0o600);
  if (typeof opened === "number") return new Lines(null);
  using file = opened;
  return sys.lockWhole(file, 2) === 0 ? Lines.like(file.number) : new Lines(null);
}

let kept = new Lines(null);

/** Whether this process is the shadow now. It can write to `report` under the name `alias`, and make files in `work`. */
function cast(report: Lines, alias: string, others: i32[], work: string, isIdle: boolean, hasTime: boolean): int {
  const numbers = [report.number, ...others];
  const me = numbers.includes(-1) ? -1 : castShadow([...numbers, TELLS ? 2 : -1], work, LONGEST_LIFE, isIdle, hasTime);
  if (me !== 1) report.close();
  if (me !== 1) return me;
  kept = report;
  wasOpened(alias, report.number);
  shadowing.isOn = true;
  tellOthers("");
  shadowing.begin(others.length === 0);
  return me;
}

/** The line to the other one, if there is a scout */
export function castScout(kept: i32, work: string, report: string, alias: string, isIdle: boolean, hasTime: boolean = false): Lines | null {
  const pair = Lines.pair();
  if (pair.length === 0) return null;
  const me = cast(openReport(report), alias, [pair[1].number, kept], work, isIdle, hasTime);
  for (const [end, line] of pair.entries()) if (end !== me) line.close();
  return me < 0 ? null : pair[me];
}

export function castStudent(work: string, report: string, alias: string): Lines | null {
  const heard = prepareEcho(work + "/echo");
  remove(work + "/echo");
  const isPolite = getenv("DOUGH_PUSHY") === undefined, other = castScout(heard, work, report, alias, isPolite, isPolite);
  if (shadowing.isOn) beginToHear();
  return other;
}

const GIVEN = 3;
const directoryAtFirst = { path: "" };

/** Before the process has done anything. What a trainee has been told. */
export function becomeTraineeIfTold(alias: string): string | undefined {
  directoryAtFirst.path = excused(() => process.cwd());
  const told = getenv("DOUGH_TRAINEE");
  if (told !== undefined && cast(Lines.like(GIVEN), alias, [], "", true, getenv("DOUGH_PUSHY") === undefined) !== 1) process.exit(0);
  return told;
}

export const REHEARSES = "rehearses";

/** The same for who goes ahead to see whether native code traps. What it prints is read. */
export function rehearseIfTold(): void {
  const seconds = getenv("DOUGH_REHEARSE");
  if (seconds === undefined) return;
  if (castShadow([1, 2], "", Number(seconds) >>> 0, false, false) !== 1) awaitShadows(), process.exit(0);
  console.error(REHEARSES);
  shadowing.isOn = true;
  shadowing.begin(true);
}

export function directoryAtStart(): string {
  return directoryAtFirst.path;
}

whenResumed(() => void (directoryAtFirst.path &&= process.cwd()));

/** Another host would run the program in earnest. */
export function knowsOfTrainees(): boolean {
  return directoryAtFirst.path !== "";
}

export const forTrainees: string[] = [];

/** The same command once more */
export function startTrainee(report: Lines, told: string): void {
  const nothing = openSync("/dev/null", 0o2000002);
  using launch = new Launch();
  for (const fd of [nothing, nothing, TELLS ? 2 : nothing, report.number]) launch.share(fd);
  launch.start("/proc/self/exe", process.argv.slice(1), [...forTrainees, ...environment(), "DOUGH_TRAINEE=" + told], directoryAtFirst.path, { isDetached: true, user: -1, group: -1 });
  closeSync(nothing);
  report.close();
}

const RECORD = 64;

/** Several share the file. */
export function writeRecord(place: int, text: string): void {
  writeSync(kept.number, new TextEncoder().encode(text.padEnd(RECORD - 1) + "\n"), 0, RECORD, place * RECORD);
}

const used = new BigInt64Array(18);

/** Milliseconds */
export function processorTime(isOfThread: boolean = false): number {
  sys.usage(isOfThread ? 1 : 0, used);
  return Number(used[0] + used[2]) * 1000 + Number(used[1] + used[3]) / 1000;
}
