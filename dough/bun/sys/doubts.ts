"use dough";
import { Relaxed } from "dough";

const cell: Lasting<u32[]> = [0];

/** A directory is going to be read again. Any thread may say so. */
export const raiseDoubts = (): void => Relaxed.store(cell, 0, 1);

export const takeDoubts = (): boolean => Relaxed.load(cell, 0) !== 0 && Relaxed.exchange(cell, 0, 0) !== 0;
