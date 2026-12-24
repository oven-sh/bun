// What a build that records, or that has a profile, changes in the code of the prelude.
// That is done to the finished text of each procedure, so that such a build can have a stock too. See stock/profiled.ts.

import type { Image } from "../image";
import { RUNTIME } from "../runtime";
import { addCounters, Leanings } from "./leanings";
import { markOf } from "./matchers";
import type { Needs } from "./prelude";
import { FIRST_BRANCH } from "./profile";

/** Returns its address, or 0 if the build does not record. */
export const reserveLane = (image: Image, { room }: Needs) =>
  room ? (image.reserve(room + RUNTIME.SEGMENT) + RUNTIME.SEGMENT) & -RUNTIME.SEGMENT : 0;

/** Each with the empty line that ends it. */
export function proceduresIn(text: Buffer) {
  const found: Buffer[] = [];
  for (let at = 0; at < text.length;) found.push(text.subarray(at, (at = text.indexOf("\n\n", at) + 2)));
  return found;
}

export class Profiling {
  #leanings: Leanings;
  #marked: Set<number>;
  /** "lane" is its address, if the build records. */
  constructor(
    private lane: number,
    { profile }: Needs,
    private without: string[] = [],
  ) {
    this.#leanings = new Leanings(profile?.leanings ?? []);
    this.#marked = new Set(profile?.marked);
  }
  /** Of the procedure that a profile knows by this hash. */
  changes(hash: number) {
    return !!this.lane || this.#marked.has(markOf(hash));
  }
  /** The text has been through `withRoom`. */
  rewrite(text: Buffer, name: string, hash: number) {
    const [lines, { lane }] = [text.toString("latin1", 0, text.length - 2).split("\n"), this];
    if (lane) addCounters(lines, hash, lane + 4 * markOf(hash), lane + 4 * FIRST_BRANCH);
    else this.#leanings.weigh(name, lines, hash);
    return lines.join("\n") + "\n\n";
  }
  async rewriteAll(text: Blob, names: string[], hashes: number[]) {
    const all = proceduresIn(Buffer.from(await text.arrayBuffer()));
    return new Blob(all.map((one, n) => (this.changes(hashes[n]) ? this.rewrite(one, names[n], hashes[n]) : one)));
  }
  /** Takes all procedures, once they are assembled. */
  reorder(unlinked: Uint8Array, names: string[]) {
    return this.#leanings.reorder(unlinked, names, !this.without.includes("pages"));
  }
}
