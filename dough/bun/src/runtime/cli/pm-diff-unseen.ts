"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { commonPrefixLength, nextSuspect } from "../../../rust/highway.ts";
import { both, either } from "../../../rust/lists.ts";
import { partitionPoint, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { withoutUtf8Bom } from "../../bun-core/string/immutable.ts";
import { wtf8CodepointAt } from "../../bun-core/string/immutable/wtf8-text.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";

/** Default_Ignorable_Code_Point without the bidirectional controls, a blank, and more format characters. */
const INVISIBLE: Lasting<[u32, u32][]> = [
  [173, 173],
  [847, 847],
  [1564, 1564],
  [4447, 4448],
  [6068, 6069],
  [6155, 6159],
  [8203, 8207],
  [8288, 8293],
  [8298, 8303],
  [0x2800, 0x2800],
  [12644, 12644],
  [65024, 65039],
  [65279, 65279],
  [65440, 65440],
  [65520, 65532],
  [78896, 78911],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff],
];

/** Extended_Pictographic of Unicode 17, roughly above the BMP. */
const EMOJI: Lasting<[u32, u32][]> = [
  [169, 169],
  [174, 174],
  [8252, 8252],
  [8265, 8265],
  [8482, 8482],
  [8505, 8505],
  [8596, 8601],
  [8617, 8618],
  [8986, 8987],
  [9000, 9000],
  [9167, 9167],
  [9193, 9203],
  [9208, 9210],
  [9410, 9410],
  [9642, 9643],
  [9654, 9654],
  [9664, 9664],
  [9723, 9726],
  [9728, 9732],
  [9742, 9742],
  [9745, 9745],
  [9748, 9749],
  [9752, 9752],
  [9757, 9757],
  [9760, 9760],
  [9762, 9763],
  [9766, 9766],
  [9770, 9770],
  [9774, 9775],
  [9784, 9786],
  [9792, 9792],
  [9794, 9794],
  [9800, 9811],
  [9823, 9824],
  [9827, 9827],
  [9829, 9830],
  [9832, 9832],
  [9851, 9851],
  [9854, 9855],
  [9874, 9879],
  [9881, 9881],
  [9883, 9884],
  [9888, 9889],
  [9895, 9895],
  [9898, 9899],
  [9904, 9905],
  [9917, 9918],
  [9924, 9925],
  [9928, 9928],
  [9934, 9935],
  [9937, 9937],
  [9939, 9940],
  [9961, 9962],
  [9968, 9973],
  [9975, 9978],
  [9981, 9981],
  [9986, 9986],
  [9989, 9989],
  [9992, 9997],
  [9999, 9999],
  [10002, 10002],
  [10004, 10004],
  [10006, 10006],
  [10013, 10013],
  [10017, 10017],
  [10024, 10024],
  [10035, 10036],
  [10052, 10052],
  [10055, 10055],
  [10060, 10060],
  [10062, 10062],
  [10067, 10069],
  [10071, 10071],
  [10083, 10084],
  [10133, 10135],
  [10145, 10145],
  [10160, 10160],
  [10175, 10175],
  [10548, 10549],
  [11013, 11015],
  [11035, 11036],
  [11088, 11088],
  [11093, 11093],
  [12336, 12336],
  [12349, 12349],
  [12951, 12951],
  [12953, 12953],
  [0x1f004, 0x1f004],
  [0x1f0cf, 0x1f0cf],
  [0x1f170, 0x1f19a],
  [0x1f201, 0x1f251],
  [0x1f300, 0x1f64f],
  [0x1f680, 0x1f6ff],
  [0x1f7e0, 0x1f7f0],
  [0x1f90c, 0x1f9ff],
  [0x1fa70, 0x1faff],
];

/** Canonical_Combining_Class=Virama up to U+1BFF. */
const VIRAMA: Lasting<[u32, u32][]> = [
  [2381, 2381],
  [2509, 2509],
  [2637, 2637],
  [2765, 2765],
  [2893, 2893],
  [3021, 3021],
  [3149, 3149],
  [3277, 3277],
  [3387, 3388],
  [3405, 3405],
  [3530, 3530],
  [3642, 3642],
  [3770, 3770],
  [3972, 3972],
  [4153, 4154],
  [5908, 5909],
  [5940, 5940],
  [6098, 6098],
  [6752, 6752],
  [6980, 6980],
  [7082, 7083],
  [7154, 7155],
];

