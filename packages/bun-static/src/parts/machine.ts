// What split.ts needs to know about machine code.

/** The condition of a plain jump. */
export const ALWAYS = 16;

export interface Instruction {
  start: number;
  end: number;
  /** Of a jump. */
  condition?: number;
  target?: number;
  stops?: boolean;
  /** Where the constant is that it refers to. */
  constant?: number;
  /** Of a mark. */
  weight?: number;
  /** What takes its place, and refers to no constant. */
  bytes?: ArrayLike<number>;
  /** Where its fixup is, if it ends in a call. */
  call?: number;
  /** Of a call. See leads.ts. */
  lead?: string;
}
/** The lower bits are the registers. */
export const MEMORY = 1 << 30;
export interface Move {
  start: number;
  end: number;
  reads: number;
  writes: number;
  isAddress: boolean;
}
export interface Machine {
  alignment: number;
  /** Whether a conditional jump reaches another piece. */
  branchesFar: boolean;
  /** Undefined if it is unknown, or jumps through a table. */
  decode(code: Buffer, start: number): Instruction | undefined;
  /** The end of an instruction of which "decode" would say nothing else. It may be 0 for any. */
  skip(code: Buffer, start: number): number;
  /** Only for one that does the same behind a call instruction as in front of it. It reads no flags, and leaves the frame in place. */
  moveAt(code: Buffer, start: number, end: number): Move | undefined;
  /** The constant of the instruction is now that much further from it. */
  adjust(code: Buffer, start: number, by: number): void;
  /** Code that makes a byte odd, and keeps the registers and the flags. */
  marking(address: number): Uint8Array;
  invert(condition: number): number;
  /** Only if jumps have several sizes. */
  implies?(condition: number, other: number): boolean;
  /** A distance is from the end of the jump. */
  sizeOfJump(condition: number, distance: number): number;
  writeJump(code: Buffer, end: number, size: number, condition: number, distance: number): void;
}
