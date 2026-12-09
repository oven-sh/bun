"use dough";
import { environment, excused, getenv, Launch, pathOfProgram, sleep, sys } from "dough";
import { closeSync, existsSync, openSync, readFileSync, unlinkSync } from "node:fs";
import { Lines } from "../../bun/net/lines.ts";
import * as E from "../index.ts";
import { ageOf, RACE } from "../tier-places.ts";
import { readText } from "./resolve.ts";

// How native code is tried before it is used. See guests.ts.

export const OVERDUE = -3;
/** In ms */
const PATIENCE = 900000;

export const self = (): string => excused(() => pathOfProgram());
export const SURVEY = "survey";
export const ANY = "*";
export const PLAIN = "plain";
export const START = "start";
export const MISS = "missed: ";
export const TRAP = "trap: ";

export function run(args: string[], log: string, variables: string[] = environment(), complaints: string = log): int {
  using launch = new Launch();
  const said = openSync(log, 0o2001102, 0o600), others = complaints === log ? said : openSync(complaints, 0o2000001);
  for (const fd of [said, said, others]) launch.share(fd);
  const pid = launch.start(args[0], args, variables, "", { isDetached: false, user: -1, group: -1 });
  closeSync(said);
  if (others !== said) closeSync(others);
  return codeOf(pid);
}

/** By who has been waited for last */
const used = new BigInt64Array(18);

export function hasEnded(pid: i32): boolean {
  return sys.waitForNumber(pid, new Int32Array(1), 1, used) !== 0;
}

function codeOf(pid: i32): int {
  const opened = pid < 0 ? pid : sys.openProcess(pid);
  if (typeof opened === "number") return -1;
  using child = opened;
  const info = new Int32Array(32), isOver = sys.pollNumbers(new Int32Array([child.number, 1]), PATIENCE) === 0;
  if (isOver) sys.kill(pid, 9);
  while (sys.waitFor(3, child, info, 4, used) === -4);
  return isOver ? OVERDUE : info[2] === 1 ? info[6] : -1;
}

const SECONDS = Number(getenv("DOUGH_SECONDS") ?? 4);

/** Once more, if it is a file */
export function openInput(): i32 {
  const about = new BigInt64Array(18), isFile = sys.describeNumberBriefly(0, about) === 0 && (about[3] & 0o170000n) === 0o100000n;
  return openSync(isFile && existsSync("/proc/self/fd/0") ? "/proc/self/fd/0" : "/dev/null", 0o2000000);
}

function isOfTrace(line: string): boolean {
  return line === "^" || line.startsWith("at ") || line.startsWith("Bun v") || Number(line.split(" |")[0]) > 0;
}

/** A few seconds of the program, of which nothing is noticed outside */
export class Rehearsal {
  readonly said: string[] = [];
  /** What it has printed, and what it has complained of */
  readonly texts: string[] = ["", ""];
  readonly isCut: boolean;
  /** Of the processors, in ms */
  readonly took: number;

  constructor(path: string, args: string[], trial: string, log: string) {
    const pair = Lines.pair(), nothing = openInput(), out = openSync(log, 0o2001102, 0o600), start = performance.now();
    using launch = new Launch();
    for (const fd of [nothing, out, pair[1].number]) launch.share(fd);
    const pid = launch.start(path, args, ["DOUGH_REHEARSE=" + SECONDS, "DOUGH_PART=" + trial, "DOUGH_TIER=", ...environment().filter(each => !each.startsWith("DOUGH_TELL="))], E.directoryAtStart(), { isDetached: false, user: -1, group: -1 });
    for (const fd of [nothing, out]) closeSync(fd);
    pair[1].close();
    for (let line = pair[0].next(true); line !== null; line = pair[0].next(true)) {
      if (line.startsWith(TRAP) || line.startsWith(MISS) || line === E.REHEARSES) this.said.push(line);
      else if (!isOfTrace(line.trim())) this.texts[1] += line;
    }
    codeOf(pid);
    this.took = Number(used[0] + used[2]) * 1000 + Number(used[1] + used[3]) / 1000;
    this.isCut = Math.max(performance.now() - start, this.took + 500) > SECONDS * 1000;
    this.texts[0] = readFileSync(log, "utf8");
    unlinkSync(log);
  }

