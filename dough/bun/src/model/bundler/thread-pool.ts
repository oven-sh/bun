"use on demand";
import { loaderIsJavascriptLike } from "../../ast/loader.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { USIZE_MAX, orderOf } from "../../../rust/core.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { after } from "../../../rust/script.ts";
import type { Leading, Looking } from "../../../rust/threads.ts";
import {
  areParsersOut,
  giveUpLong,
  goOnParsing,
  isParsingPutOff,
  leaveToLeader,
  mayCallParsers,
  noteBytes,
  parseLong,
} from "../../../rust/threads.ts";
import { Vec, only, pinned, vecOf } from "../../../rust/vec.ts";
import { Ordered, letters, u64 } from "dough";
import { contains } from "../../bun-core/string/immutable.ts";
import type { BundleV2 } from "../../bundler/bundle-v2.ts";
import { ContentsOrFdKind, type ParseTask, type ParseTaskStage, ParseTaskStageKind, runFromThreadPool } from "../../bundler/parse-task.ts";
import { type ThreadPool, WORKER_LIVE_COUNT, type Worker } from "../../bundler/thread-pool.ts";
import { dropMaybeOwnedFile, dropParseTask, dropParseTaskStage } from "../../common/members.ts";
import { FROZEN, type Frozen } from "./bundle-v2/bv2-impl/api.ts";
import { AnyEventLoopKind } from "../event-loop/any-event-loop.ts";
import { LocalKey } from "../std/thread/local.ts";
import { type Batch, parseAlone, threadPoolAfterParsers, threadPoolParseAhead } from "../threading/thread-pool.ts";
import { parentRefGet } from "../../ptr/index.ts";
import { EntryU8s } from "../../resolver/index.ts";
import { GuardedBy } from "../../threading/guarded.ts";

const AT_FIRST: boolean = false;

let COMES_AGAIN_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
function COMES_AGAIN(): Pinned<LocalKey<boolean>> {
  return (COMES_AGAIN_HERE ??= pinned(new LocalKey<boolean>(AT_FIRST)));
}

/** What a file costs beyond its bytes */
const THREAD_POOL_EMPTY: usize = 0x800;

const LARGE: usize = 0x8000;

/** No script can be asked until all threads are done, so a large file waits for as much to do beside it. Files that lead nowhere wait with it. */
class Held implements Value {
  constructor(
    readonly pool: u64,
    readonly large: Inline<Pinned<Vec<[usize, ParseTask | null]>>>,
    readonly leaves: Inline<Pinned<Vec<[usize, ParseTask | null]>>>,
  ) {}
}

const HELD: Pinned<GuardedBy<Pinned<Vec<Pinned<Held>>>, never>> = GuardedBy.new<Pinned<Vec<Pinned<Held>>>, never>(
  pinned(new Vec<Pinned<Held>>()),
);

const STILL_WANTED: Lasting<usize[]> = only<usize>(USIZE_MAX);
const IN_TURN: Lasting<u64[]> = only<u64>(0n);
const HAS_ASKED: Lasting<u64[]> = only<u64>(0n);
const SCHEDULED: Lasting<usize[]> = only<usize>(0);

/** From here on it is worth asking the scripts in the middle of a file. */
const LONG: usize = 0x20000;

/** For which pool the first thread is in the middle of a file */
const BEGUN: Lasting<u64[]> = only<u64>(0n);
let begun: [usize, ParseTask | null] = [0, null];

export function isBegun(pool: u64): boolean {
  return Ordered.load(BEGUN, 0) === pool;
}

function findLongest(held: Pinned<Held>): int {
  const large = held.large.all();
  let best = -1;
  for (let i = 0; i < large.length; i++) {
    const [size, task] = large[i], loader = task!.loader;
    if (size >= (best < 0 ? LONG : large[best][0]) && loader !== null && loaderIsJavascriptLike(loader)) best = i;
  }
  return best;
}

export function holdsLong(pool: u64): boolean {
  using all = HELD.lock();
  return all.unsynchronizedValue.all().some(item => item.pool === pool && findLongest(item) >= 0);
}

function takeLongest(pool: u64): [usize, ParseTask | null] {
  using all = HELD.lock();
  const held = all.unsynchronizedValue.all().find(item => item.pool === pool) ?? null;
  const best = held === null ? -1 : findLongest(held);
  return held === null || best < 0 ? [0, null] : held.large.swapRemove(best);
}

