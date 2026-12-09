"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { caught, orNull } from "../../rust/core.ts";
import { Vec, filled, only, pinned } from "../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { BUN_FEATURE_FLAG_NO_ORPHANS } from "../bun-core/env-var.ts";
import { bufPrintZ, parseDecimal } from "../bun-core/fmt.ts";
import { immutableLastIndexOfChar, isNonEmptyField, split, splitAny } from "../bun-core/string/immutable.ts";
import type { Fd } from "../bun-core/util.ts";
import { i32TryFromTryFrom, i32TryFromWide } from "../common/answers.ts";
import { getpid } from "../model/core/ffi.ts";
import { enable } from "../model/io/parent-death-watchdog.ts";
import { kill, waitpid } from "../model/spawn-sys/ffi.ts";
import { borrow } from "../model/sys/file.ts";
import { Dir } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { CloseOnDrop, RDONLY, iterate, open } from "../sys/index.ts";

function filled4I32(x: i32): Lasting<i32[]> {
  "use inline";
  return pinned(new Room4I32(new Array<i32>(4).fill(x))).all;
}

/**
 * Exit code used when the watchdog fires. 128 + SIGHUP, matching the
 * convention for "terminated because the controlling end went away".
 */
export const EXIT_CODE: u8 = 128 + 1;

class Room4I32 implements Value {
  constructor(readonly all: Inline<Lasting<i32[]>, 4>) {}
}

/**
 * `bun run`/`bunx` set this to the script's pgid (= script pid, since we
 * `setpgid(0,0)` in the child) so the exit callback can `kill(-pgid, KILL)`.
 * Process-group membership survives reparenting to launchd/init, so this
 * reaches grandchildren that the libproc/procfs walk would miss once the
 * script itself has exited. Stack-disciplined for nested `spawnSync` (e.g.
 * `pre`/`post` lifecycle scripts) — though in practice depth is 1.
 *
 * `[AtomicI32; 4]` instead of `RacyCell<[pid_t; 4]>`: `pid_t` is `i32` on
 * every Unix target, and per-slot atomics let push/read use safe
 * `.store()/.load()` instead of an `unsafe` raw-pointer deref. Ordering stays
 * Relaxed — `SYNC_PGIDS_LEN` is the publish point.
 */
const SYNC_PGIDS_BUF: Lasting<i32[]> = filled4I32(0);

const SYNC_PGIDS_LEN: Lasting<usize[]> = only<usize>(0);

/**
 * Returns true if the push was recorded; caller must pop iff true. Depth >4
 * would lose stack discipline if push were a silent no-op while pop wasn't.
 */
export function pushSyncPgid(pgid: i32): boolean {
  "use inline";
  const len = SYNC_PGIDS_LEN[0];
  if (len >= 4) return false;
  SYNC_PGIDS_BUF[len] = pgid;
  const given = len + 1;
  SYNC_PGIDS_LEN[0] = given;
  return true;
}

export function popSyncPgid(): void {
  "use inline";
  const len = SYNC_PGIDS_LEN[0];
  if (len > 0) {
    const given = len - 1;
    SYNC_PGIDS_LEN[0] = given;
  }
}

/**
 * SIGKILL every registered script pgroup + the macOS uniqueid-tracked set.
 * Scoped to the `spawnSync` script(s) — does NOT call `killDescendants()`,
 * which is rooted at `getpid()` and would take out unrelated `Bun.spawn`
 * siblings when `spawnSync` is reached from inside a live VM (e.g.
 * FFI's system-root-dir lookup shelling out to `xcrun`).
 */
export function killSyncScriptTree(): void {
  const len = SYNC_PGIDS_LEN[0];
  for (let i = 0; i < len; i++) {
    const pgid = SYNC_PGIDS_BUF[i];
    // Linux: subreaper-adopted setsid escapees are killed by
    // `killSubreaperAdoptees()` in `spawnPosix`'s disarm defer (which can
    // tell them apart from `Bun.spawn` siblings via the pre-arm snapshot).
    if (pgid > 1) kill(0 - pgid, 9);
  }
}

