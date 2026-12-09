"use dough";
"use on demand";
// Where the tables of a meta-block are, in bytes. Streams take turns with them.
import { hasRoomFor, staleBytes } from "dough";

/** For the current types: where the trees for literals are by the sum of the parts of the context, and those for distances by context, in eight bytes */
export const LITERAL_TREES = 0;
export const DISTANCE_TREES = 1024;
/** For each byte, the two parts */
export const PARTS = 1088;
/** A ring of 256 distances */
export const RECENT = 1600;
/** The same one after the other, and 0 behind the last */
export const DISTANCES = RECENT + 1024 + 16;
/** What is better off here than in a register */
export const SCRAP = DISTANCES + 8192 + 16;
/** A copy of the tree for the current type, or the only one */
export const COMMANDS = SCRAP + 64;
/** By the next bits, up to two literals */
export const PAIRS = COMMANDS + 16384 + 64;
/** Copies of the first table of a tree, if the context does not matter, or all of the only one */
export const LITERAL_ROOT = PAIRS + 8192 + 64;
export const DISTANCE_ROOT = LITERAL_ROOT + 4 * (256 + 2048 + 16);
export const FOREST = DISTANCE_ROOT + 8 * (520 + 256 + 128) + 64;
/** How far 16 bits reach */
export const NEAR = 8 * 65536;
/** A copy of the input, with zeros behind it. It is where the forest does not get unless it is too large to be used with it. */
export const STAGE = NEAR + 65536;
/** The same holds for a copy of the transforms, and for where the words of each length are, above how many bits tell them apart */
export const TRANSFORM_ROWS = STAGE + 40960;
export const WORD_LENGTHS = TRANSFORM_ROWS + 4096;
/** No index of 16 bits leads further. */
export const WORK = NEAR + 4 * 65536 + 64;

/** What outlasts a call begins there. */
const PLACES = [0, COMMANDS, PAIRS, LITERAL_ROOT, DISTANCE_ROOT, FOREST];

export abstract class User {
  /** How much of the forest, and of the other places */
  used: u32 = 0;
  private readonly filled: Inline<Uint32Array, 8> = new Uint32Array(8);
  private kept: Uint8Array = new Uint8Array(0);

  fills(place: u32, bytes: u32): void {
    const i = PLACES.indexOf(place) & 7;
    this.filled[i] = Math.max(this.filled[i], bytes);
  }

  private move(isAway: boolean): void {
    const { filled, kept } = this, work = shared.bytes;
    for (let i = 0, at = 0; i < PLACES.length; at += filled[i++]) {
      if (isAway) kept.set(work.subarray(PLACES[i], PLACES[i] + filled[i]), at);
      else work.set(kept.subarray(at, at + filled[i]), PLACES[i]);
    }
  }

  private makeWay(): void {
    const filled = this.filled;
    [filled[0], filled[5]] = [DISTANCES, this.used];
    this.kept = staleBytes(filled[0] + filled[1] + filled[2] + filled[3] + filled[4] + filled[5]);
    this.move(true);
  }

  takeTurn(): void {
    if (user === this) return;
    if (shared.bytes.length === 0) shared.bytes = new Uint8Array(WORK);
    user?.makeWay();
    user = this;
    this.makeRoom();
    if (this.kept.length === 0) return;
    this.move(false);
    this.kept = new Uint8Array(0);
  }

  leave(): void {
    if (user === this) user = null;
    if (this.kept.length > 0) this.kept = new Uint8Array(0);
    this.used = 0;
    this.filled.fill(0);
  }

  /** Behind what is used there is always so much that no index leads outside. */
  makeRoom(): void {
    if (FOREST + this.used > NEAR) shared.hasWords = false;
    if (FOREST + this.used + 65536 <= shared.bytes.length) return;
    const size = 2 * (FOREST + this.used);
    if (!hasRoomFor(size)) throw new RangeError("Out of memory");
    const larger = new Uint8Array(size);
    larger.set(shared.bytes);
    shared.bytes = larger;
  }
}

class Shared {
  bytes: Uint8Array = new Uint8Array(0);
  hasWords = false;
}

export const shared = new Shared();
let user: User | null = null;
