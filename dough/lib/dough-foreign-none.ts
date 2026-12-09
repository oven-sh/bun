// What takes the place of dough-foreign.ts with DOUGH_NO_FOREIGN
import * as P from "./primitives.ts";

export function mayBeForeign(): boolean {
  return false;
}

export function foreignPlace(which: Int<0, 5>): u64 {
  P.$abort();
}

export function answerWith(how: Own<(who: u64, registers: u64, stack: u64) => u64>): void {
  P.$abort();
}

export function callForeign(address: u64, words: BigUint64Array, how: Int<0, 3>): u64 {
  P.$abort();
}

export function expectNames(how: Own<(word: u64) => void>): void {
  P.$abort();
}

export function callForeignWith(address: u64, a: u64, b: u64, c: u64, d: u64): u64 {
  P.$abort();
}

export function callLeaf(address: u64, a: u64, b: u64, c: u64, d: u64): u64 {
  P.$abort();
}

export function callWords(address: u64, a: u64, b: u64, c: u64, d: u64): u64 {
  P.$abort();
}

export function callReals(address: u64, a: u64, b: u64): u64 {
  P.$abort();
}

export function linger(bell: u32): void {
  P.$abort();
}

export function foreignView(address: u64, length: usize): View<Uint8Array> {
  P.$abort();
}

export function foreignBytes(address: u64, length: usize): Uint8Array {
  P.$abort();
}

export function forgetForeign(bytes: Own<Uint8Array>): void {
  P.$abort();
}
