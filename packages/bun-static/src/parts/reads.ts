// How a start from the disk reads the image. See static_tier/reads.h.

const [AT_ONCE, BY_PAGE, IN_PIECES, MAX_READS] = [0, 1, 2, 32];
/** A program with so much source uses most of what the training has. Small reads would only keep it waiting. */
const LARGE_SOURCE = 8 << 20;
/** With so much code and no profile, a start mostly reads that. Small reads of the rest would cost more time than reading ahead saves. */
export const LARGE_CODE = +(process.env.BUN_STATIC_LARGE_CODE ?? 40 << 20);
const MAX_GUESSED = 2 << 20;

/** Most applications have something of each program in bench/training/usual, so each of those counts as this many runs. */
export const USUAL_RUNS = 8;

/** The kernel decides about the addresses that this leaves out. */
export class ColdReads {
  words: number[] = [];
  /** Code is read at once if this many runs of the training have needed it. */
  minRuns: number;

  constructor(lengthOfSource: number) {
    this.minRuns = lengthOfSource < LARGE_SOURCE ? USUAL_RUNS : 1;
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
    this.#add(from, to, IN_PIECES);
  }
  /** Bun is then not read in small pieces either. */
  dropSmallReads() {
    this.words = this.words.filter((_, n, all) => all[n - (n % 3) + 2] === AT_ONCE);
  }
}
