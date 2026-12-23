// How a start from the disk reads the image. See static_tier/reads.h.

const [AT_ONCE, BY_PAGE, MAX_READS] = [0, 1, 32];
/** A program with so much source uses most of what the training has. Small reads would only keep it waiting. */
const LARGE_SOURCE = 8 << 20;
/** Each piece is a mapping. */
const [MAX_PIECES, MAX_PIECE] = [512, 64 << 10];
const MAX_GUESSED = 2 << 20;

/** Most applications have something of each program in bench/training/usual, so each of those counts as this many runs. */
export const USUAL_RUNS = 8;

/** The kernel decides about the addresses that this leaves out. */
export class ColdReads {
  words: number[] = [];
  /** Code is read at once if this many runs of the training have needed it. */
  minRuns: number;
  #piece: number;

  constructor(lengthOfSource: number) {
    [this.minRuns, this.#piece] = lengthOfSource < LARGE_SOURCE ? [USUAL_RUNS, 16 << 10] : [1, 32 << 10];
  }
  #add(from: number, to: number, how: number) {
    if (from < to && this.words.push(from, to, how) > 3 * MAX_READS) throw new Error("internal error: too many reads");
  }
  atOnce(from: number, to: number) {
    this.#add(from, to, AT_ONCE);
  }
  /** For what has no profile, but has what is most likely needed in front. */
  startAtOnce(from: number, to: number) {
    this.atOnce(from, Math.min(to, from + MAX_GUESSED));
  }
  /** For data. */
  byPage(from: number, to: number) {
    this.#add(from, to, BY_PAGE);
  }
  /** For code. */
  inPieces(from: number, to: number) {
    let size = this.#piece;
    while (to - from > MAX_PIECES * size) size *= 2;
    if (size <= MAX_PIECE) this.#add(from, to, size);
  }
}
