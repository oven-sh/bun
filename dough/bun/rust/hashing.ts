// What arrives of several files is hashed in the lanes of one vector. For what tools/from-rust/exact makes.
import { sha512InFour } from "../crypto/sha2.ts";
import { holdBody, letGoOfBody } from "./bodies.ts";
import { NOTHING } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import type { Hashing } from "./calls.ts";
import { afterTasks, installAhead, onceIdle } from "./threads.ts";

const LANES = 4;
const MOST_FILES = 32;
const MOST_PARTS = 4;
const AT_A_TIME = 2 << 20;

class Backlog {
  parts: Bytes[] = [];
  then: (() => void) | null = null;

  constructor(readonly to: Hashing) {}

  get urgency(): int {
    return this.then === null ? this.parts.length : MOST_PARTS + this.parts.length;
  }
}

class Share {
  constructor(
    readonly to: Hashing,
    readonly isDue: boolean,
    readonly parts: Lasting<Bytes[]>,
  ) {}
}

class Lane {
  readonly copy: Hashing;
  rest: Bytes = NOTHING;
  next = 0;

  constructor(readonly share: Share) {
    this.copy = share.to.clone();
  }

  hasBlocks(): boolean {
    for (;;) {
      const odd = this.copy.state.outOfStep;
      if (odd === 0 && this.rest.length >= 128) return true;
      const some = this.rest.subarray(0, odd === 0 ? 128 : odd);
      this.copy.state.update(some);
      this.rest = this.rest.subarray(some.length);
      if (this.rest.length > 0) continue;
      if (this.next === this.share.parts.length) return false;
      this.rest = this.share.parts[this.next++];
    }
  }
}

/** What is not due waits until it fills lanes. */
function feed(lanes: Lane[]): void {
  const states: Secret<Uint8Array> = new Uint8Array(256);
  for (let left = lanes, done = 0; done < AT_A_TIME; ) {
    left = left.filter(it => it.hasBlocks());
    if (left.length === 0 || (left.length < LANES && !left[0].share.isDue)) return;
    const some = left.slice(0, LANES), size = some.reduce((least, it) => Math.min(least, it.rest.length), AT_A_TIME) & -128;
    const of = (k: int): Bytes => some[k % some.length].rest.subarray(0, size);
    for (let k = 0; k < some.length; k++) some[k].copy.state.putAmong(states, k);
    const isDone = sha512InFour(states, some.length, of(0), of(1), of(2), of(3));
    for (let k = 0; k < some.length; k++) {
      if (isDone) some[k].copy.state.takeFrom(states, k, size);
      else some[k].copy.state.update(of(k));
      some[k].rest = some[k].rest.subarray(size);
    }
    done += size;
  }
}

const backlogs = new Map<Hashing, Backlog>();
let isBusy = false;

function goOn(): void {
  if (backlogs.size >= 2 * LANES) start();
  else onceIdle(start);
}

function start(): void {
  if (isBusy) return;
  const some = [...backlogs.values()].sort((a, b) => b.urgency - a.urgency).slice(0, MOST_FILES);
  if (some.length === 0 || (some.length < LANES && some[0].urgency < MOST_PARTS)) return;
  const shares: Lasting<Share[]> = some.map(it => new Share(it.to, it.urgency >= MOST_PARTS, it.parts.splice(0, 2)));
  isBusy = true;
  installAhead(() => {
    const lanes: Gc<Lane[]> = shares.map(it => new Lane(it));
    feed(lanes);
    afterTasks(() => {
      isBusy = false;
      for (const { share, copy, rest, next } of lanes) {
        share.to.state.assign(copy.state);
        for (const part of share.parts.slice(0, rest.length > 0 ? next - 1 : next)) letGoOfBody(part);
        const backlog = backlogs.get(share.to)!;
        backlog.parts = [rest, ...share.parts.slice(next), ...backlog.parts].filter(it => it.length > 0);
        if (backlog.parts.length > 0) continue;
        backlogs.delete(share.to);
        backlog.then?.();
      }
      goOn();
    });
  });
}

/** The bytes stay as they are. */
let digest: PerThread<Bytes | null> = null;
export const roomForDigest = (): Bytes => (digest ??= new Uint8Array(64));

export function feedLater(to: Hashing, bytes: Bytes): void {
  if (!backlogs.has(to)) backlogs.set(to, new Backlog(to));
  backlogs.get(to)!.parts.push(bytes);
  holdBody(bytes);
  goOn();
}

export function whenFed(to: Hashing, then: Own<() => void>): void {
  const backlog = backlogs.get(to);
  if (backlog === undefined) return then();
  backlog.then = then;
  goOn();
}
