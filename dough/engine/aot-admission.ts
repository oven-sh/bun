"use dough";
import { beginSession, Descriptor, detached, getenv, memoryAtHand, Path, sleep, sys } from "dough";
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { Lines } from "../bun/net/lines.ts";
import { start } from "./aot.ts";
import { processorsInAll } from "./aot-load.ts";
import * as E from "./index.ts";

const MADE_AT_A_TIME = 2;
const WAITING = 8;
const IN_TRAINING = 2;
const PROCESSORS_FOR_A_SCOUT = 4;
const ENOUGH = 0.7;
/** In bytes */
const MEMORY_TO_LEAVE = Number(getenv("DOUGH_MEMORY_TO_LEAVE") ?? 6e8);
const MOST_KEPT = Number(getenv("DOUGH_MOST_KEPT") ?? 3e9);
const DAY = 86400e3;

/** A server does not take on more than the machine can bear. A place is taken for as long as any process has it open. */
class Admission {
  at = "";
  private mine = new Lines(null);

  private oneOf(kind: string, count: int): Descriptor | null {
    for (let i = 0; i < count; i++) {
      const opened = sys.open(-100, Path.of(this.at + kind + i)!, 0o2000102, 0o600);
      if (typeof opened === "number") return null;
      if (sys.lockWhole(opened, 6) === 0) return opened;
      opened[Symbol.dispose]();
    }
    return null;
  }

  /** Nothing if there is no room. The program goes without, and orders again when it is run again. */
  admit(order: string, program: Lines): string {
    const [made, ...more] = order.split("\t");
    const isSession = more.includes("--session"), isModule = more.includes("--module");
    if (order === "" || more.includes("--wait") || (isSession && !more.includes("--trial=0"))) return order;
    const where = isModule ? this.at : made;
    const place = !E.hasRoomToCompile(where.slice(0, where.lastIndexOf("/"))) ? null : isSession ? this.oneOf(".seat", processorsInAll()) : this.oneOf(isModule ? ".bench" : ".queue", isModule ? processorsInAll() : WAITING);
    if (place !== null) {
      this.mine = new Lines(place);
      return order;
    }
    if (isSession) start("/bin/rm", ["-rf", made], []);
    else if (isModule) program.send("!.");
    else E.remove(made + ".busy");
    return "";
  }

  giveUp(): void {
    this.mine.close();
    this.dismissScout();
  }

  private ofScout = new Lines(null);

  admitsScout(): boolean {
    if (this.ofScout.isClosed) this.ofScout = new Lines(this.oneOf(".scout", Math.max((processorsInAll() / PROCESSORS_FOR_A_SCOUT) | 0, 1)));
    return !this.ofScout.isClosed;
  }

  dismissScout(): void {
    this.ofScout.close();
  }

  /** A shadow has locked the file, and lets go when it ends. A trainee begins when it is told to. */
  awaitProfile(path: string, program: Lines): void {
    const opened = sys.open(-100, Path.of(path)!, 0, 0);
    if (typeof opened === "number") return program.send("no");
    using file = opened;
    if (!path.includes(".trained")) return void sys.lockWhole(file, 1);
    using place = sys.lockWhole(file, 5) === 0 ? null : this.oneOf(".training", IN_TRAINING);
    program.send(place === null ? "no" : "go");
    while (place !== null && sys.lockWhole(file, 1) === -4);
  }

  /** Whether a trainee has got to what matters. The mark names that, and stays if it has not. */
  judge(path: string, mark: string): boolean {
    const lines = E.isComplete(path) ? E.linesIn(path) : [""], seen = new Set<string>(), wanted = E.linesIn(mark).slice(1);
    for (let i = 0; lines[i] !== ""; i += 7) seen.add(lines[i].slice(lines[i].indexOf(" ") + 1));
    const hasGotThere = seen.size > 0 && wanted.filter(it => seen.has(it)).length >= ENOUGH * wanted.length;
    if (hasGotThere) E.remove(mark);
    E.remove(mark + E.NAMES);
    return hasGotThere;
  }

