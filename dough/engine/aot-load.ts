"use dough";
import { beginSession, getenv, sleep, sys } from "dough";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { Lines } from "../bun/net/lines.ts";
import { claimedProcessor, comeBack } from "../bun/net/processors.ts";
import { processors } from "../compiler/verdict.ts";

/** What the processors that this process may use have had to spare, in milliseconds. That includes what has gone to those who stand back. */
function spareTime(): number {
  return timeIn([2, 4, 5]);
}

function timeIn(columns: int[]): number {
  return timesIn(columns).reduce<number>((sum, time) => sum + time, 0);
}

function timesIn(columns: int[]): number[] {
  const list = readFileSync("/proc/self/status", "utf8").split("Cpus_allowed_list:")[1].split("\n")[0].trim();
  const ranges = list.split(",").map<Gc<number[]>>(range => range.split("-").map(n => Number(n)));
  const isAllowed = (n: number): boolean => n === claimedProcessor() || ranges.some(range => n >= range[0] && n <= range[range.length - 1]);
  const lines = readFileSync("/proc/stat", "utf8").split("\n").filter(line => line.startsWith("cpu") && line[3] !== " " && isAllowed(parseInt(line.slice(3, 8))));
  return lines.map<number>(line => columns.reduce<number>((part, i) => part + 10 * Number(line.split(" ")[i]), 0));
}

/** With the one that is left to a program */
export function processorsInAll(): int {
  return processors() + (claimedProcessor() < 0 || getenv("DOUGH_PROCESSORS") !== undefined ? 0 : 1);
}

/** In ms */
const PATIENCE_WITH_A_SERVER = Number(getenv("DOUGH_PATIENCE") ?? 30000);

/** To use the moments that a busy processor has to spare holds up those who keep it busy. That only pays if the program stays. */
export function awaitProcessor(program: i32): void {
  const since = performance.now();
  while (getenv("DOUGH_POLITE") !== undefined && performance.now() - since < PATIENCE_WITH_A_SERVER && sys.kill(program, 0) === 0) {
    const before = timesIn([2, 4, 5]), at = performance.now();
    sleep(250);
    if (timesIn([2, 4, 5]).some((time, i) => time - before[i] > 0.75 * (performance.now() - at))) return;
  }
}

/** For a processor, in milliseconds */
function timeWaited(): number {
  try {
    return Number(readFileSync("/proc/self/schedstat", "utf8").split(" ")[1]) / 1e6;
  } catch {
    return 0;
  }
}

/** The system may share the processors out by session. This one has been begun for the compilers. It takes one such wish in 100 ms. */
export function setNiceness(niceness: int): boolean {
  try {
    writeFileSync("/proc/self/autogroup", String(niceness));
    return true;
  } catch {
    return false;
  }
}

/** In milliseconds. The system counts in tens. */
const SOON = 12;
const AGAIN = 150;

/** Of the time of a scout and of those who compile for it */
const IN_THE_SYSTEM = 0.4;

class Load {
  /** No processor is idle. */
  isFull = false;
  /** For so many processes, which spend a part of their time in the system */
  room: number = Infinity;
  /** It stands back a little, but its time is not to be had. */
  scouts = 0;
  /** The file to which the server writes for as long as it finds the same. It has been looking for longer. */
  notice = "";
  /** The first answer cannot wait. */
  isInAHurry = true;
  private at: number = 0;
  private spare: number = 0;
  private system: number = 0;
  private wasShort = false;
  /** How many are at work */
  workers = 0;
  private waited: number = 0;
  private isApart = false;

