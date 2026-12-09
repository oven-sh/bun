"use on demand";
import { type Bytes, NOTHING, bytesOf } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { log64 } from "../../rust/integers.ts";
import { filled, pinned } from "../../rust/vec.ts";
import { u64 } from "dough";
import { equal, wrapped } from "./index.ts";

/** From index 1 on. */
const ENTRIES: Lasting<[string, string][]> = [
  [":authority", ""],
  [":method", "GET"],
  [":method", "POST"],
  [":path", "/"],
  [":path", "/index.html"],
  [":scheme", "http"],
  [":scheme", "https"],
  [":status", "200"],
  [":status", "204"],
  [":status", "206"],
  [":status", "304"],
  [":status", "400"],
  [":status", "404"],
  [":status", "500"],
  ["accept-charset", ""],
  ["accept-encoding", "gzip, deflate"],
  ["accept-language", ""],
  ["accept-ranges", ""],
  ["accept", ""],
  ["access-control-allow-origin", ""],
  ["age", ""],
  ["allow", ""],
  ["authorization", ""],
  ["cache-control", ""],
  ["content-disposition", ""],
  ["content-encoding", ""],
  ["content-language", ""],
  ["content-length", ""],
  ["content-location", ""],
  ["content-range", ""],
  ["content-type", ""],
  ["cookie", ""],
  ["date", ""],
  ["etag", ""],
  ["expect", ""],
  ["expires", ""],
  ["from", ""],
  ["host", ""],
  ["if-match", ""],
  ["if-modified-since", ""],
  ["if-none-match", ""],
  ["if-range", ""],
  ["if-unmodified-since", ""],
  ["last-modified", ""],
  ["link", ""],
  ["location", ""],
  ["max-forwards", ""],
  ["proxy-authenticate", ""],
  ["proxy-authorization", ""],
  ["range", ""],
  ["referer", ""],
  ["refresh", ""],
  ["retry-after", ""],
  ["server", ""],
  ["set-cookie", ""],
  ["strict-transport-security", ""],
  ["transfer-encoding", ""],
  ["user-agent", ""],
  ["vary", ""],
  ["via", ""],
  ["www-authenticate", ""],
];

const STATIC_TABLE_ENTRIES_AT_HAND: Inline<Lasting<[string, string][]>, 61> = ENTRIES.slice();

function copied128U8u8(x: Lasting<[u8, u8][]>): Lasting<[u8, u8][]> {
  "use inline";
  return pinned(new Room128U8u8(x.slice())).all;
}

function filled128U8u8(x: [u8, u8]): Lasting<[u8, u8][]> {
  "use inline";
  return pinned(new Room128U8u8(new Array<[u8, u8]>(128).fill(x))).all;
}

export const LEN: usize = 61;

/** By index. The others are empty. */
const BY_INDEX: Lasting<[Bytes, Bytes][]> = ((): Lasting<[Bytes, Bytes][]> => {
  const table = filled<[Bytes, Bytes]>(64, [NOTHING, NOTHING]);
  let at: usize = 0;
  while (at < LEN) {
    table[at + 1] = [bytesOf(STATIC_TABLE_ENTRIES_AT_HAND[at][0]), bytesOf(STATIC_TABLE_ENTRIES_AT_HAND[at][1])];
    at++;
  }
  return table.slice();
})();

const SLOTS: usize = 128;

/** Differs for all names of the table. */
function slot(name: Bytes): usize {
  "use inline";
  if (name.length < 2) return 0;
  const first = name[0];
  const last = name[name.length - 1];
  const key = (first << 16) | (last << 8) | (name.length & 255);
  return Math.imul(key, 0xdc58fbb5) >>> ((32 - log64(u64(SLOTS))) >>> 0);
}

class Room128U8u8 implements Value {
  constructor(readonly all: Inline<Lasting<[u8, u8][]>, 128>) {}
}

/** The first index of a name and how many entries have it, or zeros. */
const BY_SLOT: Lasting<[u8, u8][]> = ((): Lasting<[u8, u8][]> => {
  const table = filled128U8u8([0, 0]);
  let at: usize = 0;
  while (at < LEN) {
    const at6 = slot(bytesOf(STATIC_TABLE_ENTRIES_AT_HAND[at][0]));
    const x = table[at6];
    if (table[at6][1] === 0) table[at6] = [((at & 255) + 1) & 255, table[at6][1]];
    if (!(((table[at6][0] + table[at6][1]) & 255) === at + 1)) unreachable();
    table[at6] = [table[at6][0], (table[at6][1] + 1) & 255];
    at++;
  }
  return copied128U8u8(table);
})();

/** For a `Field.staticIndex` other than 0. */
export function name(index: u8): Bytes {
  "use inline";
  return wrapped<64, Lasting<[Bytes, Bytes][]>, [Bytes, Bytes]>(BY_INDEX, index, 64)[0];
}

export function staticTableValue(index: u8): Bytes {
  "use inline";
  return wrapped<64, Lasting<[Bytes, Bytes][]>, [Bytes, Bytes]>(BY_INDEX, index, 64)[1];
}

/** The indexes of the entries with this name. */
export function find(wanted: Bytes): [u8, u8] {
  "use inline";
  const [first, count]: [u8, u8] = wrapped<128, Lasting<[u8, u8][]>, [u8, u8]>(BY_SLOT, slot(wanted), 128);
  if (equal(name(first), wanted)) return [first, (first + count) & 255];
  return [0, 0];
}
