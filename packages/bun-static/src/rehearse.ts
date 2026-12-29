// Watches a finished executable start, and appends to it which pages that touches. static_tier/ahead.h is the other side.
// With --whole-runs it watches each run to its end, and nothing is read ahead but what those have touched.

import * as fs from "node:fs";
import { RUNTIME } from "./runtime";
import { keepUpTo } from "./segments";

const { STACK_BOTTOM, SEGMENT } = RUNTIME;
const [READ, MAP, WRITE, READ_LATER] = [0, 1, 2, 3];
const [AT_TERMINAL, ELSEWHERE, WITH_ENGINE] = [1, 2, 3];
/** The unit of the lists. */
const PAGE = 4096;
/** In milliseconds: for how long a process slows itself down, is watched, and has to touch nothing new for its start to be over. */
const [SLOWED, WATCHED, PAUSE] = [500, 2000, 60];

/** By page, how many others a run had touched before. */
type Turns = Map<number, number>;
/** With the turn at which each stage began, and of a whole run the first after its start. `pages` is by how they are touched. */
type Run = { stages: number[]; pages: Turns[]; started?: number };
type Kind = { areWhole: boolean; mapsByPage: boolean };

/** A process may be gone at any time. */
function attempt<T>(action: () => T) {
  try {
    return action();
  } catch {}
}

/** Of the main thread, from its state on. */
const statusOf = (pid: string) =>
  fs.readFileSync(`/proc/${pid}/task/${pid}/stat`, "latin1").split(") ").at(-1)!.split(" ");

/** A clock that stands still while a process waits for a processor or the disk, which would pass for the end of its start. */
function clockOf(pid: string) {
  let [time, lastLook, lastWork] = [0, performance.now(), Infinity];
  return () => {
    const [status, now] = [statusOf(pid), performance.now()];
    const work = 10 * (+status[11] + +status[12]);
    time += status[0] === "S" ? now - lastLook : Math.max(work - lastWork, 0);
    [lastLook, lastWork] = [now, work];
    return time;
  };
}

/** Takes a look for each `next`. */
function* watch(pid: string, run: Run, isWhole: boolean) {
  const { stages, pages } = run;
  const path = fs.readlinkSync(`/proc/${pid}/exe`);
  const size = 1024 * +/KernelPageSize: *(\d+)/.exec(fs.readFileSync("/proc/self/smaps", "latin1"))![1];
  const entries = new Uint32Array((2 * 2 ** 31) / size);
  const fd = fs.openSync(`/proc/${pid}/pagemap`, "r");
  using _ = { [Symbol.dispose]: () => fs.closeSync(fd) };
  const now = clockOf(pid);
  let [turn, isStarting, lastNews] = [0, true, now()];
  const note = (how: number, at: number) => {
    for (let n = at / PAGE; n < (at + size) / PAGE; n++) pages[how].getOrInsert(n, turn);
  };
  for (const start = lastNews; isWhole || now() < start + WATCHED; yield) {
    const maps = fs.readFileSync(`/proc/${pid}/maps`, "utf8");
    for (const [, first, last, rights, at, name] of maps.matchAll(/^(\w+)-(\w+) (...). (\w+) \S+ \d+ *(.*)/gm)) {
      let [from, to, offset] = [first, last, at].map(digits => parseInt(digits, 16));
      const [isOfFile, isFixed] = [name === path, from < 2 ** 32];
      if (isOfFile && rights === "---") stages[offset / SEGMENT / 2] ??= turn;
      if (!isOfFile && (name || !isFixed || rights !== "rw-")) continue;
      // The stack and the heap are at random addresses.
      if (!isOfFile) to = Math.min(to, STACK_BOTTOM);
      const count = Math.max(to - from, 0) / size;
      if (fs.readSync(fd, entries, 0, 8 * count, (8 * from) / size) < 8 * count) return;
      for (let n = 0; n < count; n++) {
        const [bits, address] = [entries[2 * n + 1], from + n * size];
        if (!(bits >>> 31)) continue;
        if (isOfFile) note(READ, offset + n * size);
        if (!isFixed || !isStarting) continue;
        // It is neither of a file nor the page of zeros.
        if ((bits & 0x21000000) === 0x1000000) note(WRITE, address);
        else if (isOfFile) note(MAP, address);
      }
    }
    if (pages[READ].size > turn) [turn, lastNews] = [pages[READ].size, now()];
    else isStarting &&= now() < Math.max(lastNews, start + SLOWED) + PAUSE;
    if (isWhole && !(isStarting &&= now() < start + WATCHED)) run.started ??= turn;
  }
}

