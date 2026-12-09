"use dough";
// The system lets who works for a program take turns with it on its processor, whatever the priorities are. So they keep off it.
import { getenv, sleep, swapWordOfAll, sys, u64, wordOfAll, wrapU64 } from "dough";

/** Or -1 */
function below(most: number, text: string | undefined): i32 {
  const n = parseInt(text ?? "");
  return n >= 0 && n < most ? n | 0 : -1;
}

/** A filter of system calls may kill who asks. */
const mayAsk = (): boolean => sys.isFiltered(21) === 0;

function inUse(): i32 {
  const found = new Uint32Array(1);
  return mayAsk() && sys.processorInUse(found, 0) === 0 && found[0] < 1024 ? found[0] | 0 : -1;
}

const bit = (n: int): u64 => wrapU64(1n << u64(n & 63));

function allowed(): BigUint64Array | null {
  const all = new BigUint64Array(16);
  return mayAsk() && sys.keptTo(0, 128, all) > 0 ? all : null;
}

/** If it is among them, and not alone */
function takeOut(n: int, all: BigUint64Array): boolean {
  if (n < 0 || (all[(n >> 6) & 15] & bit(n)) === 0n) return false;
  all[(n >> 6) & 15] ^= bit(n);
  const isDone = all.some(bits => bits !== 0n);
  if (!isDone) all[(n >> 6) & 15] ^= bit(n);
  return isDone;
}

let keptTo = "";

/** Which one this thread has left now. It does not come back if it has been sent elsewhere since. */
function exchange(left: int, wanted: int): int {
  const all = left === wanted ? null : allowed();
  if (all === null) return left;
  if (left >= 0 && (keptTo === "" || keptTo === all.join())) all[(left >> 6) & 15] |= bit(left);
  const now = takeOut(wanted, all) ? wanted : -1;
  if (now !== left && sys.keepTo(0, 128, all) !== 0) return left;
  keptTo = all.join();
  return now;
}

/** For another process: the processor and whose it is */
export function claim(): string {
  return inUse() + " " + sys.processNumber();
}

let respected: string | null = null;

/** At first that of who has started this process */
export function respectedClaim(): string {
  return respected ?? getenv("DOUGH_CLAIM") ?? "";
}

/** Or -1 */
export function claimedProcessor(): int {
  return below(1024, respectedClaim());
}

export function respect(claimed: string): void {
  const wanted = below(1024, claimed), now = exchange(claimedProcessor(), wanted);
  if (now < 0 || now === wanted) respected = now < 0 ? "" : claimed;
}

/** Once the program has ended, for which it waits so many milliseconds */
export function comeBack(patience: int): void {
  const program = below(1 << 30, respectedClaim().split(" ").at(1));
  for (let left = patience; program > 0; left--, sleep(1)) {
    if (sys.kill(program, 0) !== 0) return respect("");
    if (left <= 0) return;
  }
}

/** See engine/wasm/commons.ts */
const AMONG_THREADS = 1039;

/** From those that help this one */
export function claimAmongThreads(): void {
  swapWordOfAll(AMONG_THREADS, wordOfAll(AMONG_THREADS), (inUse() + 1) >>> 0);
}

let seen: u32 = 0;
let leftAlone = -1;

/** By those, now and then while they work */
export function keepOff(): void {
  const word = wordOfAll(AMONG_THREADS);
  if (word !== seen) leftAlone = exchange(leftAlone, Math.min((seen = word), 1024) - 1);
}

/** Before they wait for long. The process has not ended until they have, for which they need a processor. */
export function letGo(): void {
  leftAlone = exchange(leftAlone, -1);
  seen = 0;
}
