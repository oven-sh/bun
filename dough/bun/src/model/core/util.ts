"use on demand";
import { concat, indexOfChar } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../rust/bytes.ts";
import { systemEnding, systemPoll, systemProcessors, systemStart, systemStartAgain, systemWait } from "../../../rust/calls.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { asUtf8, hasStack, stackLeft } from "../../../rust/highway.ts";
import { boxed } from "../../../rust/pointers.ts";
import {
  nanoseconds,
  random64,
  systemArguments,
  systemClose,
  systemEnvironment,
  systemOpen,
  systemProgram,
  systemVariable,
} from "../../../rust/system.ts";
import { restoreStdio } from "../../../rust/testing.ts";
import { Vec, filled, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, letters, mostThreads, u64, wrapI64, wrapU64 } from "dough";
import { Destination, disableBuffering, indexOfCharUsize, printTintedTo, resetTerminalAll, sliceToNul } from "../../ahead.ts";
import { ErrorTag, ThrownErrorError } from "../../bun-core/error.ts";
import {
  type Fd,
  PATH_BUFFER_ZEROED,
  RESTART_ARGUMENTS,
  type SpawnStatus,
  type StackCheck,
  StdinBehavior,
  Timespec,
  getThreadCount as bunCoreUtilGetThreadCount,
  which,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
} from "../../bun-core/util.ts";
import { bunErrnoSystemErrnoName } from "../../errno/index.ts";
import type { Blocks, ReadOnce } from "../../exe-format/mapped-file.ts";
import { exit } from "../core.ts";
import { flush } from "./output.ts";
import { HANDED_ON, type Pollfd, checked } from "../libc/unix.ts";

export function init(): StackCheck {
  return 0;
}

export function update(it: StackCheck): StackCheck {
  "use inline";
  it = 0;
  return it;
}

export function isSafeToRecurse(it: StackCheck): boolean {
  "use inline";
  return hasStack() && (it === 0 || stackLeft() > it);
}

export function remaining(it: StackCheck): usize {
  return Math.max(stackLeft() - it, 0);
}

/** Some frames are twice as large as those of rustc. */
export function withAtMost(it: StackCheck, bytes: usize): StackCheck {
  "use inline";
  return Math.max(it, Math.max(stackLeft() - bytes * 2, 0));
}

export function forEachInParallel(items: Pinned<Blocks>, work: (a: Pinned<ReadOnce>) => void): void {
  "use inline";
  for (let it = items.next(); it !== null; it = items.next()) work(it);
}

export function pollOnce(fds: Lasting<Pollfd[]>, timeoutMs: i32): i32 {
  const numbers = mappedList<Pollfd, i32>(fds, item => item.fd);
  const wanted = mappedList<Pollfd, i16>(fds, item => item.events);
  const found = pinned(vecOf(filled<i16>(fds.length, 0)));
  const result = systemPoll(numbers.all(), wanted.all(), found.all(), timeoutMs);
  const all = found.all();
  const count = Math.min(fds.length, all.length);
  for (let i = 0; i < count; i++) {
    const events = all[i];
    fds[i] = fds[i].withRevents(events);
  }
  return checked(result) | 0;
}

export function spawnSyncInheritImpl(argv: Lasting<Bytes[]>, stdin: StdinBehavior): SpawnStatus {
  const words = mappedList<Bytes, Bytes>(argv, item => item);
  const buf = PATH_BUFFER_ZEROED();
  let path: Bytes | null;
  done: {
    if (words.length > 0) {
      const name = words.room[0];
      if (indexOfChar(name, ch("/")) !== null) {
        path = name;
        break done;
      }
    }
    if (words.length > 0) {
      const name = words.room[0];
      path = which(buf, systemVariable(letters("PATH")) ?? NOTHING, letters("."), name) ?? null;
    } else {
      path = null;
    }
  }
  if (path === null) throw new ThrownErrorError({ kind: ErrorTag.FileNotFound });
  const variables = mappedList<Bytes, Bytes>(systemEnvironment().all(), item => item.subarray(0, item.length - 1));
  const input = stdin === StdinBehavior.Ignore ? systemOpen(-100, letters("/dev/null"), 0x80000, 0) : 0;
  const pid = systemStart(path, words.all(), variables.all(), NOTHING, vecOf<i32>([input, 1, 2]).all(), [false, -1, -1, false, 0]);
  if (input > 0) systemClose(input);
  if (pid < 0 || systemWait(pid | 0, 0) < 0) throw new ThrownErrorError({ kind: ErrorTag.Unexpected });
  const status = systemEnding();
  return (status & 127) === 0 ? (status >> 8) & 255 : -1;
}

