import { $ } from "bun";

export const median = (list: number[]) => list.toSorted((a, b) => a - b)[list.length >> 1];
export const geometricMean = (list: number[]) => Math.exp(list.reduce((sum, x) => sum + Math.log(x), 0) / list.length);

/** An executable that has just been written counts about 2 MB more resident memory. */
export const dropFromPageCache = (file: string) => $`sync ${file} && dd if=${file} iflag=nocache count=0`.quiet();