/** The command may start the executable any number of times, and copies of it too. */
async function runsOf(size: number, cmd: string[], areWhole: boolean) {
  const [runs, known, watchers] = [[] as Run[], new Set(fs.readdirSync("/proc")), new Set<Generator>()];
  // The executable is slow until it has been put back.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, () => proc.kill(signal));
  const proc = Bun.spawn({ cmd, stdio: ["inherit", "inherit", "inherit"] });
  while (proc.exitCode === null && !proc.signalCode) {
    for (const pid of fs.readdirSync("/proc")) {
      if (known.has(pid) || attempt(() => fs.statSync(`/proc/${pid}/exe`).size) !== size) continue;
      // A child has the executable of its parent until it calls exec.
      const flags = attempt(() => statusOf(pid)[6]);
      if (+flags! & 0x40) continue;
      runs.push({ stages: [], pages: [READ, MAP, WRITE].map(() => new Map()) });
      (known.add(pid), watchers.add(watch(pid, runs.at(-1)!, areWhole)));
    }
    for (const watcher of watchers) if (attempt(() => watcher.next().done) !== false) watchers.delete(watcher);
    await new Promise(setImmediate);
  }
  for (const watcher of watchers) watcher.return(undefined);
  if (proc.exitCode !== 0) throw new Error(`the command has ended with ${proc.exitCode ?? proc.signalCode}`);
  return runs.filter(run => run.stages.length);
}

/** The pages that such a share of the runs has touched, each with its median turn. */
function votesOf(runs: Run[], how: number, share: number, counts = (page: number, turn: number, run: Run) => true) {
  const turns = new Map<number, number[]>();
  for (const run of runs)
    for (const [page, turn] of run.pages[how]) if (counts(page, turn, run)) turns.getOrInsert(page, []).push(turn);
  const chosen = [...turns].filter(([, all]) => all.length >= share * runs.length).sort(([a], [b]) => a - b);
  return new Map(chosen.map(([page, all]) => [page, all.sort((a, b) => a - b)[all.length >> 1]]));
}

type Touch = { first: number; count: number; how: number; turn: number };
/** One call is only sure to read 128 KB. A disk takes longer for two reads than for the few pages between them. */
function touchesOf(pages: Turns, how: number) {
  const touches: Touch[] = [];
  for (const [page, turn] of pages) {
    const last = touches.at(-1);
    if (!last || page > last.first + last.count + (how === READ ? 3 : 0) || page >> 5 !== last.first >> 5)
      touches.push({ first: page, count: 1, how, turn });
    else [last.count, last.turn] = [page + 1 - last.first, Math.min(last.turn, turn)];
  }
  return touches;
}

/** A page that is read in vain takes little time, but one that is mapped in vain counts as memory. */
function listsOfStage(runs: Run[], skipped: Turns[], share: number, { areWhole, mapsByPage }: Kind) {
  const [read, mapped, written] = [share, 0.75, 0.75].map((share, how) =>
    votesOf(
      runs,
      how,
      share,
      (page, turn, { started = Infinity }) => !skipped[how]?.has(page) && (how !== READ || turn < started),
    ),
  );
  // A run that is unlike these gets the copies too.
  for (const [page] of [...written].sort((a, b) => a[1] - b[1]).slice((4 << 20) / PAGE)) written.delete(page);
  // A fault maps 64 KB, except with --map-by-page.
  const maps = new Map<number, Touch>();
  for (const [page, turn] of mapped)
    if (!written.has(page) && !(maps.get(page >> 4)?.turn! <= turn))
      maps.set(page >> 4, { first: page, count: 1, how: MAP, turn });
  // To copy a page that is mapped already, the kernel interrupts the program.
  const writes = touchesOf(written, WRITE);
  for (const write of writes) write.turn = Math.min(write.turn, maps.get(write.first >> 4)?.turn ?? Infinity);
  const reads = touchesOf(read, READ);
  if (areWhole && runs.length) {
    const later = votesOf(runs, READ, share, page => !skipped[READ].has(page));
    for (const { first, count } of reads) for (let n = 0; n < count; n++) later.delete(first + n);
    // There has to be one, and the first page is read anyway.
    reads.push(...touchesOf(later.size ? later : later.set(0, 0), READ_LATER));
  }
  for (const page of written.keys()) mapped.delete(page);
  return [reads, [...writes, ...(mapsByPage ? touchesOf(mapped, MAP) : maps.values())]];
}

