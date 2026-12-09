import * as P from "./primitives.ts";
import type { Block, Dir } from "./primitives.ts";

/** The directories that are in use are numbered from 1 on. */
export type Place = Int<0, 8388608>;
export const BLOCKS = 34340864;

// The system needs a table of pages for each GB that is touched. In this order, what every start touches begins in four.

/** By a hash of the directory, but for those that are for one thread */
export const byDir = P.$reserve<Place>(1 << 24);
/** Those that have been allocated from since the last collection. */
export const busy = P.$reserve<Place>(8388609);
export const traits = P.$reserve<u8>(BLOCKS);
/** For every 32 KB: the last word of a cell that is worth fetching ahead. */
export const lastWords = P.$reserve<u8>(33554432);
/** The first blocks of the spans of this thread. */
export const spans = P.$reserve<Block>(BLOCKS);
/** Since the last collection */
export const entered = P.$reserve<Block>(BLOCKS);

/** 128 bytes: the places of two threads have no line of the cache in common. What a thread needs by itself is named first, and lies in one. */
class AboutPlace implements Value {
  dir: Dir = 0;
  traits: u8 = 0;
  /** The spans that have room are in a list. */
  first: Block = 0;
  cursor: Block = 0;
  behind: Block = 0;
  /** How far the sweep has got in the span at the cursor. */
  swept: u32 = 0;
  units: u32 = 0;
  /** The units handed out since the last collection */
  handed: i32 = 0;
  /** For a thread that collects by itself: when it has last taken cells, the units that it has had since it has collected, those of them that are counted, and what it has used before that */
  ownIn: u32 = 0;
  ownHanded: i32 = 0;
  ownCounted: i32 = 0;
  ownHunger: i32 = 0;
  listedIn: u32 = 0;
  /** Among many old cells young ones take longer to find, and stores in them have the old ones traced again. These wait until memory is short. */
  crowded: Block = 0;
  away: Block = 0;
  isBusy: u8 = 0;
  /** If it is for one of the threads that share the heap: the meeting, or 65535 for all, and the context. */
  keeper: u32 = 0;
  /** How many spans name it then, or more */
  named: u32 = 0;
  /** The units that other threads had in hand when they were stopped. */
  unused: u32 = 0;
  /** The units that were used between the last two collections. As many are handed out without holding back. */
  hunger: i32 = 0;
  granted: u32 = 0;
  /** The last long cell that has got small pages, and how many are still to get large ones, as those before have been filled */
  tried: Block = 0;
  trust: u8 = 0;
  /** How many spans the tasks have filled of late, and how many have been lent to them. */
  demand: u32 = 0;
  lent: u32 = 0;
  /** How many of those that have come from other threads the last full collection has offered. */
  returned: u32 = 0;
  /** The marks in the spans that the units are from */
  neighbours: i32 = 0;
  /** How many of 128 young cells have survived, of late. */
  lasting: Int<0, 128> = 0;
  /** A full collection tells from the first span that was entered in the last round, and from the marks that it had. */
  sample: Block = 0;
  sampledIn: i32 = 0;
  /** What `forms`, `within` and `lastWords` get for its spans. */
  form: u64 = 0n;
  within: u64 = 0n;
  lastWord: u8 = 0;
}
export const places = P.$reserve<AboutPlace>(8388609);

type AboutSpan = {
  place: Place;
  next: Block;
  isLinked: u8;
  isListed: u8;
  isHeld: u8;
  isIdle: u8;
  /** The last collection that has counted its marks has found none. */
  isBare: u8;
  isOnTrial: u8;
  /** What is marked here is taken to be alive, so that a full collection need not read it. Nothing is allocated from here. */
  isKept: u8;
  /** And it is going to be so again after this full collection. */
  wasKept: u8;
  /** To be shared, a cell departs and arrives. What refers to it may not be read again. */
  leftKept: u8;
  /** If it comes back, it is here that such cells are needed. */
  isFromHere: u8;
  /** For the check: what is dead may still name it. */
  hasLeft: u8;
  /** See `expectTables`. */
  isTable: u8;
  /** The number of the collection before which it has last been allocated from, and that of the full collection after which. */
  enteredIn: u32;
  lastUse: u16;
  /** When its thread has last looked */
  hadMarked: u16;
  /** How often it has had to ask about a store in a young cell, as a fixed one is near */
  inVain: u8;
  notedIn: u32;
  /** A bit for each 1 KB in which no cell has been handed out since then. */
  passedOver: u64;
};
/** By its first block. */
export const about = P.$reserve<AboutSpan>(BLOCKS);

/** For every 32 KB. 0 if there is nothing to trace. */
export const forms = P.$reserve<u64>(33554432);
export const within = P.$reserve<u64>(33554432);
/** For every 32 KB, in 14, 12, 12 and 26 bits: how many blocks back its span begins, how many cells that has, their units, and 2^25 over these. Or 0. */
export const cuts = P.$reserve<u64>(33554432);
/** The spans of one cell that take several blocks, by address. */
export const long = P.$reserve<Block>(BLOCKS);
/** Those for short cells with references in which something is marked. The cards of the others do not matter. */
export const held = P.$reserve<Block>(BLOCKS);
/** A bit for 16 bytes. What is marked stays so until the next full collection, and is old. */
export const marks = P.$reserve<u64>(2147483136);