/** Whether there has been one */
export function parseLongest(pool: u64, look: Own<(at: Looking) => f64>): boolean {
  const longest = takeLongest(pool), task = longest[1];
  if (task === null) return false;
  begun = longest;
  Ordered.store(BEGUN, 0, pool);
  releaseHeld(pool, 0);
  try {
    parseLong(() => {
      runFromThreadPool(task!);
      if (isParsingPutOff() && isBegun(pool)) threadPoolAfterParsers((): void => runFromThreadPool(task!));
      goOnParsing();
      Ordered.store(BEGUN, 0, 0n);
    }, look);
  } finally {
    Ordered.store(BEGUN, 0, 0n);
    begun = [0, null];
  }
  return true;
}

/** What has been begun cannot be waited for. */
export function giveUpBegun(pool: u64, isWanted: boolean): void {
  if (!isBegun(pool)) return;
  Ordered.store(BEGUN, 0, 0n);
  giveUpLong();
  if (isWanted) parse(begun[0], true, false, begun[1]);
}

function releaseBeside(pool: u64, all: usize): void {
  // There is a thread less.
  const beside = isBegun(pool) ? all >>> 1 : all;
  if (beside >= Ordered.load(STILL_WANTED, 0)) releaseHeld(pool, beside);
}

/** Whether the answers of scripts are taken while the parsers are at work */
export const answers = { areLed: false };

export function leadAnswer(pool: u64, size: usize, take: Own<(at: Leading) => void>): void {
  releaseBeside(pool, leaveToLeader(THREAD_POOL_EMPTY + size, take));
}

export function holdBack(it: Pinned<ThreadPool> | null, hasAsked: boolean): void {
  const given = it !== null ? it.generation : 0n;
  Ordered.store(IN_TURN, 0, given);
  let x: true | null;
  if (it !== null && hasAsked) {
    Ordered.store(HAS_ASKED, 0, it.generation);
    x = true;
  } else {
    x = null;
  }
}

export function countHeld(it: Pinned<ThreadPool>): u32 {
  if (Ordered.load(STILL_WANTED, 0) === USIZE_MAX) return 0;
  using made = HELD.lock();
  const held = made.unsynchronizedValue.all().find(item => item.pool === it.generation) ?? null;
  return held !== null ? held.large.length + held.leaves.length : 0;
}

export function releaseHeld(pool: u64, beside: usize): void {
  using all = HELD.lock();
  const helds = all.unsynchronizedValue.all();
  const at = positionFrom(0, helds.length, i => helds[i].pool === pool);
  if (at === null) return;
  const swapRemove = all.unsynchronizedValue.swapRemove(at);
  const { pool: pool2, large, leaves } = swapRemove;
  const parseTasks = leaves.all();
  let sum: usize = beside;
  for (const parseTask of parseTasks) sum = saturatingAddUsize(sum, parseTask[0]);
  const largeParseTasks = large.all();
  const yes = pinned(new Vec<[usize, ParseTask | null]>());
  const no = pinned(new Vec<[usize, ParseTask | null]>());
  for (const largeParseTask of largeParseTasks) {
    if (largeParseTask[0] <= sum) yes.push(largeParseTask);
    else no.push(largeParseTask);
  }
  for (const ye of yes.all()) parse(ye[0], true, false, ye[1]);
  for (const leave of leaves.all()) parse(leave[0], false, false, leave[1]);
  if (no.length !== 0) all.unsynchronizedValue.push(new Held(pool2, no.moved(), new Vec<[usize, ParseTask | null]>()));
  else if (all.unsynchronizedValue.length === 0) all.unsynchronizedValue.become(new Vec<Pinned<Held>>());
  const allHelds = all.unsynchronizedValue.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const part of allHelds) {
    const parseTasks = part.large.all();
    for (const [item] of parseTasks) {
      if (top === null || orderOf(item, top) < 0) {
        best = item;
        top = item;
      }
    }
  }
  Ordered.store(STILL_WANTED, 0, best ?? USIZE_MAX);
}