/** Joining_Type=D in the Arabic block. */
const JOINS_NEXT: Lasting<[u32, u32][]> = [
  [1568, 1568],
  [1574, 1574],
  [1576, 1576],
  [1578, 1582],
  [1587, 1599],
  [1601, 1607],
  [1609, 1610],
  [1646, 1647],
  [1656, 1671],
  [1690, 1727],
  [1729, 1730],
  [1740, 1740],
  [1742, 1742],
  [1744, 1745],
  [1786, 1788],
  [1791, 1791],
];

/** Joining_Type=D or R in the Arabic block. */
const JOINS_PREVIOUS: Lasting<[u32, u32][]> = [
  [1568, 1568],
  [1570, 1599],
  [1601, 1610],
  [1646, 1647],
  [1649, 1651],
  [1653, 1747],
  [1749, 1749],
  [1774, 1775],
  [1786, 1788],
  [1791, 1791],
];

/** `ranges` are in order and have both ends. */
function isIn(ranges: Lasting<[u32, u32][]>, point: u32): boolean {
  "use inline";
  const at = partitionPoint(ranges, 0, ranges.length, range => range[1] < point);
  return at < ranges.length && ranges[at][0] <= point;
}

/** The code point that ends at `end`, and where it starts. */
function pointBefore(text: Bytes, end: usize): [u32, usize] {
  const count = Math.min(end, 3);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    if ((text[end - 1 - i] & 192) !== 128) break;
    count2++;
  }
  const start = Math.max(end - count2 - 1, 0);
  const [point, length]: [u32, usize] = wtf8CodepointAt(text.subarray(0, end), start);
  if (start + length === end) return [point, start];
  return [0xffffffff, end];
}

/** If a selector or a joiner changes how its neighbours look. For letters, as in RFC 5892, appendix A. */
function changesShape(point: u32, text: Bytes, place: [usize, usize]): boolean {
  const [before, start]: [u32, usize] = pointBefore(text, place[0]);
  const after = wtf8CodepointAt(text, place[1])[0];
  switch (before) {
    case 35:
    case 42:
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57:
      if (point === 65039 && after === 8419) return true;
      break;
  }
  if (point === 65038 || point === 65039) return isIn(EMOJI, before);
  if (isIn(VIRAMA, before)) return true;
  if (point === 8204) return isIn(JOINS_NEXT, before) && isIn(JOINS_PREVIOUS, after);
  switch (before) {
    case 65039:
      return isIn(EMOJI, pointBefore(text, start)[0]) && isIn(EMOJI, after);
  }
  return isIn(EMOJI, before) && isIn(EMOJI, after);
}

function isUnseen(point: u32, text: Bytes, place: [usize, usize]): boolean {
  // Controls, the two line separators, and the bidirectional controls of Trojan Source.
  if (point <= 159 || (point >= 8232 && point <= 8238) || (point >= 8294 && point <= 8297)) return true;
  switch (point) {
    case 65038:
    case 65039:
    case 8204:
    case 8205:
      return !changesShape(point, text, place);
  }
  return isIn(INVISIBLE, point);
}

/** True for the first bytes of all that `isUnseen` knows outside ASCII, and of little else. */
function mayStart(a: u8, b: u8, c: u8): boolean {
  "use inline";
  return either(
    either(
      either(
        either(
          either(
            either(
              either(
                either(
                  either(
                    either(
                      either(either(both(a === 194, either(b <= 159, b === 173)), both(a === 205, b === 143)), both(a === 216, b === 156)),
                      both(both(a === 225, b === 133), either(c === 159, c === 160)),
                    ),
                    both(a === 225, either(both(b === 158, (c & 254) === 180), both(b === 160, c <= 143))),
                  ),
                  both(both(a === 226, b === 128), either(c >= 139 && c <= 143, c >= 168 && c <= 174)),
                ),
                both(a === 226, either(both(b === 129, (c & 240) === 160), both(b === 160, c === 128))),
              ),
              both(both(a === 227, b === 133), c === 164),
            ),
            both(a === 239, either(both(b === 184, c <= 143), both(b === 187, c === 191))),
          ),
          both(a === 239, either(both(b === 190, c === 160), both(b === 191, c <= 188))),
        ),
        both(a === 240, either(both(b === 155, c === 178), both(b === 157, c === 133))),
      ),
      both(both(a === 240, b === 147), c === 144),
    ),
    both(a === 243, b === 160),
  );
}

/** Makes bytes that come from a package safe to print to a terminal: what would not be seen gets a visible stand-in. */
export function defang(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  return draw(text, true);
}

