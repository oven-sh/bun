"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { saturatingSubU64 } from "../../../rust/integers.ts";
import { Vec } from "../../../rust/vec.ts";
import { bitOf, u64, wrapU64 } from "dough";
import { Files } from "../../ahead.ts";
import type { IndexedWork } from "./host.ts";
import type { Engines } from "../../model/runtime/cli/lint-js.ts";
import { GuardedBy } from "../../threading/guarded.ts";

export abstract class Engine {
  abstract threadHasRealm(): boolean;
  abstract withVmHere(a: usize, b: (a: Vm) => void): void;
  abstract withVm(a: usize, b: (a: Vm) => void): void;
  abstract workOff(a: DynWork, b: () => void): void;
  abstract realmsThatFit(): usize;
  abstract busy(): usize;
  abstract expect(a: usize, b: u64, c: usize): void;
  abstract expectModules(a: Pinned<Vec<Pinned<Buf>>>, b: boolean): void;
  abstract allowExtraRealm(): void;
  abstract mayNeedRealm(a: u64): void;
  abstract needsRealm(a: u64): void;
  abstract reportRealmNeed(a: u64, b: boolean): void;
  abstract sizes(): [usize, usize];
}

export abstract class Vm {
  abstract call(a: u32, b: Bytes, c: (a: u32, b: Bytes, c: Pinned<Buf>) => void): Pinned<Buf>;
}

export abstract class DynWork {
  abstract hasHeavy(): boolean;
  abstract heavy(): boolean;
  abstract light(a: usize): boolean;
  abstract needsRealms(): boolean;
  abstract finishHere(): void;
}

function workHeavy<T extends Work>(self: T): boolean {
  "use inline";
  if (self instanceof Files) return self.workHeavy();
  return self.heavy();
}

type Work = Files | IndexedWork;

/** Does all the remaining work on the calling thread. */
export function finishHere<Self extends { light(realm: usize): boolean } & Work>(self: Self): void {
  "use alone";
  "use among threads";
  while (workHeavy(self)) {}
  while (self.light(0)) {}
}

/**
 * For `--timing`: the peak memory of all realms together, in bytes, and how many realms were freed because that
 * was too much.
 */
export function sizes(self: Pinned<Engines>): [usize, usize] {
  return [0, 0];
}

/**
 * A file of at least this size is heavy. Its tree, tokens and lines take about 150 bytes in a realm per byte of
 * source, and a realm never shrinks. So heavy files go to one realm, unless there are many. 0.24 % of the files in 391
 * repositories are heavy.
 */
export const HEAVY: usize = 0x100 << 10;

/**
 * The fraction of its own cost that another realm has to save. This trades time against memory and work. With 0.5,
 * openlayers (8 MB) and mermaid (7 MB) get 3 realms and vscode (180 MB) gets 16. With 1 they get 3, 2 and 13, and with
 * 0.25 they get 4, 4 and 16.
 */
const MIN_SAVED_FRACTION: number = 0.5;

/**
 * How many bytes a realm lints in the time it takes to start another one, which has to load the plugins and is slow
 * until its code is compiled. Measured with eight projects' configs, it ranges from under 0.1 to 6 MB, and from 0.4 to
 * 2 MB for five of them.
 *
 * It's a constant instead of a measurement of the run, so the same files get the same number of realms every time.
 * Timing the run works worse: it would be based on the first files, which are the slow ones, so another realm looks
 * cheap. The same 300 files got anywhere from 1 to 16 realms that way. The amount of code a realm has loaded doesn't
 * predict its cost either: it ranges from 0.06 to 2.7 seconds per MB of source.
 */
const REALM_COST_IN_BYTES: number = 1000000;

/** See `Engine.allowExtraRealm` */
const BYTES_FOR_EXTRA_REALM: number = 128000;

export class Remaining implements Value {
  constructor(
    /** The total size of the files still to come. */
    public bytes: u64,
    /** The total size of the files announced up front. */
    public announced: u64,
    /** The total size of the files that might need a realm and aren't done yet. */
    public possible: u64,
    /** The total size of such files that did need a realm, and of those that didn't. */
    public settled: [u64, u64],
    /** The maximum number of realms. 0 means it wasn't announced, and there's one realm. */
    public most: usize,
    public hasExtraRealm: boolean,
  ) {}

  moved(): Remaining {
    return new Remaining(this.bytes, this.announced, this.possible, this.settled, this.most, this.hasExtraRealm);
  }

  become(this: Pinned<Remaining>, other: Remaining): void {
    this.bytes = other.bytes;
    this.announced = other.announced;
    this.possible = other.possible;
    this.settled = other.settled;
    this.most = other.most;
    this.hasExtraRealm = other.hasExtraRealm;
  }

  static default(): Pinned<Remaining> {
    return Remaining.default2();
  }

  static default2(): Remaining {
    "use inline";
    return new Remaining(
      /* bytes */ 0n,
      /* announced */ 0n,
      /* possible */ 0n,
      /* settled */ [0n, 0n],
      /* most */ 0,
      /* hasExtraRealm */ false,
    );
  }