/**
 * Full-process teardown: pgroups + tracked + getpid()-rooted tree.
 * Only safe to call when the whole Bun process is exiting.
 */
function killSyncPgroupsAndDescendants(): void {
  "use inline";
  killSyncScriptTree();
  killDescendants();
}

/**
 * Called from `main()` before the CLI starts. Checks the env var and enables
 * the watchdog as early as possible so the Linux `prctl` window is minimal.
 * `bunfig.toml`'s `[run] noOrphans` and the `--no-orphans` flag call
 * `enable()` directly later in startup if the env var wasn't set.
 *
 * `#[inline]`: this is on the unconditional startup path and is just an
 * env-var flag check that almost always early-returns. Folding it into
 * `main()` avoids a cross-crate call frame on every process start; the
 * rare-taken arm body lives in `#[cold] enable()`.
 */
export function install(): void {
  "use inline";
  if (!(BUN_FEATURE_FLAG_NO_ORPHANS.get() ?? false)) return;
  enable();
}

/**
 * Registered with `Global.addExitCallback` so it runs from `Bun__onExit`
 * (atexit on macOS, at_quick_exit on Linux, and the explicit `Global.exit`
 * path). C calling convention because that's the exit-callback ABI.
 */
export function onProcessExit(): void {
  killSyncPgroupsAndDescendants();
}

/**
 * Walk the process tree rooted at `getpid()` and SIGKILL every descendant.
 *
 * Pid-reuse safety: enumeration is a point-in-time snapshot, so a pid we
 * collect could exit and be recycled by an unrelated process before we
 * signal it. To avoid killing an innocent process we use a
 * stop-verify-kill pattern:
 *   1. Enumerate children of `parent`.
 *   2. For each child `c`: SIGSTOP it, then re-read `c`'s ppid. If it's no
 *      longer `parent`, the pid was recycled in the (microsecond) window
 *      between enumerate and STOP — undo with SIGCONT and skip. Otherwise
 *      `c` is now frozen and confirmed ours; recurse into it.
 *   3. Once the whole tree is frozen, SIGKILL each pid (leaves-first).
 *      SIGKILL terminates stopped processes directly — no SIGCONT needed —
 *      and unlike SIGTERM can't be trapped or ignored.
 * A frozen process can neither exit (so its pid can't be reused) nor fork
 * (so its child set is stable while we recurse), which is what makes the
 * verify step sufficient. The only forking process is `self`, and we're in
 * the exit handler — not forking.
 */
function killDescendants(): void {
  const selfPid = getpid();
  const toVisit = pinned(new Vec<i32>());
  const toKill = pinned(new Vec<i32>());
  toVisit.push(selfPid);
  const buf = filled<i32>(4096, 0);
  // Hard cap on tree size so a fork bomb under us can't make exit hang.
  while (toVisit.length !== 0 && toKill.length < 0x1000) {
    const parent = toVisit.swapRemoveNumber(toVisit.length - 1);
    const n = listChildPids(parent, buf);
    if (n === null) continue;
    for (let i = 0; i < n; i++) {
      const child = buf[i];
      if (child === selfPid || child <= 1) continue;
      // Freeze first, then confirm it's still the process we enumerated.
      if (kill(child, 19) !== 0) continue;
      if (parentPidOf(child) !== parent) {
        // Recycled between enumerate and STOP — undo and skip.
        kill(child, 18);
        continue;
      }
      // OOM after we've already STOPped+verified this child — kill it
      // now rather than leaving it frozen and absent from to_kill.
      toKill.reserve(1);
      toKill.push(child);
      toVisit.reserve(1);
      toVisit.push(child);
    }
  }
  // Reverse: leaves first. SIGKILL terminates stopped processes directly.
  let i: usize = toKill.length;
  while (i > 0) {
    i--;
    kill(toKill.room[i], 9);
  }
}

/**
 * Enumerate our direct children into `out`. Used by `spawnPosix`
 * to snapshot pre-existing siblings before arming subreaper, so the post-wait
 * `killSubreaperAdoptees` can tell adopted orphans apart from `Bun.spawn`
 * siblings (both have ppid==us). Returns the slice written; empty on
 * enumeration failure.
 */