function releaseOnceIdle(pool: u64): void {
  const known = Ordered.load(SCHEDULED, 0);
  after(2, () => {
    if (Ordered.load(SCHEDULED, 0) === known) {
      releaseHeld(pool, USIZE_MAX);
      return;
    }
    const made = HELD.lock();
    let holds: boolean;
    try {
      holds = made.unsynchronizedValue.all().some(x => x.pool === pool);
    } finally {
      made.drop();
    }
    if (holds) {
      releaseOnceIdle(pool);
      return;
    }
  });
}

function ThreadPoolHold(pool: u64, isServed: boolean, contents: Bytes, task: ParseTask | null): boolean {
  const size = contents.length;
  const words: Lasting<Bytes[]> = [
    letters("import"),
    letters("require"),
    letters("from"),
    letters("url("),
    letters("src"),
    letters("href"),
  ];
  const holdsLeaves = Ordered.load(STILL_WANTED, 0) !== USIZE_MAX && !isBegun(pool);
  if (size < LARGE && (!holdsLeaves || words.some(x => contains(contents, x)))) return false;
  using all = HELD.lock();
  const held = all.unsynchronizedValue.all().find(item => item.pool === pool) ?? null;
  if (held !== null && size < LARGE) {
    held.leaves.push([THREAD_POOL_EMPTY + size, task]);
    Ordered.store(STILL_WANTED, 0, Math.max(Ordered.load(STILL_WANTED, 0) - (THREAD_POOL_EMPTY + size), 0));
  } else if (held !== null) {
    held.large.push([size, task]);
  } else {
    if (held === null && size < LARGE) return false;
    all.unsynchronizedValue.push(new Held(pool, vecOf([[size, task]]), new Vec<[usize, ParseTask | null]>()));
    if (isServed) {
      parseAlone(() => {
        releaseOnceIdle(pool);
      });
    }
  }
  if (size >= LARGE) {
    let was: usize = Ordered.load(STILL_WANTED, 0);
    let isDone = false;
    while (!isDone) {
      const old = Ordered.compareExchange(STILL_WANTED, 0, was, Math.min(was, size));
      isDone = old === was;
      was = old;
    }
  }
  return true;
}

/** Once a file is read, its size is known. */
export function usesIoPool(): boolean {
  "use inline";
  const localkey = COMES_AGAIN();
  const old = localkey.value;
  localkey.value = false;
  return old;
}

export function scheduleWith(it: Pinned<ThreadPool>, task: ParseTask, given: (a: Pinned<Batch>) => void): void {
  let taskLives = true;
  try {
    let cost: usize = 0;
    const contentsOrFd = task.contentsOrFd;
    if (contentsOrFd.kind === ContentsOrFdKind.Contents) {
      const contents = contentsOrFd.value;
      const next: ParseTaskStage = { kind: ParseTaskStageKind.NeedsParse, value: new EntryU8s(contents, null) };
      dropParseTaskStage(task.stage);
      task.stage = next;
      noteBytes(contents.length);
      cost = THREAD_POOL_EMPTY;
    }
    const ctx = task.ctx;
    let asksScripts: boolean;
    if (ctx !== null) {
      const pluginsRef = parentRefGet(ctx).pluginsRef();
      if (pluginsRef !== null) {
        const made = FROZEN.lock();
        let frozen: Pinned<Frozen> | null;
        try {
          frozen = made.unsynchronizedValue.all().find(item => item.of === pluginsRef) ?? null;
        } finally {
          made.drop();
        }
        asksScripts = frozen !== null && frozen.hasNative;
      } else {
        asksScripts = false;
      }
    } else {
      asksScripts = false;
    }
    const taskIt = task.ctx;
    const takesResultsAtOnce = taskIt !== null && parentRefGet(taskIt).anyLoop().kind === AnyEventLoopKind.Mini;
    const it2 = task.ctx;
    const [isServed, isWatched]: [boolean, boolean] =
      it2 !== null ? [parentRefGet(it2).asynchronous, parentRefGet(it2).bunWatcher !== null] : [false, false];
    const taskCtx = task.ctx;
    if (taskCtx !== null && parentRefGet(taskCtx).graph.pluginRequests > 0) Ordered.store(HAS_ASKED, 0, it.generation);
    const asks = (isServed || Ordered.load(IN_TURN, 0) === it.generation) && Ordered.load(HAS_ASKED, 0) === it.generation;
    let was: usize = Ordered.load(SCHEDULED, 0);
    let isDone = false;
    while (!isDone) {
      const old = Ordered.compareExchange(SCHEDULED, 0, was, was + 1);
      isDone = old === was;
      was = old;
    }
    let contents: Bytes | null = null;
    const stage = task.stage;
    if (stage.kind === ParseTaskStageKind.NeedsParse) {
      const entry = stage.value;
      contents = entry.contents;
      if (asks && !isWatched) {
        const old = entry.file;
        if (old !== null) dropMaybeOwnedFile(old);
        entry.file = null;
      }
    }
    const ctx2 = task.ctx;
    taskLives = false;
    const task2: ParseTask | null = task;
    if (asksScripts) {
      parseAlone(() => {
        runFromThreadPool(task2);
      });
      return;
    }
    const contents2: Bytes | null = contents;
    let all: usize;
    if (contents2 !== null && asks && ThreadPoolHold(it.generation, isServed, contents2, task2)) {
      if (isServed && ctx2 !== null && parentRefGet(ctx2).graph.pendingItems <= countHeld(it)) all = USIZE_MAX;
      else all = 0;
    } else if (contents2 !== null) {
      const isNext = cost === 0 && (areParsersOut() || !(contents2.length >= THREAD_POOL_EMPTY && contents2.length < LARGE));
      all = parse(cost + contents2.length, isNext, false, task2);
    } else if (contents2 === null && (asks || (takesResultsAtOnce && mayCallParsers()))) {
      all = parse(THREAD_POOL_EMPTY, false, true, task2);
    } else {
      all = parse(areParsersOut() ? 4 * THREAD_POOL_EMPTY : LARGE, false, false, task2);
    }
    releaseBeside(it.generation, all);
    return;
  } finally {
    if (taskLives) dropParseTask(task);
  }
}