  /** All who work on the order are ended if memory gets short, or if it is called off. The mark is kept fresh while they are at it. */
  guardMemory(made: string, marks: string[], program: Lines): void {
    beginSession();
    const group = -sys.processNumber() | 0, numberOfMark = (): number => statSync(made + ".busy", { throwIfNoEntry: false })?.ino ?? 0;
    // No other file gets its number while it is open.
    using mark = openIfThere(made + ".busy", 0o2000000);
    const mine = numberOfMark();
    detached(65535, () => {
      this.giveUp();
      program.close();
      for (let i = 0; sys.kill(group, 0) === 0 && memoryAtHand() > MEMORY_TO_LEAVE && !existsSync(made + E.OFF); i++) {
        if (i % 25 === 0 && numberOfMark() !== mine) return;
        if (i % 25 === 0) freshen(made + ".busy");
        sleep(200);
      }
      if (sys.kill(group, 9) !== 0 && (mine === 0 || numberOfMark() !== mine)) return;
      if (!existsSync(made + E.OFF)) writeFileSync(made + ".failed", "");
      for (const mark of marks) for (const path of [mark, mark + E.NAMES]) E.remove(path);
      for (const path of filesIn(made.slice(0, made.lastIndexOf("/")))) if (path.startsWith(made + ".") && path !== made + ".files" && path !== made + ".failed") E.remove(path);
    });
  }

  awaitTurn(isIdle: boolean): Descriptor {
    for (;;) {
      const turn = this.oneOf(isIdle ? ".idle" : ".turn", isIdle ? 1 : MADE_AT_A_TIME);
      if (turn !== null) {
        this.giveUp();
        return turn;
      }
      sleep(250);
    }
  }
}

export const admission = new Admission();

function openIfThere(path: string, how: i32): Descriptor | null {
  const opened = sys.open(-100, Path.of(path)!, how, 0);
  return typeof opened === "number" ? null : opened;
}

function freshen(path: string): void {
  using emptied = openIfThere(path, 0o2001001);
}

function filesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).map(e => directory + "/" + e.name);
}

function isOlder(path: string, ms: number): boolean {
  return Date.now() - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > ms;
}

/** All that belongs to the additions that have not been loaded for the longest time */
function surplus(all: string[]): string[] {
  const sizeOf = (paths: string[]): number => paths.reduce<number>((sum, path) => sum + (statSync(path, { throwIfNoEntry: false })?.size ?? 0), 0);
  const loadedAt = (path: string): number => statSync(path, { throwIfNoEntry: false })?.atimeMs ?? 0;
  const additions = all.filter(path => path.endsWith(".so")).sort((a, b) => loadedAt(a) - loadedAt(b));
  let size = sizeOf(all);
  const gone: string[] = [];
  for (let i = 0; i < additions.length && size > MOST_KEPT; i++) {
    const files = E.isBeingMade(additions[i].slice(0, -3)) ? [] : all.filter(path => path.startsWith(additions[i].slice(0, -2)) && !path.includes(E.SCRATCH));
    size -= sizeOf(files);
    gone.push(...files);
  }
  return gone;
}

/** What programs that were ended without having a say have left behind, what is too much, and what is for executables that are no longer used */
export function sweep(directory: string): void {
  const all = filesIn(directory), around = directory.slice(0, directory.lastIndexOf("/") + 1), isUsual = directory.startsWith(around + E.USUAL);
  const others = isUsual ? filesIn(around.slice(0, -1)).filter(path => path.startsWith(around + E.USUAL) && isOlder(path, 30 * DAY)) : [];
  const isHalfDone = (path: string): boolean => [".c", ".report", ".order", ".last", ".guests"].some(end => path.endsWith(end)) && isOlder(path, DAY / 24);
  const stale = [...all.filter(path => (path.includes(E.SCRATCH) && isOlder(path, DAY)) || isHalfDone(path)), ...surplus(all), ...others];
  if (stale.length > 0) start("/bin/rm", ["-rf", ...stale.slice(0, 1000)], []);
}
