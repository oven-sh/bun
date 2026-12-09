// With `-z private-names` the loader does not learn what a program offers, so that it cannot take the place of what other people's
// libraries have under the same name. A library that is made in the same way looks it up by itself: __take_names in support.c.txt.
import { int, u64, wrapU64 } from "dough";
import { Bytes, bytesOf } from "../../rust/bytes.ts";
import { fail, Holds, Link, linkGlobal, linkName, linkPlace } from "../all.ts";

export const NAME_OF_TAKER = "__take_names";
export const NAME_OF_PLACES = "__places_of_names";

function hashOf(name: Bytes): u64 {
  let h: u64 = 0xcbf29ce484222325n;
  for (const c of name) h = wrapU64((h ^ u64(c)) * 0x100000001b3n);
  return wrapU64((h ^ (h >> 32n)) * 0x9e3779b97f4a7c15n) | 1n;
}

/** The number of rows over which the hashes are spread, then the rows: a hash, and how far it is from the table to what it stands for. */
export class PrivateNames {
  readonly symbol: u32;
  readonly spread: int;
  /** Where in the table, the hash, the symbol. */
  readonly rows: [int, u64, u32][] = [];

  constructor(link: Link, offered: u32[]) {
    this.spread = offered.length + (offered.length >> 2);
    const all = offered.map((g): [u64, u32] => [hashOf(linkName(link, g)), g]);
    all.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    let free = 0;
    all.forEach(([hash, g], i) => {
      if (i > 0 && all[i - 1][0] === hash) fail(link, "two names have the same hash");
      free = Math.max(free, int(((hash >> 32n) * u64(this.spread)) >> 32n)) + 1;
      this.rows.push([free * 12 - 8, hash, g]);
    });
    this.symbol = linkGlobal(link, bytesOf("__private_names"), false);
    linkPlace(link, this.symbol, u64(Math.max(free, this.spread) * 12 + 16), 4n, 0, Holds.Constants);
  }
}