function parse(size: usize, isNext: boolean, comesAgain: boolean, task: ParseTask | null): usize {
  return threadPoolParseAhead(size, isNext, () => {
    const localkey = COMES_AGAIN();
    localkey.value = comesAgain;
    runFromThreadPool(task!);
    const localkey2 = COMES_AGAIN();
    localkey2.value = false;
    if (isParsingPutOff()) {
      goOnParsing();
      threadPoolAfterParsers(() => {
        runFromThreadPool(task!);
      });
      return;
    }
  });
}

/** How many each pool has made */
const WORKERS: Pinned<GuardedBy<Pinned<Vec<[u64, usize]>>, never>> = GuardedBy.new<Pinned<Vec<[u64, usize]>>, never>(
  pinned(new Vec<[u64, usize]>()),
);

export function getWorkerSlow(it: Pinned<ThreadPool>, ctx: BundleV2): Worker {
  let was: usize = Ordered.load(WORKER_LIVE_COUNT, 0);
  let isDone = false;
  while (!isDone) {
    const old = Ordered.compareExchange(WORKER_LIVE_COUNT, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  const all = WORKERS.lock();
  let allLives = true;
  try {
    const all2 = all.unsynchronizedValue.all();
    let made: One<[u64, usize]> | null = null;
    for (let i = 0; i < all2.length; i++) {
      if (all2[i][0] === it.generation) {
        made = oneOf(all2, i);
        break;
      }
    }
    if (made !== null) made[0] = [made[0][0], made[0][1] + 1];
    else all.unsynchronizedValue.push([it.generation, 1]);
    allLives = false;
    all.drop();
    return it.getWorkerSlow(ctx);
  } finally {
    if (allLives) all.drop();
  }
}

export function forgetWorkers(it: Pinned<ThreadPool>): void {
  using all = WORKERS.lock();
  const all2 = all.unsynchronizedValue.all();
  const at = positionFrom(0, all2.length, i => all2[i][0] === it.generation);
  if (at !== null) {
    const given = all.unsynchronizedValue.swapRemoveNumber(at)[1];
    let was: usize = Ordered.load(WORKER_LIVE_COUNT, 0);
    let isDone = false;
    while (!isDone) {
      const old = Ordered.compareExchange(WORKER_LIVE_COUNT, 0, was, was - given);
      isDone = old === was;
      was = old;
    }
  }
}