export function snapshotChildren(out: Lasting<i32[]>): Lasting<i32[]> {
  "use inline";
  const selfPid = getpid();
  const n = listChildPids(selfPid, out) ?? 0;
  return subarray(out, 0, n);
}

/**
 * SIGKILL every direct child of ours that isn't in `siblings`,
 * plus its entire subtree. Called from `spawnPosix`'s defer *before*
 * disarming subreaper, so subreaper-adopted setsid daemons (ppid==us) are
 * killed while we can still find them — closing the window where the
 * daemon's intermediate parent exits between disarm and `onProcessExit` →
 * `killDescendants()` and the daemon escapes to init.
 *
 * `siblings` is the pre-arm `snapshotChildren()` set; anything not in it was
 * either the script (already reaped) or adopted via subreaper during this
 * spawnSync. A `Bun.spawn` from a Worker thread *during* spawnSync would
 * also land here and be killed — `--no-orphans` is opt-in aggressive cleanup
 * and would kill it at process-exit via `killDescendants()` anyway.
 */
export function killSubreaperAdoptees(siblings: Lasting<i32[]>): void {
  const selfPid = getpid();
  const buf = filled<i32>(4096, 0);
  // Iterate: kill non-sibling direct children's subtrees, reap, re-read.
  // After we kill an adoptee's subtree, anything that raced (forked between
  // enumerate and STOP) reparents to us and shows up next pass. Bounded by
  // tree depth; 64 is far past any sane chain.
  let rounds: u8 = 64;
  while (rounds > 0) {
    const n = listChildPids(selfPid, buf);
    if (n === null) return;
    let killedAny: boolean = false;
    for (let i = 0; i < n; i++) {
      const child = buf[i];
      if (child <= 1 || child === selfPid) continue;
      if (siblings.includes(child)) continue;
      killTreeRootedAt(child, selfPid);
      killedAny = true;
    }
    // Reap what we just killed so their children (if any raced) reparent.
    while (!(waitpid(-1, null, 1) <= 0)) {}
    if (!killedAny) return;
    rounds = (rounds - 1) & 255;
  }
}

/**
 * Freeze-walk-kill the subtree rooted at `root` (inclusive). Same SIGSTOP +
 * ppid-verify + leaves-first-SIGKILL discipline as `killDescendants()`, just
 * not rooted at ourselves. `expectedPpidOfRoot` lets the caller verify
 * `root` itself before recursing (ppid==us for subreaper adoptees).
 */
function killTreeRootedAt(root: i32, expectedPpidOfRoot: i32): void {
  const toVisit = pinned(new Vec<i32>());
  const toKill = pinned(new Vec<i32>());
  if (kill(root, 19) !== 0) return;
  if (parentPidOf(root) !== expectedPpidOfRoot) {
    kill(root, 18);
    return;
  }
  toKill.reserve(1);
  toKill.push(root);
  toVisit.reserve(1);
  toVisit.push(root);
  const buf = filled<i32>(4096, 0);
  while (toVisit.length !== 0 && toKill.length < 0x1000) {
    const parent = toVisit.swapRemoveNumber(toVisit.length - 1);
    const n = listChildPids(parent, buf);
    if (n === null) continue;
    for (let i = 0; i < n; i++) {
      const child = buf[i];
      if (child <= 1) continue;
      if (kill(child, 19) !== 0) continue;
      if (parentPidOf(child) !== parent) {
        kill(child, 18);
        continue;
      }
      toKill.reserve(1);
      toKill.push(child);
      toVisit.reserve(1);
      toVisit.push(child);
    }
  }
  let i: usize = toKill.length;
  while (i > 0) {
    i--;
    kill(toKill.room[i], 9);
  }
}

/**
 * Best-effort ppid lookup for an arbitrary pid. Returns 0 if the process
 * doesn't exist or the lookup failed (which the caller treats as "not the
 * parent we expected").
 */