function listsOf(all: Run[], kind: Kind) {
  // A run that does little, such as one that prints its usage, has no say.
  const most = Math.max(...all.map(run => run.pages[READ].size));
  const runs = all.filter(run => run.pages[READ].size > most / 5);
  const having = (stage: number, of = runs) => of.filter(run => stage in run.stages);
  const plain = (of: Run[]) =>
    having(WITH_ENGINE, of).length < of.length ? of.filter(run => !(WITH_ENGINE in run.stages)) : of;
  const loaded = votesOf(runs, READ, 0.5, (page, turn, run) => turn < Math.min(...run.stages.flat()));
  const usual = [READ, MAP, WRITE].map(how => votesOf(plain(runs), how, 0.75));
  return [
    ...[touchesOf(loaded, READ), []],
    ...[AT_TERMINAL, ELSEWHERE].flatMap(stage =>
      listsOfStage(plain(having(stage).length ? having(stage) : runs), [loaded], 0.25, kind),
    ),
    ...listsOfStage(having(WITH_ENGINE), usual, 0.5, kind),
  ].map(list => list.sort((a, b) => +(a.how === READ_LATER) - +(b.how === READ_LATER) || a.turn - b.turn));
}

/** Returns what it has found, in words. */
export async function rehearse(link: string, cmd: string[], areWhole = false) {
  const path = fs.realpathSync(link);
  const [bytes, name, { mode }] = [fs.readFileSync(path), "bun static tier image:\0\0", fs.statSync(path)];
  const at = bytes.indexOf(name) + name.length;
  // See `embedded` in BunStaticTier.cpp.
  const [offset, , , plansReads, listed] = [0, 1, 2, 3, 4].map(n =>
    at < name.length ? 0 : Number(bytes.readBigUInt64LE(at + 8 * n)),
  );
  if (!plansReads) throw new Error("only a large program that was built with a profile can be rehearsed");
  const end = listed - (listed % 2) || Math.ceil(bytes.length / SEGMENT) * SEGMENT;
  // The file may be running.
  function replace(listed: number, size: number, more = new Uint32Array()) {
    bytes.writeBigUInt64LE(BigInt(listed), at + 32);
    keepUpTo(bytes, size + more.byteLength);
    const copy = `${path}.${process.pid}`;
    const fd = fs.openSync(copy, "ax", mode);
    // Larger pieces would be cached as folios, all of which seem to be touched.
    for (let n = 0; n < bytes.length; n += SEGMENT) fs.appendFileSync(fd, bytes.subarray(n, n + SEGMENT));
    (fs.ftruncateSync(fd, size), fs.appendFileSync(fd, Buffer.from(more.buffer)), fs.fchmodSync(fd, mode));
    (fs.closeSync(fd), fs.renameSync(copy, path));
  }
  let runs: Run[], lists: Touch[][];
  try {
    replace(end + 1, end);
    runs = await runsOf(end, cmd, areWhole);
    if (!runs.length) throw new Error("the command was not seen to start the program");
    lists = listsOf(runs, { areWhole, mapsByPage: plansReads === 2 });
  } catch (error) {
    replace(listed, bytes.length);
    throw error;
  }
  // The header of the image is read, not mapped.
  lists[0].push({ first: offset / PAGE, count: 1, how: READ, turn: 0 });
  const words = lists.flat().flatMap(({ first, count, how }) => [first, count | (how << 16)]);
  replace(end, end, new Uint32Array([...lists.map(list => list.length), ...words]));
  const megabytes = (stage: number) =>
    ((lists[2 * stage].reduce((sum, { count }) => sum + count, 0) * PAGE) / 2 ** 20).toFixed(1);
  return ["at a terminal", "elsewhere", "with the engine"]
    .map((name, n) => `${runs.filter(run => n + 1 in run.stages).length} runs ${name}: ${megabytes(n + 1)} MB`)
    .join(", ");
}
