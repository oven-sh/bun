"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, isAsciiDigit } from "../../rust/bytes.ts";
import { systemDieOf, systemMemory } from "../../rust/calls.ts";
import { unreachable } from "../../rust/core.ts";
import { systemExit } from "../../rust/system.ts";
import { isInstalling, lockToRead } from "../../rust/threads.ts";
import { ch, isWithThreads, letters } from "dough";
import { FileFile as File, PRE_EXIT_CALLBACKS, ThrownSysErrorError, indexOf, restore, runExitCallbacks } from "../ahead.ts";
import { fdCwd, mutexLock } from "../bun-core/util.ts";
import { flush } from "./core/output.ts";

export function getTotalMemorySize(): usize {
  return systemMemory();
}

export function memoryThatIs(name: Bytes): usize {
  let text2: Pinned<Buf>;
  try {
    text2 = File.readFromFd(fdCwd(), letters("/proc/meminfo"));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    text2 = new Buf();
  }
  const text = text2.room.subarray(indexOf(text2.bytes(), name) ?? text2.length, text2.length);
  let sum: usize = 0;
  let skips = true;
  for (const item of text) {
    if (skips && !isAsciiDigit(item)) continue;
    skips = false;
    if (!isAsciiDigit(item)) break;
    sum = sum * 10 + ((item - ch("0")) & 255);
  }
  return sum * 0x400;
}

class TopLevel implements Value {
  constructor(public dir: Bytes) {}
}

const TOP_LEVEL: Pinned<TopLevel> = new TopLevel(letters("."));

export function setTopLevelDir(dir: Bytes): void {
  TOP_LEVEL.dir = dir;
}

/** It stays as it is while packages are installed. */
export function topLevelDir(): Bytes {
  "use inline";
  if (!isInstalling()) lockToRead();
  return TOP_LEVEL.dir;
}

export function exit(code: u32): never {
  "use alone";
  "use among threads";
  flush();
  if (isWithThreads()) systemExit(code);
  for (const item of mutexLock(PRE_EXIT_CALLBACKS).taken().all()) item();
  runExitCallbacks();
  flush();
  restore();
  systemExit(code);
  unreachable();
}

export function raiseIgnoringPanicHandlerRaw(signal: i32): never {
  "use inline";
  flush();
  restore();
  raiseDefaultAction(signal);
}

function raiseDefaultAction(signal: i32): never {
  "use inline";
  systemDieOf(signal);
  unreachable();
}
