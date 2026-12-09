"use dough";
// Code that is not likely to run again lets go of its caches. If it does run, it gets new ones.
import { fixed } from "dough";
import { asCache } from "./caches.ts";
import { ahead, Cache, Code, debugging, dropSpent, eachFrame, foresight, imaging, isTiered, Kept, NO_CACHE, NO_CACHES, shadowing, watching, writing } from "./index.ts";
import type { Key } from "./index.ts";

class Spent extends Kept {
  private readonly keys: Fixed<Key>;
  private readonly uses: Uint32Array;

  constructor(
    caches: Fixed<Cache>,
    /** What was to be done before it runs again */
    private readonly then: Kept | null,
  ) {
    super();
    this.keys = fixed<Key>(caches.length, "");
    this.uses = new Uint32Array(caches.length);
    for (let i = 0; i < caches.length; i++) {
      this.keys[i] = caches[i].key;
      this.uses[i] = caches[i].use;
      caches[i].isSpent = caches[i].path === 0 && !caches[i].isInChain;
      if (caches[i].isDependent) stillListed++;
    }
  }

  fill(code: Code): void {
    this.undo(code);
    this.then?.fill(code);
  }

  undo(code: Code): void {
    const caches = fixed<Cache>(this.keys.length, NO_CACHE);
    for (let i = 0; i < caches.length; i++) (caches[i] = new Cache(this.keys[i])).use = this.uses[i];
    code.getCaches(caches);
    code.pending = this.then;
  }

  place(code: Code): void {}
}

class Candidate implements Value {
  constructor(
    readonly code: Code,
    /** What it had when it was last looked at. That changes when it runs. */
    readonly chill: i32,
    /** How many more times it is going to be looked at. 0: there is no need to wait. */
    readonly chances: u8,
  ) {}
}

const WORTH_IT = 6;
let stillListed = 0;
let candidates: Candidate[] = [];
let looks = 0;

/** It has been compiled in order to run, or has done so. `isLikely`: the way it is written says that once is enough. */
export function expectEnd(code: Code, isLikely: boolean): void {
  if (code.cacheCount >= WORTH_IT && (imaging.isOn ? isLikely : !isStudied())) candidates.push(new Candidate(code, -1, isLikely ? 0 : 4));
}

/** Something goes through code while scripts run. */
function isStudied(): boolean {
  if (imaging.isOn || writing.isOn || shadowing.isOn || foresight.isWanted || (watching.isOn && !isTiered)) return true;
  return ahead.now !== null || debugging.by !== null;
}

/** Only the interpreter knows it. */
function isPlain(code: Code): boolean {
  if (code.caches.length === 0 || code.isNative || code.id !== 0 || code.gists.length > 0 || code.observed !== null) return false;
  return code.cloth === null && code.lessons === null && code.notes === null && code.hosts === null && code.needs === null && code.arrival === null;
}

export function letGoOfSpent(): void {
  if (candidates.length === 0 || isStudied()) return;
  const running = new Set<Code>();
  eachFrame(fn => (running.add(fn.code), true), true);
  const left: Candidate[] = [];
  for (const { code, chill, chances } of candidates) {
    if (running.has(code)) left.push(new Candidate(code, -1, chances));
    else if (!isPlain(code)) continue;
    else if (chances === 0 || code.chill === chill) letGo(code);
    else if (chances > 1) left.push(new Candidate(code, code.chill, chances - 1));
  }
  candidates = left;
}

function letGo(code: Code): void {
  code.pending = new Spent(code.caches, code.pending as Kept | null);
  code.caches = NO_CACHES;
}

export function letGoAltogether(): void {
  letGoOfSpent();
  if (stillListed < 1024) return;
  stillListed = 0;
  dropSpent();
}

let idleAt: number = 0;

export function letGoWhileIdle(): void {
  if (candidates.length === 0 || performance.now() < idleAt + 100) return;
  idleAt = performance.now();
  letGoAltogether();
}

asCache(() => {
  if (isStudied()) return;
  letGoOfSpent();
  candidates = [];
});

export function nowAndThenLetGo(): void {
  if ((++looks & 127) === 0) letGoOfSpent();
}

/** Before anything but the interpreter gets to know it */
export function takeBack(code: Code): void {
  const pending = code.pending;
  if (pending instanceof Spent) pending.undo(code);
}
