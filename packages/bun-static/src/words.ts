// The words of 32 bits that may stand for an address above 4 GB. static_tier/references.h has their forms.
// An access to one is a single line, so that it is numbered, hoisted and removed like any other. static_tier/lowering.h spells it out.

import { RUNTIME } from "./runtime";

/** What a word has: a P, the slots of an object, or the data of an array or a string. */
export type Form = "Cell" | "Slots" | "Data";
/** A load and a store have the usual operands, and a value of 64 bits. The others go between that and the word. */
export const WORD_OPERATION = /^((Load|Store)(Cell|Slots|Data)|(Widen|Narrow)Cell)$/;
/** What a V adds to the bits of a number. All addresses are below it. */
export const BOX = 2 ** RUNTIME.ADDRESS_BITS;
/** For tests. See "Does it work in the upper heap?" in DEVELOPING.md. */
export const HEAP_FIELDS = {
  upper_trial: 1 + ["always", "soon"].indexOf(process.env.BUN_STATIC_UPPER_HEAP!),
  lower_room: Math.ceil(2 ** 20 * +(process.env.BUN_STATIC_LOWER_HEAP ?? 0)),
};

/** Of the note of a fixup. The rest of it is 16 times the form, plus the size of the instruction. */
export const isSite = (note: number) => note >= RUNTIME.SITE_NOTE;
/** From the end and the note of each site to what sites.h reads. */
export function tableOfSites(sites: number[]) {
  const table = Buffer.alloc(2 * sites.length);
  for (let n = 0; n < sites.length; n += 2) {
    const [end, note] = [sites[n], sites[n + 1] - RUNTIME.SITE_NOTE];
    table.writeInt32LE((end - (note % 16)) | ((note >> 4) << RUNTIME.FORM_SHIFT), 2 * n);
  }
  return table;
}