export function getenvZ(key: Bytes): Bytes | null {
  return systemVariable(key);
}

export function getenvZAnyCase(key: Bytes): Bytes | null {
  const all: Lasting<Bytes[]> = systemEnvironment().all();
  let found: Bytes | null = null;
  for (const item of all) {
    const line: Bytes = item.subarray(0, item.length - 1);
    const end = indexOfCharUsize(line, ch("=")) ?? line.length;
    if (eqIgnoreAsciiCase(line.subarray(0, end), key)) {
      found = line.subarray(Math.min(end + 1, line.length));
      break;
    }
  }
  return found;
}

export function argvStorage(): Lasting<Bytes[]> {
  return mappedList<Bytes, Bytes>(systemArguments().all(), item => zBoxFromBytes(item)).all();
}

export function reloadProcess(clearTerminal: boolean, mayReturn: boolean): void {
  if (clearTerminal) {
    flush();
    disableBuffering();
    resetTerminalAll();
  }
  restoreStdio();
  const bytess = RESTART_ARGUMENTS[0];
  const words = bytess !== null ? bytess.all() : argvStorage();
  const localkey = HANDED_ON();
  const more = pinned(localkey.value.taken());
  const all = mappedList<Bytes, Bytes>(words, item => zBoxAsBytes(item));
  const bufs = more.all();
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(bufs.length);
  for (const buf of bufs) vec.push(buf.bytes());
  const errno = 0 - systemStartAgain(all.all(), vec.all(), 0);
  const name = bunErrnoSystemErrnoName(errno | 0) ?? "unknown error";
  const p0 = systemProgram();
  printTintedTo(
    Destination.Stderr,
    c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Failed to reload "${c.b}${asUtf8(p0)}${c.r}": ${name} ${c.d}(execve)${c.r}\n`,
  );
  if (!mayReturn) exit(1);
}

export function execSelf(args: Lasting<Bytes[]>, keepOpen: Fd | null): i32 {
  "use tool";
  const all = argvStorage();
  const count = Math.min(all.length, 1);
  const words = pinned(new Vec<Bytes>());
  for (let i = 0; i < count; i++) words.push(zBoxAsBytes(all[i]));
  for (const arg of args) words.push(arg);
  const localkey = HANDED_ON();
  const more = pinned(localkey.value.taken());
  const bufs = more.all();
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(bufs.length);
  for (const buf of bufs) vec.push(buf.bytes());
  return (0 - systemStartAgain(words.all(), vec.all(), keepOpen ?? 0)) | 0;
}

export function selfExePath(): Bytes {
  return zBoxAsZstr(boxed(zBoxFromBytes(systemProgram())).value);
}

export function getThreadCount(): u16 {
  "use inline";
  return Math.min(mostThreads(), bunCoreUtilGetThreadCount());
}

export function WTF__numberOfProcessorCores(): i32 {
  return systemProcessors();
}

export function fastRandom(): u64 {
  return random64();
}

export function newSensitiveCString(bytes: Bytes): Bytes {
  return kept(sliceToNul(bytes));
}

export function asBytesWithNul(it: Bytes): Bytes {
  "use inline";
  const buffer = pinned(concat(it, letters("\u0000")));
  return buffer.bytes();
}

export function nowReal(): Timespec {
  const now = nanoseconds(true);
  return new Timespec(wrapI64(wrapU64(now / 0x3b9aca00n)), wrapI64(wrapU64(now % 0x3b9aca00n)));
}

export function nowCoarse(): Timespec {
  return nowReal();
}

export function newOnce<T>(): T | null {
  return null;
}

export function newOnce2<T>(): T | undefined {
  return undefined;
}