/** For a name that a program reads. */
export function defangControls(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  return draw(text, false);
}

function draw(text: Bytes, drawsInvisible: boolean): Cow<Bytes, Pinned<Buf>> {
  const isControl = (b: u8): boolean => either(both(b < 32, b !== 9), b === 127);
  let sum: boolean = false;
  for (const item of text) sum = either(either(sum, isControl(item)), item >= 194);
  if (!sum) return { kind: CowKind.Borrowed, value: text };
  const out = pinned(new Buf());
  let at: usize = 0;
  const lastSpace = isControl(10) ? 9 : 13;
  let from: usize = 0;
  const byte = (at: usize): u8 => (at < text.length ? text[at] : ch(" "));
  const next = (): [[usize, usize], u32] | null => {
    for (;;) {
      const start = nextSuspect(text, from, lastSpace);
      if (start >= text.length) return null;
      const first = text[start];
      from = start + 1;
      if (isControl(first) || mayStart(first, byte(start + 1), byte(start + 2))) {
        const [point, length]: [u32, usize] = wtf8CodepointAt(text, start);
        const to = start + length;
        if (isUnseen(point, text, [start, to])) return [[start, to], point];
      }
    }
  };
  for (let i = next(); i !== null; i = next()) {
    if (!(drawsInvisible || !isIn(INVISIBLE, i[1]))) continue;
    const [place, point] = i;
    out.add(text.subarray(at, place[0]));
    if (point === 27) {
      out.addShort(0x9b90e2n, 3);
    } else if (point <= 127) {
      out.pushAll(ch("^"), (point & 255) ^ 64);
    } else {
      const how = Formatter.with(1761607712, 4, null);
      out.addShort(0x2b55b980e2n, 5);
      out.addText(how.number(point.toString(16).toUpperCase(), "0x"));
      out.addShort(0xba80e2n, 3);
    }
    at = place[1];
  }
  if (at === 0) return { kind: CowKind.Borrowed, value: text };
  out.add(text.subarray(at));
  return { kind: CowKind.Owned, value: out };
}

/** How many more invisible characters `new` has. */
export function gainedInvisible(old: Bytes | null, new_: Bytes): usize {
  if (old === null) return countInvisible(withoutUtf8Bom(new_));
  // More than the three characters that decide if one is seen.
  const head = commonPrefixLength(old, new_);
  const from = head + ((old.length - head) % 256);
  const length = old.length - from;
  const units = old.subarray(from);
  const count = Math.trunc(length / 256);
  const from2 = head + ((new_.length - head) % 256);
  const length2 = new_.length - from2;
  const units2 = new_.subarray(from2);
  const count2 = Math.trunc(length2 / 256);
  const count3 = Math.min(count, count2);
  let count4 = 0;
  for (let i = 0; i < count3; i++) {
    const a = units.subarray((count - 1 - i) * 256, (count - 1 - i + 1) * 256);
    const b = units2.subarray((count2 - 1 - i) * 256, (count2 - 1 - i + 1) * 256);
    if (!isSame(a, b)) break;
    count4++;
  }
  const tail = 0x100 * count4;
  const old2 = old.subarray(Math.max(head - MARGIN, 0), old.length - Math.max(tail - MARGIN, 0));
  const new2 = new_.subarray(Math.max(head - MARGIN, 0), new_.length - Math.max(tail - MARGIN, 0));
  const count5 = countInvisible(new2);
  if (count5 === 0) return 0;
  return Math.max(count5 - countInvisible(old2), 0);
}

const MARGIN: usize = 16;

function countInvisible(text: Bytes): usize {
  const isControl = (b: u8): boolean => either(both(b < 32, !(b >= 9 && b <= 13)), b === 127);
  const lastSpace = isControl(10) ? 9 : 13;
  let from: usize = 0;
  const byte = (at: usize): u8 => (at < text.length ? text[at] : ch(" "));
  const next = (): [[usize, usize], u32] | null => {
    for (;;) {
      const start = nextSuspect(text, from, lastSpace);
      if (start >= text.length) return null;
      const first = text[start];
      from = start + 1;
      if (isControl(first) || mayStart(first, byte(start + 1), byte(start + 2))) {
        const [point, length]: [u32, usize] = wtf8CodepointAt(text, start);
        const to = start + length;
        if (isUnseen(point, text, [start, to])) return [[start, to], point];
      }
    }
  };
  let count = 0;
  while (next() !== null) count++;
  return count;
}
