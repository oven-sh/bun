import { ch, swapWordOfAll, wordOfAll } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { exactDirectory, isInexact } from "../sys/exact.ts";
import { cwd, readlinkSync } from "../sys/fs.ts";
import { pretence } from "../sys/pretence.ts";

export const MAX_PATH_BYTES = 4096;

/** The word of all isolates that counts the changes */
const CHANGES = 1039;
const GONE = " (deleted)";
let seen: u32 = 0;
let directory: Bytes | null = null;
let text: string | null = null;

const bytesFor = (found: string): Bytes => (isInexact(found) ? exactDirectory() : new TextEncoder().encode(found));

/** Without a separator at its end, unless it is the root. */
export function workingDirectory(): Bytes {
  const found = workingDirectoryText();
  return (directory ??= bytesFor(found));
}

export function workingDirectoryText(): string {
  if (wordOfAll(CHANGES) !== seen) forgetWorkingDirectory();
  return (text ??= lastKnown(cwd()));
}

/** What there is no more is said to be the root. */
function lastKnown(found: string): string {
  try {
    const link = found === "/" ? readlinkSync("/proc/self/cwd") : "";
    return link.endsWith(GONE) ? link.slice(0, -GONE.length) : found;
  } catch {
    return found;
  }
}

/** As the system has it at this moment. Empty if it is gone */
export function directoryNow(): Bytes {
  return pretence.directory !== "" ? workingDirectory() : exactDirectory();
}

export function forgetWorkingDirectory(): void {
  seen = wordOfAll(CHANGES);
  directory = text = null;
}

/** `inProgram` if it is none of the system's */
export function noteChangeOfDirectory(inProgram: string | null): void {
  while (!swapWordOfAll(CHANGES, seen, (seen + 1) >>> 0)) seen = wordOfAll(CHANGES);
  forgetWorkingDirectory();
  text = inProgram ?? cwd();
}

export function copiedTo(buf: Uint8Array, bytes: Uint8Array): View<Uint8Array> {
  buf.set(bytes);
  return buf.subarray(0, bytes.length);
}

export function isSeparator(c: u8): boolean {
  return c === ch("/") || c === ch("\\");
}
