// The back end takes an address for any other constant. So it is given several, and what then differs in the code is where they are.

import { RUNTIME } from "../runtime";

/** The code of a procedure, and the address that it has for each link. */
export type Sample = { code: Uint8Array; addresses: Int32Array };

/** How instructions hold 32 bits. The first byte that differs is one of the first four of those. */
const X64 = {
  size: 4,
  alignment: 1,
  read: (code: DataView, at: number) => code.getInt32(at, true),
  write: (code: DataView, at: number, value: number) => code.setInt32(at, value, true),
  /** Whether the assembler may have chosen other instructions for it. It keeps a word that ends in 40 zeros as data. */
  isSpecial: (value: number, code: DataView, at: number) => !(value & 0xff) && at >= 4 && !code.getInt32(at - 4),
};
/** A movz and a movk. */
const ARM64: typeof X64 = {
  size: 8,
  alignment: 4,
  read: (code, at) => ((code.getInt32(at, true) >> 5) & 0xffff) | ((code.getInt32(at + 4, true) >> 5) << 16),
  write(code, at, value) {
    for (const end = at + 8; at < end; at += 4, value >>= 16)
      code.setInt32(at, (code.getInt32(at, true) & ~(0xffff << 5)) | ((value & 0xffff) << 5), true);
  },
  // One half would do, or it is a pattern of bits.
  isSpecial: value =>
    [0, 0xffff, value >>> 16].includes(value & 0xffff) ||
    [value, ~value].some(bits => !((bits + (bits & -bits)) & bits)),
};
const FIELD = process.arch === "x64" ? X64 : ARM64;
/** Code has an address, or that of its card. */
const SHIFTS = [0, Math.log2(RUNTIME.CARD)];
/** A packed new.target starts amid a byte. The bits that do not fit are the same all over the image. */
const PACKED = -((64 - RUNTIME.ADDRESS_BITS) % 8);
const isLikeImage = (address: number) => !((address ^ RUNTIME.IMAGE) >>> (32 + PACKED));
SHIFTS.push(PACKED);
const upperHalfOf = (packed: number) => (packed >>> 8) | ((RUNTIME.IMAGE >>> 28) << 24);
/** One instruction for the lowest four bits of the address, unless they are zero, and two for the rest. */
const PACKED_ARM64: typeof X64 = {
  size: 12,
  alignment: 4,
  read: (code, at) => ((code.getInt32(at, true) >> 13) & 0xf0) | (ARM64.read(code, at + 4) << 8),
  write(code, at, value) {
    code.setInt32(at, (code.getInt32(at, true) & ~(0xf0 << 13)) | ((value & 0xf0) << 13), true);
    ARM64.write(code, at + 4, upperHalfOf(value));
  },
  isSpecial: (value, code, at) => !(value & 0xf0) || ARM64.isSpecial(upperHalfOf(value), code, at),
};
const fieldFor = (shift: number) => (shift < 0 && FIELD === ARM64 ? PACKED_ARM64 : FIELD);
const shifted = (address: number, shift: number) => (shift < 0 ? address << -shift : address >> shift);
const [AT, LINK, SHIFT, ADDEND, RELOCATION] = Array(5).keys();
const viewOf = (code: Uint8Array) => new DataView(code.buffer, code.byteOffset, code.length);

/** They are anywhere in the image, or among the shapes if the real one is, and always the same for a seed. */
const madeUpAddresses = (real: Int32Array, seed: number) =>
  real.map((address, link) => {
    const [from, to] =
      address >>> 0 < RUNTIME.SHAPES ? [RUNTIME.IMAGE, RUNTIME.CODE] : [RUNTIME.SHAPES, RUNTIME.LOWER_END];
    return from + 4 * (Bun.hash.xxHash32(`${link}`, seed) % ((to - from) / 4));
  });

/** The real ones are the last. On ARM64, a function needs all three instructions in each set, and the first of those differs. */
export function sampleAddresses(real: Int32Array, isFunction: (link: number) => boolean) {
  const sets = [1, 2, 3].map(seed => madeUpAddresses(real, seed));
  if (FIELD === X64) return [...sets, real];
  const functions = new Set(real.filter((_, link) => isFunction(link)));
  return [
    ...sets.map((set, n) => set.map((address, link) => (isFunction(link) ? (address & -16) + 4 * (n + 1) : address))),
    real.map(address => (address % 16 || !functions.has(address) ? address : address + 4)),
  ];
}

/** Returns false if the back end might not have made that code. */
export function relocate(code: Uint8Array, relocations: Int32Array, addresses: Int32Array) {
  const view = viewOf(code);
  for (let n = 0; n < relocations.length; n += RELOCATION) {
    const [address, shift] = [addresses[relocations[n + LINK]], relocations[n + SHIFT]];
    const value = shifted(address, shift) + relocations[n + ADDEND];
    // That word may end in 40 zeros too.
    if (shift < 0 && !(value & 0xffff && isLikeImage(address))) return false;
    if (fieldFor(shift).isSpecial(value, view, relocations[n + AT])) return false;
    fieldFor(shift).write(view, relocations[n + AT], value);
  }
  return true;
}

/** Whether two links are on one card that the code marks. The back end may then load that constant only once. */
export function sharesCard(relocations: Int32Array, addresses: Int32Array) {
  let links: Map<number, number> | undefined;
  for (let n = 0; n < relocations.length; n += RELOCATION) {
    const [link, shift] = [relocations[n + LINK], relocations[n + SHIFT]];
    if (shift > 0 && (links ??= new Map()).getOrInsert(addresses[link] >> shift, link) !== link) return true;
  }
  return false;
}

/** Nothing, unless they turn the first sample into each of the others. */
export function findRelocations(samples: Sample[], links: Uint32Array) {
  const [{ code }, views] = [samples[0], samples.map(sample => viewOf(sample.code))];
  if (samples.some(sample => sample.code.length !== code.length)) return;
  function explain(at: number) {
    if (at < 0 || at % FIELD.alignment) return;
    for (const shift of SHIFTS) {
      if (at + fieldFor(shift).size > code.length) continue;
      const values = views.map(view => fieldFor(shift).read(view, at));
      for (const link of links) {
        const addend = values[0] - shifted(samples[0].addresses[link], shift);
        let n = 1;
        while (n < values.length && values[n] - shifted(samples[n].addresses[link], shift) === addend) n++;
        if (n === values.length) return [at, link, shift, addend];
      }
    }
  }
  const found: number[] = [];
  for (let at = 0; at < code.length; at++) {
    if (code[at] === samples[1].code[at]) continue;
    const relocation = explain(at) ?? explain(at - 1) ?? explain(at - 2) ?? explain(at - 3);
    if (!relocation) return;
    found.push(...relocation);
    at = relocation[AT] + fieldFor(relocation[SHIFT]).size - 1;
  }
  const relocations = Int32Array.from(found);
  function follows(sample: Sample) {
    const copy = Uint8Array.from(code);
    return relocate(copy, relocations, sample.addresses) && !Buffer.compare(sample.code, copy);
  }
  return samples.every(follows) ? relocations : undefined;
}
