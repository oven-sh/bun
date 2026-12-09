import * as P from "./primitives.ts";
import type { Dir } from "./primitives.ts";
import type { Place } from "./heap-tables.ts";
import { me } from "./heap-work.ts";

// What a thread does without its turn and all have to know, it notes here. That is settled in one of its turns, or while it does not run.

export const HOLDERS = 1024, NOTES = 1024, STOCK = 64;
export type Holder = Int<0, 1023>;

export const enum Note {
  Fresh,
  Entered,
  Busy,
  Apart,
}

/** 128 bytes */
class Account implements Value {
  /** The bytes that it may still hand out or be granted */
  left: int = 0;
  /** What it adds to the variables of these names */
  spent: int = 0;
  madeInBuffers: int = 0;
  madeBulky: int = 0;
  madeLong: int = 0;
  expected: int = 0;
  busy: int = 0;
  slack: int = 0;
  hollow: int = 0;
  noted: Int<0, 1024> = 0;
  inStock: Int<0, 64> = 0;
  isListed: u8 = 0;
  /** As it has been in its last turn */
  mayGrow: u8 = 0;
  isTight: u8 = 0;
  takesBack: u8 = 0;
  padding: u64 = 0n;
  padding2: u64 = 0n;
  padding3: u64 = 0n;
  padding4: u64 = 0n;
  padding5: u64 = 0n;
  padding6: u64 = 0n;
}
export const accounts = P.$reserve<Account>(HOLDERS);
export const ledger = P.$reserve<u32>(HOLDERS * NOTES);
/** Numbers for places */
export const stock = P.$reserve<Place>(HOLDERS * STOCK);

export function note(what: Note, n: u32): void {
  const a = accounts[me & 1023];
  ledger[(me & 1023) * NOTES + (a.noted & 1023)] = ((what << 26) | n) >>> 0;
  a.noted = (a.noted & 1023) + 1;
}

/** By a hash of the directory, each in a line of its own: for the list from which threads borrow, and for spans that may be given back meanwhile.
 * Who takes one is not to be inlined, or it goes by what has been read before. */
const bolts = P.$reserve<u64>(256 * 16);
const boltOf = (dir: Dir): Int<0, 4080> => ((Math.imul(dir, 0x9e3779b1) >>> 24) & 255) * 16;

export function getsBolt(dir: Dir): boolean {
  return P.$setsBit(bolts, boltOf(dir), 1n);
}

export function bolt(dir: Dir): void {
  while (!getsBolt(dir)) while (P.$fetch(bolts, boltOf(dir)) !== 0n) P.$pause();
}

export function unbolt(dir: Dir): void {
  P.$fetchAdd(bolts, boltOf(dir), 0xffffffffffffffffn);
}

export function blankAccounts(): void {
  P.$blank(accounts);
  P.$blank(ledger);
  P.$blank(stock);
}