function parentPidOf(pid: i32): i32 {
  const pathBuf = zeros(64);
  const path = bufPrintZ(pathBuf, `/proc/${pid}/stat`);
  if (path === null) return 0;
  const readBuf2 = zeros(512);
  const stat = readFileOnce(path, readBuf2);
  if (stat === null) return 0;
  // Format: "pid (comm) state ppid …". `comm` may contain spaces and
  // parens; the *last* ')' terminates it. Field 1 after that is state,
  // field 2 is ppid.
  const rparen = immutableLastIndexOfChar(stat, ch(")"));
  if (rparen === null) return 0;
  const iterator = split(stat.subarray(rparen + 1), letters(" "));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!isNonEmptyField(next)) continue;
    all.push(next);
  }
  let left = all.all();
  // state
  if (left.length > 0) left = subarray(left, 1);
  const left2 = left;
  if (left2.length > 0) left = subarray(left2, 1);
  if (left2.length === 0) return 0;
  const ppidStr = left2[0];
  return parseDecimal<i32>(ppidStr, i32TryFromTryFrom, i32TryFromWide) ?? 0;
}

/**
 * Enumerate direct children of `parent` into `out`. Returns the number of
 * pids written, or null if enumeration failed / is unsupported. May truncate
 * to `out.len`.
 */
function listChildPids(parent: i32, out: Lasting<i32[]>): usize | null {
  "use inline";
  // proc_listchildpids returns the *count* of pids written (libproc.c
  // already divides the kernel's byte count by sizeof(int)); buffersize
  // is in bytes.
  return listChildPidsLinux(parent, out);
}

/**
 * Linux: read `/proc/<parent>/task/<tid>/children` for every thread of
 * `parent`. Each file is a space-separated list of child pids whose
 * `getppid()` is `parent` and which were created by that specific thread.
 * Requires CONFIG_PROC_CHILDREN (enabled on every distro kernel that matters).
 */
function listChildPidsLinux(parent: i32, out: Lasting<i32[]>): usize | null {
  const pathBuf = zeros(64);
  let w = pathBuf;
  const bytes = bytesOf(`/proc/${parent}/task`);
  const fits = Math.min(bytes.length, w.length);
  w.set(bytes.subarray(0, fits));
  w = w.subarray(fits);
  if (fits !== bytes.length) return null;
  const n = 64 - w.length;
  const taskPath = pathBuf.subarray(0, n);
  const result: Pinned<Dir> | null = orNull(() => Dir.open(taskPath), ThrownSysErrorError);
  if (result === null) return null;
  using tasks = result;
  let written: usize = 0;
  // Sized so a single read can saturate the 4096-pid `out` buffer
  // (~8 bytes per "1234567 " entry × 4096).
  const readBuf2 = zeros(32768);
  const it = iterate(tasks.fd);
  for (;;) {
    const entry = caught(() => it.next(), ThrownSysErrorError);
    if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
    if (written >= out.length) break;
    // Each entry is a tid (numeric directory).
    const tid = parseDecimal<i32>(entry.name, i32TryFromTryFrom, i32TryFromWide);
    if (tid === null) continue;
    const childrenPath = bufPrintZ(pathBuf, `/proc/${parent}/task/${tid}/children`);
    if (childrenPath === null) continue;
    const data = readFileOnce(childrenPath, readBuf2);
    if (data === null) continue;
    const iterator = splitAny(data, letters(" \n"));
    for (let pidStr = iterator.next(); pidStr !== null; pidStr = iterator.next()) {
      if (!isNonEmptyField(pidStr)) continue;
      if (written >= out.length) break;
      const child = parseDecimal<i32>(pidStr, i32TryFromTryFrom, i32TryFromWide);
      if (child === null) continue;
      out[written] = child;
      written++;
    }
  }
  return written;
}

/**
 * Single-shot open+read+close into `buf`. Exit-handler helper — avoids
 * allocating (so no `File.readFrom`) and swallows the `bun.sys` error info
 * we don't need.
 */
function readFileOnce(path: Bytes, buf: Bytes): Bytes | null {
  const result: Fd | null = orNull(() => open(path, RDONLY, 0), ThrownSysErrorError);
  if (result === null) return null;
  using file = pinned(CloseOnDrop.new(result));
  let written: usize | null;
  try {
    written = borrow(file.value).readAll(buf);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    written = null;
  }
  if (written === null) return null;
  return buf.subarray(0, written);
}
