// Which blocks of the machine code have run. A profile cannot tell, since it is recorded without fast paths and inlining.
// So a build with a profile can be recorded once more, and the next one then sets apart all that no run has needed.
//
// Each block makes a byte odd in a file that all runs map. The bytes of a function start at a hash of its name and its blocks.
// So a block may share its byte with another, and a function that has changed is unknown. That only affects where they are.

import { readFileSync } from "node:fs";
import { RUNTIME } from "../runtime";

export interface Coverage {
  /** The file. All threads share it. */
  marks: Uint8Array;
  records: boolean;
  /** Of the functions in parts that the profile has run: how many it does not know, and how many it does. */
  tally?: Int32Array;
}
export interface FunctionCoverage extends Coverage {
  /** What stays the same for it in another build. */
  name: number;
}
export function newCoverage(): Coverage {
  return { marks: new Uint8Array(new SharedArrayBuffer(RUNTIME.COVERAGE_SIZE)), records: true };
}
export function readCoverage(path: string): Coverage {
  const [file, { marks }] = [readFileSync(path), newCoverage()];
  if (file.length !== marks.length) throw new Error(`"${path}" was not made by --record-coverage`);
  if (!file.some(mark => mark & 1)) throw new Error(`"${path}" has no runs`);
  marks.set(file);
  return { marks, records: false, tally: new Int32Array(new SharedArrayBuffer(8)) };
}
/** Once all code has been laid out. */
export function caveatsOfCoverage(coverage?: Coverage) {
  const [unknown, known] = coverage?.tally ?? [0, 0];
  if (10 * unknown <= unknown + known) return [];
  return [
    `the coverage lacks ${unknown} of the ${unknown + known} functions that the profile has run. ` +
      "Record it again, with this source, this profile and these flags",
  ];
}

/** Two more bytes of a function, far from the others. One is not 0 if the recorded build has it, and its entry sets the other too. */
export const [IS_KNOWN, IS_ENTERED] = [-2, -1];
/** "hash" is that of all its blocks. */
export function positionOfMark({ name, marks }: FunctionCoverage, hash: number, block: number) {
  const factor = block === IS_KNOWN ? 0xc2b2ae35 : block === IS_ENTERED ? 0x85ebca6b : 0x9e3779b1;
  return ((Math.imul(name ^ hash, factor) >>> 8) + Math.abs(block)) % marks.length;
}