  /** Whether `isFull` has changed */
  measure(): boolean {
    const now = performance.now(), age = now - this.at, was = this.isFull;
    if (getenv("DOUGH_POLITE") === undefined || age < (was && !this.isApart && this.isInAHurry ? SOON : AGAIN)) return false;
    const total = spareTime(), system = timeIn([3]);
    const spare = (total - this.spare) / age + Math.min((system - this.system) / age, IN_THE_SYSTEM * this.scouts * (this.workers + 1)) - this.scouts;
    this.system = system;
    const waited = timeWaited(), isKeptWaiting = !this.isApart && age >= AGAIN && waited - this.waited > age / 2;
    this.at = now;
    this.spare = total;
    this.waited = waited;
    const isSaid = this.notice !== "" && Date.now() - (statSync(this.notice, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 2 * AGAIN;
    const isShort = spare < (was ? 0.4 : this.isApart ? 0.6 : 0.3);
    this.isFull = isKeptWaiting || isSaid || (isShort && (was || this.wasShort || this.scouts === 0));
    this.wasShort = isShort;
    this.room = age < AGAIN ? Infinity : Math.ceil(2 * spare);
    return was !== this.isFull;
  }

  begin(): void {
    this.at = performance.now();
    this.spare = spareTime();
    this.system = timeIn([3]);
  }

  private isKnown = false;

  /** For another program */
  forget(): void {
    this.isKnown = this.isApart = false;
  }

  /** Most programs end soon. If it is too early to tell, there may be something else to do first. */
  awaitRoom(program: Lines, most: number, isUrgent: boolean, ifFull: () => void): void {
    const since = performance.now(), from = this.at;
    if (this.isKnown || (!isUrgent && since - this.at < SOON)) return;
    this.isKnown = true;
    this.waited = timeWaited();
    this.isFull = getenv("DOUGH_POLITE") !== undefined;
    for (let now = since; !this.measure() && this.isFull && now - since < most; now = performance.now()) {
      if (this.at >= since && this.at - from >= 3 * SOON) ifFull();
      const pause = Math.max(this.at + SOON + 1 - now, 1) + (now - since) / 2;
      if (sys.pollNumbers(new Int32Array([program.number, 0]), pause | 0) > 0) return;
    }
    this.claimShare();
  }

  claimShare(): void {
    if (this.isFull && !this.isApart) beginSession();
    this.isApart ||= this.isFull;
  }
}

export const load = new Load();

/**
 * Once the processors are taken, the server and the sessions that stand back with the rest get nowhere, and so cannot see that they are.
 * Then there is nothing left among them that has to stand back.
 */
class Warden {
  private readonly load = new Load();
  private readonly worked = new Map<i32, number>();
  private at: number = 0;
  private waited: number = 0;
  private changedAt: number = 0;
  private neededAt: number = -Infinity;
  private niceness = 0;
  private begunAt: number = 0;

  begin(notice: string): void {
    load.notice = notice;
    this.load.begin();
    this.load.isFull = true;
    this.begunAt = performance.now();
  }

  /** In milliseconds, if it is one of those and is ready to go on */
  private workOf(pid: i32): number {
    try {
      const fields = readFileSync("/proc/" + pid + "/stat", "utf8").split(") ")[1].split(" ");
      return fields[0] === "R" && Number(fields[3]) === sys.processNumber() ? 10 * (Number(fields[11]) + Number(fields[12])) : NaN;
    } catch {
      return NaN;
    }
  }

  lookAfter(busy: i32[]): i32 {
    comeBack(0);
    if (getenv("DOUGH_POLITE") === undefined) return 2147483647;
    const now = performance.now(), waited = timeWaited(), worked = busy.map<number>(pid => this.workOf(pid));
    const isStuck = (pid: i32, i: int): boolean => worked[i] - (this.worked.get(pid) ?? NaN) < (now - this.at) / 3;
    if (busy.some(pid => !this.worked.has(pid))) this.changedAt = now;
    if ((this.niceness !== 0 && waited - this.waited > 20) || (now - this.at >= AGAIN / 2 && busy.some(isStuck))) this.neededAt = now;
    this.worked.clear();
    busy.forEach((pid, i) => void this.worked.set(pid, worked[i]));
    this.at = now;
    this.waited = waited;
    this.load.measure();
    this.load.isInAHurry = now - this.begunAt < 3 * SOON;
    if (this.load.isFull && !this.load.isInAHurry) writeFileSync(load.notice, "");
    const wanted = this.load.isFull || now - this.neededAt < 2 * AGAIN ? 0 : 19;
    if (wanted !== this.niceness && setNiceness(wanted)) this.niceness = wanted;
    return Math.min(SOON + (now - this.changedAt) / 4, wanted === 19 && this.niceness === 19 ? 2000 : 110) | 0;
  }
}

export const warden = new Warden();