  /**
   * Estimates how much of `possible` will need a realm, using the fraction of the finished files that did. The first
   * such file is weak evidence, so the estimate starts as if `REALM_COST_IN_BYTES` bytes had already finished
   * without needing one.
   */
  expectedFromPossible(this: Pinned<Remaining>): number {
    "use inline";
    const needed = Number(this.settled[0]);
    const notNeeded = Number(this.settled[1]);
    return (Number(this.possible) * needed) / (needed + notNeeded + REALM_COST_IN_BYTES);
  }

  /** The estimated total size of all the files in the run. */
  all(this: Pinned<Remaining>): number {
    return Number(wrapU64(this.announced + this.settled[0])) + this.expectedFromPossible();
  }
}

/** How many realms files of `size` bytes in all get, if there can be `most`. */
export function realmsFor(size: u64, most: usize): usize {
  const demand: Gc<Ref<Pinned<GuardedBy<Pinned<Remaining>, Remaining>>>> = new Ref<Pinned<GuardedBy<Pinned<Remaining>, Remaining>>>(
    GuardedBy.default_2(Remaining.default),
  );
  demandExpect(demand.value, size, most);
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, most]);
  const from = ref.value[0];
  const end = ref.value[1];
  let found: usize | null = null;
  for (let realms = from; realms < end; realms++) {
    if (!demandIsWorthAnother(demand.value, realms, 0)) {
      found = realms;
      break;
    }
  }
  return found ?? most;
}

/** `Engine.expect` */
export function demandExpect(self: Pinned<GuardedBy<Pinned<Remaining>, Remaining>>, size: u64, most: usize): void {
  "use inline";
  using left = self.lock();
  left.unsynchronizedValue.become(
    new Remaining(
      /* bytes */ size,
      /* announced */ size,
      /* possible */ 0n,
      /* settled */ [0n, 0n],
      most,
      left.unsynchronizedValue.hasExtraRealm,
    ),
  );
}

/** `Engine.allowExtraRealm` */
export function demandAllowExtraRealm(self: Pinned<GuardedBy<Pinned<Remaining>, Remaining>>): void {
  using made = self.lock();
  made.unsynchronizedValue.hasExtraRealm = true;
}

/** `Engine.mayNeedRealm` */
export function demandMayNeedRealm(self: Pinned<GuardedBy<Pinned<Remaining>, Remaining>>, size: u64): void {
  using made = self.lock();
  made.unsynchronizedValue.possible = size;
}

/** `Engine.needsRealm` */
export function demandNeedsRealm(self: Pinned<GuardedBy<Pinned<Remaining>, Remaining>>, size: u64): void {
  using made = self.lock();
  made.unsynchronizedValue.bytes = wrapU64(made.unsynchronizedValue.bytes + size);
}

/** `Engine.reportRealmNeed` */
export function demandReportRealmNeed(self: Pinned<GuardedBy<Pinned<Remaining>, Remaining>>, size: u64, neededRealm: boolean): void {
  using left = self.lock();
  left.unsynchronizedValue.possible = saturatingSubU64(left.unsynchronizedValue.possible, size);
  if (neededRealm) {
    left.unsynchronizedValue.settled = [wrapU64(left.unsynchronizedValue.settled[0] + size), left.unsynchronizedValue.settled[1]];
    return;
  }
  left.unsynchronizedValue.settled = [left.unsynchronizedValue.settled[0], wrapU64(left.unsynchronizedValue.settled[1] + size)];
}

/** A file of `size` bytes is done. */
export function demandNote(self: Pinned<GuardedBy<Pinned<Remaining>, Remaining>>, size: usize): void {
  "use inline";
  using left = self.lock();
  left.unsynchronizedValue.bytes = saturatingSubU64(left.unsynchronizedValue.bytes, u64(size));
}

/**
 * True if it's worth starting another realm in addition to the existing `realms`, all of which are in use.
 * Compares how much sooner the run would end with what the realm costs. It's based on all the files of the run,
 * not on the remaining ones, because how many remain when a thread happens to ask depends on timing.
 *
 * `busyWithHeavy` is how many of the `realms` are busy with `HEAVY` files, which aren't counted among these
 * files.
 */
export function demandIsWorthAnother(self: Pinned<GuardedBy<Pinned<Remaining>, Remaining>>, realms: usize, busyWithHeavy: usize): boolean {
  using left = self.lock();
  if (realms === 0 || realms >= left.unsynchronizedValue.most) return realms === 0;
  const realms2 = Math.max(realms - busyWithHeavy, 0);
  if (realms2 === 0) return true;
  // The existing realms keep working until the new one is ready. After that there's one more.
  const all: number = left.unsynchronizedValue.all() / REALM_COST_IN_BYTES;
  const end = left.unsynchronizedValue.most;
  let count = 0;
  for (let item = 1; item < end; item++) {
    const realms: number = item;
    if (!((all / realms - 1) / (realms + 1) >= MIN_SAVED_FRACTION)) break;
    count++;
  }
  const paying = count + 1;
  // Collecting garbage between files saves a fifth of what a realm takes.
  const extra = left.unsynchronizedValue.hasExtraRealm && left.unsynchronizedValue.all() >= BYTES_FOR_EXTRA_REALM;
  return realms2 < paying + Math.trunc(paying / 5) + bitOf(extra);
}
