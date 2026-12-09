// The memory that a program which runs has in common with the process that compiles it. See live.ts.

export const BYTES_IN_COMMON = 2040 << 20;
export const VARIABLE = "BUN_INTERNAL_C";
/** Of a file that is imported: the address of the one before */
export const AT_FORMER = 368;
/** Of the process that serves a program from the start */
export const AT_NUMBER = 376;
/** 16 KB for who starts a process */
export const AT_ROOM_TO_START = 128 << 10;
/** The length of a text and this: the key, what `Compiled` reads, an empty line, and the notes */
export const AT_DESCRIPTION = 144 << 10;

export abstract class Common {
  constructor(
    /** Where the program has it */
    readonly base: u64,
    readonly processors: int,
  ) {}

  abstract get bytes(): View<Uint8Array>;
  /** Until the word is another, somebody wakes, or the time is up */
  abstract wait(at: u32, value: u32, ms: int): void;
  abstract wake(at: u32): void;
  /** The system sets bit 30 of the word when this process ends. What follows the word is for that. */
  abstract hold(at: u32): void;
  /** No process runs the program any more, or none ever will. */
  abstract isAlone(hasBegun: boolean): boolean;
  /** Null unless this is the process that runs the program */
  abstract answer(question: u32): u64 | null;
}
