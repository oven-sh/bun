"use dough";
// Several threads validate the functions of a large module, and go on to translate them, but for one that makes way for the one that braids.
import { alsoShared, atomicLoad, int, isolate, isPreserved, isShared, processorsAtHand, sharedBytes, sharedInPlace } from "dough";
import type { Port } from "dough";
import { claimAmongThreads } from "../../bun/net/processors.ts";
import { Assistant, assistants, expectEffort, isTried, mayBeHelped } from "../index.ts";
import checker from "./checking-thread.ts" with { type: "file" };
import { check, checkWhatIsLeft, countParts, Found } from "./checking-thread.ts";
import type { Job } from "./checking-thread.ts";
import { Module, Shelf } from "./index.ts";

const MOST_THREADS = 3;
const FOR_A_THREAD = 1 << 19;
const FEWEST_ASKED = 50;
let wastedAt = -Infinity;
/** In ms */
const PATIENCE = 0.5;
/** The largest module that is translated ahead */
const MOST_AHEAD = 1 << 24;

/** So that other threads can read it */
export function lasting(bytes: Own<Uint8Array>): Lasting<Uint8Array> {
  if (!mayBeHelped() || isPreserved()) return bytes;
  if (!isTried()) return sharedInPlace(bytes);
  const copy = sharedBytes(bytes.length);
  copy.set(bytes);
  return copy;
}

class Checker {
  private end: Port<Job, Job> | null = isolate(checker);

  constructor(job: Own<Job>) {
    this.end!.send(job);
  }

  get isThere(): boolean {
    return !this.end!.isLeft;
  }

  dismiss(): void {
    const end = this.end;
    this.end = null;
    end?.terminate();
    end?.close();
  }
}

export class Checkers extends Assistant {
  private readonly all: Checker[] = [];
  private readonly size: int = isTried() ? 64 : 1 << 16;
  private readonly board: Uint8Array;
  private readonly shelf: Uint8Array;
  private module: Module | null = null;

  private constructor(bytes: Uint8Array, count: int, translates: boolean) {
    super();
    this.board = sharedBytes(9 + Math.trunc(bytes.length / this.size));
    this.shelf = sharedBytes(translates ? 3 * bytes.length : 0);
    for (let i = 0; i < count; i++) {
      const shelf = i > 0 && i === count - 1 ? new Uint8Array(0) : alsoShared(this.shelf);
      this.all.push(new Checker({ bytes: alsoShared(bytes), board: alsoShared(this.board), shelf, size: this.size }));
    }
  }

  static for(bytes: Uint8Array, isToRun: boolean): Checkers | null {
    if (!isShared(bytes) || !mayBeHelped() || isPreserved() || (bytes.length < FOR_A_THREAD && !isTried())) return null;
    const count = Math.min(processorsAtHand() - 1, MOST_THREADS, Math.trunc(bytes.length / FOR_A_THREAD) + 1);
    if (count < 1) return null;
    const before = assistants.findIndex(it => it instanceof Checkers);
    if (before >= 0) assistants.splice(before, 1)[0].dismiss();
    claimAmongThreads();
    const made = new Checkers(bytes, count, isToRun && bytes.length <= MOST_AHEAD && performance.now() - wastedAt > 1000);
    if (isToRun) expectEffort();
    return made;
  }

  /** If not, it may be or not. It does not wait long for a thread that may not have a processor. */
  areValid(m: Module): boolean {
    checkWhatIsLeft(m, this.board, this.size);
    const due = performance.now() + PATIENCE;
    let all = 0;
    for (let part = countParts(m, this.size) - 1; part >= 0; part--) {
      let found = int(atomicLoad(this.board, 8 + part, 0));
      while (found === 0 && performance.now() < due) found = int(atomicLoad(this.board, 8 + part, 0));
      all |= found === 0 ? check(m, part, this.size) : found;
    }
    if ((all & ~Found.End) >= (Found.Try | Found.TryTable)) return false;
    if (this.shelf.length === 0) return true;
    (this.module = m).shelf = new Shelf(alsoShared(this.shelf), m);
    assistants.push(this);
    return true;
  }

  get threads(): int {
    return this.all.filter(it => it.isThere).length;
  }

  get usedAt(): number {
    return this.module!.shelf!.usedAt;
  }

  /** Unless they go on to translate */
  finish(): void {
    if (this.module === null) this.dismiss();
  }

  dismiss(): void {
    for (const it of this.all) it.dismiss();
    if (this.module === null) return;
    if (this.module.shelf!.asked < FEWEST_ASKED) wastedAt = performance.now();
    this.module.shelf = null;
  }
}
