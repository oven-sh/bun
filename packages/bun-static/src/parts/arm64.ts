// An instruction is a signed word here. The condition of a jump is that word without its distance.

import { ALWAYS, MEMORY, type Machine, type Move } from "./machine";

export const [B, BL] = [0x14000000, 0x94000000];
const NOP = 0xd503201f | 0;
const matches = (mask: number, bits: number) => (word: number) => (word & mask) === (bits | 0);
const isJump = matches(0xfc000000, B);
const isAdr = matches(0x9f000000, 0x10000000);
const isAdrp = matches(0x9f000000, 0x90000000);
const loadsLiteral = matches(0x3b000000, 0x18000000);
const testsFlags = matches(0xff000000, 0x54000000);
const testsRegister = matches(0x7c000000, 0x34000000);
const testsBit = matches(0x7e000000, 0x36000000);
const jumpsToRegister = matches(0xfeff0000, 0xd61f0000);
const returns = matches(0xffff0000, 0xd65f0000);
const breaks = matches(0xffe0001f, 0xd4200000);
const isMark = matches(0xffffe01f, 0x5280001f);
const addsPages = matches(0xffc00000, 0x91400000);
const isBranch = (word: number) => testsFlags(word) || testsRegister(word);
/** The last two are what fills gaps. */
const stops = (word: number) =>
  isJump(word) || jumpsToRegister(word) || returns(word) || breaks(word) || !(word >> 16) || word === (0xd4d4d4d4 | 0);

const widthOf = (word: number) => (isJump(word) ? 26 : testsBit(word) ? 14 : 19);
const reaches = (word: number, distance: number) => Math.abs(distance) < 2 << widthOf(word);
/** In bytes from its start. */
function distanceIn(word: number) {
  const width = widthOf(word);
  const words = (word << (width === 26 ? 6 : 27 - width)) >> (32 - width);
  return 4 * words + (isAdr(word) ? (word >> 29) & 3 : 0);
}
function withDistance(word: number, distance: number) {
  if (!reaches(word, distance)) throw new Error("unsupported: this much machine code");
  const [mask, shift] = [(1 << widthOf(word)) - 1, widthOf(word) === 26 ? 0 : 5];
  if (isAdr(word)) word = (word & ~(3 << 29)) | ((distance & 3) << 29);
  return (word & ~(mask << shift)) | (((distance >> 2) & mask) << shift);
}

/** The constants stay in reach even if every instruction gets two more. */
const MAX_SPLIT = 1 << 18;
const NOTHING = new Uint8Array();
/** The back end may follow an adr with the addition of whole pages. */
function pagesAfter(code: Buffer, start: number) {
  const [word, next] = [code.readInt32LE(start), code.readInt32LE(start + 4)];
  return isAdr(word) && addsPages(next) && (next & 1023) === 33 * (word & 31) ? (next >> 10) & 4095 : 0;
}

const copies = matches(0x7fe0ffe0, 0x2a0003e0);
const [setsHalf, replacesHalf] = [matches(0x3f800000, 0x12800000), matches(0x7f800000, 0x72800000)];
const setsPattern = matches(0x7f8003e0, 0x320003e0);
const addsOrSubtracts = matches(0x3f800000, 0x11000000);
/** Of four or eight bytes, at a constant offset. */
const [transfersScaled, transfersUnscaled] = [matches(0xbf800000, 0xb9000000), matches(0xbfa00c00, 0xb8000000)];
const [FP, LR] = [29, 30];
function moveAt(code: Buffer, start: number, end: number): Move | undefined {
  const word = code.readInt32LE(start);
  const [to, from] = [word & 31, (word >> (copies(word) ? 16 : 5)) & 31];
  const move = (reads: number, writes: number, isAddress = false) => ({ start, end, reads, writes, isAddress });
  const transfers = transfersScaled(word) || transfersUnscaled(word);
  if (transfers && !(word & (1 << 22)))
    return to === LR || from === LR ? undefined : move((1 << to) | (1 << from), MEMORY);
  if (to >= FP) return;
  if (setsHalf(word) || setsPattern(word)) return move(0, 1 << to, replacesHalf(code.readInt32LE(end)));
  // Many addresses have the same upper half.
  if (replacesHalf(word)) return move(1 << to, 1 << to);
  if (from !== LR && (transfers || copies(word) || addsOrSubtracts(word)))
    return move((1 << from) | (copies(word) ? 0 : MEMORY), 1 << to);
}

export const ARM64: Machine = {
  alignment: 4,
  branchesFar: false,
  decode(code, start) {
    const word = code.readInt32LE(start);
    // The last is a condition that has no opposite.
    if (code.length > MAX_SPLIT || jumpsToRegister(word) || isAdrp(word) || (testsFlags(word) && (word & 14) === 14))
      return;
    const condition = isJump(word) ? ALWAYS : isBranch(word) ? withDistance(word, 0) : undefined;
    return {
      start,
      end: start + 4,
      condition,
      target: condition && start + distanceIn(word),
      stops: stops(word),
      constant:
        isAdr(word) || loadsLiteral(word) ? start + distanceIn(word) + 4096 * pagesAfter(code, start) : undefined,
      weight: isMark(word) ? (word >> 5) & 255 : undefined,
      bytes: word === NOP ? NOTHING : undefined,
    };
  },
  skip: () => 0,
  moveAt,
  adjust(code, start, by) {
    const word = code.readInt32LE(start);
    code.writeInt32LE(withDistance(word, distanceIn(word) + by), start);
  },
  marking(address) {
    // Push x16, give it an odd address, store its lowest byte, and pop it.
    const odd = (address - 1) | 1;
    const [high, low] = [0x52a00010 | ((odd >>> 16) << 5), 0x72800010 | ((odd & 0xffff) << 5)];
    const store = 0x39000210 | ((address - odd) << 10);
    return new Uint8Array(Uint32Array.of(0xf81f0ff0, high, low, store, 0xf84107f0).buffer);
  },
  invert: condition => condition ^ (testsFlags(condition) ? 1 : 1 << 24),
  sizeOfJump: (condition, distance) => (condition === ALWAYS || reaches(condition, distance + 4) ? 4 : 8),
  writeJump(code, end, size, condition, distance) {
    if (size === 8) code.writeInt32LE(withDistance(this.invert(condition), 8), end - 8);
    code.writeInt32LE(withDistance(size === 8 || condition === ALWAYS ? B : condition, distance + 4), end - 4);
  },
};
