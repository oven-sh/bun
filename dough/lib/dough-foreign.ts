// Outside of the guarantee. nucleus/README.md, "Foreign code"

declare function $mayBeForeign(): boolean;
declare function $foreignPlace(which: Int<0, 5>): u64;
declare function $callForeign(address: u64, words: BigUint64Array, how: Int<0, 3>): u64;
declare function $callQuickly(address: u64, a: u64, b: u64, c: u64, d: u64): u64;
declare function $callWords(address: u64, a: u64, b: u64, c: u64, d: u64): u64;
declare function $callReals(address: u64, a: u64, b: u64): u64;
declare function $linger(bell: u32): void;
declare function $foreignView(address: u64, length: usize): View<Uint8Array>;
declare function $foreignBytes(address: u64, length: usize): Uint8Array;
declare function $forgetForeign(bytes: Own<Uint8Array>): void;

type Answer = (who: u64, registers: u64, stack: u64) => u64;
let answer: Answer | null = null;
let named: ((word: u64) => void) | null = null;
let isModel = false;

/** All else traps if not. */
export function mayBeForeign(): boolean {
  return $mayBeForeign();
}

/** Of `dlsym`, of what answers a callback at once, of what notes it for later, of the context of this thread, and of the two that answer by name */
export function foreignPlace(which: Int<0, 5>): u64 {
  return $foreignPlace(which);
}

/** It must not throw. */
export function answerWith(how: Own<Answer>): void {
  answer = how;
  isModel = false;
}

/** `how` calls what names lead to. It never runs: it is for the compiler to know when they may. */
export function expectNames(how: Own<(word: u64) => void>): void {
  named = how;
}

function comeBack(word: u64): void {
  "use cold";
  $answer(word, word, word);
  named?.(word);
}

export function $answer(who: u64, registers: u64, stack: u64): u64 {
  return answer === null ? 0n : answer(who, registers, stack);
}

/** `words`: 6 for the integer registers, 8 for those of floats, 32 for the stack. `how`: 1 if it returns a float, 2 if the stack is needed */
export function callForeign(address: u64, words: BigUint64Array, how: Int<0, 3>): u64 {
  "use noinline";
  const result = $callForeign(address, words, how);
  if (isModel) comeBack(result);
  return result;
}

export function callForeignWith(address: u64, a: u64, b: u64, c: u64, d: u64): u64 {
  "use inline";
  const result = $callQuickly(address, a, b, c, d);
  if (isModel) comeBack(result);
  return result;
}

/** What it calls does not get back to anything that the caller is using. */
export function callLeaf(address: u64, a: u64, b: u64, c: u64, d: u64): u64 {
  return $callQuickly(address, a, b, c, d);
}

/** It does not get back at all. */
export function callWords(address: u64, a: u64, b: u64, c: u64, d: u64): u64 {
  return $callWords(address, a, b, c, d);
}

/** The same with two doubles, by their bits */
export function callReals(address: u64, a: u64, b: u64): u64 {
  return $callReals(address, a, b);
}

/** From now on `terminate` only asks the thread, and writes to that descriptor. See `isToEnd`. */
export function linger(bell: u32): void {
  $linger(bell);
}

export function foreignView(address: u64, length: usize): View<Uint8Array> {
  return $foreignView(address, length);
}

/** Its owner must never drop it, or give it to anybody but `forgetForeign`. */
export function foreignBytes(address: u64, length: usize): Uint8Array {
  return $foreignBytes(address, length);
}

export function forgetForeign(bytes: Own<Uint8Array>): void {
  $forgetForeign(bytes);
}