  after(mark: string): string[] {
    return this.said.filter(line => line.startsWith(mark)).map(line => line.slice(mark.length));
  }

  agreesWith(other: Rehearsal): boolean {
    const agree = (a: string, b: string): boolean => a === b || (this.isCut && b.startsWith(a)) || (other.isCut && a.startsWith(b));
    return this.said.length === 0 || other.said.length === 0 || this.texts.every((text, i) => agree(text, other.texts[i]));
  }
}

/** How the program has been started, and what follows its name */
export class Command {
  private surveys: Rehearsal[] = [];
  isNoExecutable = false;
  races = false;
  lacksModule = false;
  /** Of the modules. Once they have changed, nobody wants them compiled. */
  stamps = "";
  isBrief = false;
  /** Where the tiers keep what they make of the program, and the process that they watch */
  tiers = "";
  first = 0;
  /** By what has been kept. The start of the engine does not count. */
  took: number = Infinity;
  /** How that is rehearsed */
  kept: string[] = [];
  private start: Rehearsal | null = null;
  constructor(
    readonly all: string[],
    readonly words: int,
    readonly isBehind: boolean,
    /** What is made goes into an executable. */
    readonly isCarried: boolean = false,
  ) {}

  /** As TypeScript */
  survey(nth: int, log: string): Rehearsal {
    while (this.surveys.length <= nth) this.surveys.push(new Rehearsal(self(), this.all, this.surveys.length === 0 ? SURVEY : PLAIN, log));
    return this.surveys[nth];
  }

  startOfEngine(log: string): number {
    return (this.start ??= new Rehearsal(self(), this.all, START, log)).took;
  }

  tookAsTypeScript(log: string): number {
    return this.survey(1, log).isCut ? Infinity : Math.min(this.survey(1, log).took, this.survey(2, log).took) - this.startOfEngine(log);
  }

  /** Of the time as TypeScript. They take turns, so that both have the machine as it is. */
  shareOfKept(otherwise: number, log: string): number {
    let own: number = Infinity, plain: number = Infinity;
    for (let turn = 0; turn < 3; turn++) {
      own = Math.min(own, new Rehearsal(this.kept[0], this.kept.slice(2), this.kept[1], log).took);
      if (!this.survey(1, log).isCut) plain = Math.min(plain, new Rehearsal(self(), this.all, PLAIN, log).took);
    }
    return (own - this.startOfEngine(log) * (this.kept[0] === self() ? 1 : 0.5)) / (plain < Infinity ? plain - this.startOfEngine(log) : otherwise);
  }

  /** What is left of the time as TypeScript from the second run on, and of what time. See `startRace`. */
  raceOfTiers(): number[] {
    const times = (): number[] => (readText(this.tiers + RACE) ?? "").split("\n").map(line => parseFloat(line)).filter(ms => ms > 0);
    const isToCome = (): boolean => sys.kill(this.first, 0) === 0 || ageOf(this.tiers + ".so.busy") < 90e3 || (times().length < 2 && ageOf(this.tiers + RACE) < 90e3);
    for (const end = performance.now() + 120e3; this.tiers !== "" && isToCome() && performance.now() < end; ) sleep(200);
    return this.tiers === "" ? [] : times();
  }

  /** `otherwise`: if it just prints something else, and it is not that it always does */
  lessonOf(native: Rehearsal, otherwise: string, log: string): string | undefined {
    const plain = this.survey(0, log);
    return native.after(TRAP).at(-1) ?? (native.agreesWith(plain) || this.survey(1, log).texts.join() !== plain.texts.join() ? undefined : otherwise);
  }
}
