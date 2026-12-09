"use dough";
// For `bun compile`, and for what it has made
import { environment, getenv, latin1, Launch, pathOfProgram, sys } from "dough";
import { closeSync, existsSync, mkdirSync, openSync, readlinkSync, writeFileSync } from "node:fs";
import { sealProgramAhead } from "../../engine/host/c-files.ts";
import * as Table from "../../engine/host/compiled.ts";
import { BadPattern, parseFlags, PatternParser } from "../../engine/index.ts";
import { dirname } from "../../engine/host/system.ts";
import { hasRoomToCompile, placeOfCompiler } from "../../engine/tier-places.ts";
import { makeAll, readRegular, removeAll } from "../sys/disk.ts";
import { Buf } from "./buf.ts";
import type { Bytes } from "./bytes.ts";
import kit from "./kit.txt" with { type: "text" };
import { textOfUtf8 } from "./texts.ts";

export const useProgramFile = (fd: i32, offset: usize): void => Table.useProgramFile(fd, offset);

export function hasProgramFile(): boolean {
  const word = process.argv.find(it => it.startsWith("--aot-graph-fd="));
  if (word === undefined) return process.argv.at(2)?.startsWith("--aot-program-file=") === true;
  const head = readRegular("/proc/self/fd/" + word.slice(word.indexOf("=") + 1), 8, 5, true);
  return typeof head !== "number" && latin1(head) === "Dough";
}

export function standForProgram(path: Bytes, typed: Bytes): void {
  Table.compiled.executable = textOfUtf8(path);
  Table.compiled.typed = textOfUtf8(typed);
}

export function errorInPattern(pattern: Bytes, flags: Bytes): Pinned<Buf> | null {
  try {
    new PatternParser(textOfUtf8(pattern), parseFlags(textOfUtf8(flags)), true).parse();
    return null;
  } catch (e) {
    if (!(e instanceof BadPattern)) return null;
    return Buf.ofText(e.message.startsWith("Invalid flags") ? "Invalid regular expression: invalid flags" : e.message);
  }
}

function unpackKit(into: string): void {
  for (let at = 0; at < kit.length; ) {
    const first = kit.indexOf("\n", at), second = kit.indexOf("\n", first + 1), path = into + "/" + kit.slice(at, first);
    at = second + 1 + (Number(kit.slice(first + 1, second)) | 0);
    makeAll(dirname(path), 0o700);
    writeFileSync(path, kit.slice(second + 1, at));
  }
}

/** tools/finish.ts makes it fast. It works without. What is wrong with the file, or "". */
export function finishExecutable(directory: i32, name: Bytes, id: Bytes): string {
  "use alone";
  const path = textOfUtf8(name), self = pathOfProgram(), temporary = getenv("TMPDIR") ?? "/tmp";
  const executable = directory < 0 || path.startsWith("/") ? path : readlinkSync("/proc/self/fd/" + directory) + "/" + path;
  const head = readRegular(executable, 0, 4, true);
  if (typeof head === "number" || latin1(head) !== "\x7fELF" || sealProgramAhead(executable)) return "";
  const work = temporary + "/bun-compile-" + sys.processNumber() + "-" + Date.now(), status = new Int32Array(1);
  try {
    mkdirSync(work, 0o700);
    unpackKit(work);
    const compiler = hasRoomToCompile(work) ? placeOfCompiler(work) : "", nothing = openSync("/dev/null", 0o2000002);
    using launch = new Launch();
    for (const fd of [nothing, nothing, 2]) launch.share(fd);
    const kept = environment().filter(line => ["DOUGH", "JOBS=", "BUN_COMPILE_", "HOME=", "XDG_CACHE_HOME="].some(start => line.startsWith(start)));
    const words = [self, "--no-env-file", work + "/tools/finish.ts", compiler, executable.startsWith("/") ? executable : process.cwd() + "/" + executable, latin1(id), process.cwd()];
    const pid = launch.start(self, words, [...kept, "DOUGH_TIER=", "DOUGH_UNFINISHED=" + work + "/unfinished", "TMPDIR=" + work], work, { isDetached: false, user: -1, group: -1 });
    closeSync(nothing);
    while (pid > 0 && sys.waitForNumber(pid, status, 0, new BigInt64Array(18)) === -4);
  } catch {}
  const isUnfinished = existsSync(work + "/unfinished");
  removeAll(work);
  if (status[0] === 65 << 8) return 'The checker has refused a module that says "use dough"';
  return isUnfinished ? "The executable could not be finished" : "";
}
