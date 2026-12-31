// RFC 1951 a bit at a time, for streams that are meant to be valid.
import { codeLengthOrder, distanceRanges, END, FIXED, lengthRanges, STORED } from "./write";

function codeOf(lengths: number[]) {
  const counts = Array(16).fill(0);
  for (const length of lengths) counts[length]++;
  const symbols = [...lengths.keys()].filter(it => lengths[it]).sort((a, b) => lengths[a] - lengths[b] || a - b);
  return { counts, symbols };
}

export function inflateSlowly(stream: Uint8Array, size: number, window = 32768, dictionary = Buffer.alloc(0)) {
  const out = Buffer.concat([dictionary], dictionary.length + size);
  let [bit, end] = [0, dictionary.length];
  function take(count: number) {
    let value = 0;
    for (let i = 0; i < count; i++, bit++) value |= ((stream[bit >> 3] >> (bit & 7)) & 1) << i;
    return value;
  }
  function symbol({ counts, symbols }: ReturnType<typeof codeOf>) {
    for (let length = 1, code = 0, first = 0, index = 0; length < 16; length++) {
      code = code * 2 + take(1);
      if (code - first < counts[length]) return symbols[index + code - first];
      index += counts[length];
      first = (first + counts[length]) * 2;
    }
    throw new Error("invalid code");
  }
  function dynamicLengths() {
    const [literals, distances, sent] = [257 + take(5), 1 + take(5), 4 + take(4)];
    const lengthsOfLengths = Array(19).fill(0);
    for (const it of codeLengthOrder.slice(0, sent)) lengthsOfLengths[it] = take(3);
    const [code, all] = [codeOf(lengthsOfLengths), [] as number[]];
    while (all.length < literals + distances) {
      const it = symbol(code);
      if (it < 16) all.push(it);
      else if (it === 16) all.push(...Array(3 + take(2)).fill(all.at(-1)));
      else all.push(...Array(it === 17 ? 3 + take(3) : 11 + take(7)).fill(0));
    }
    return [all.slice(0, literals), all.slice(literals)];
  }

  for (let isLast = 0; !isLast;) {
    isLast = take(1);
    const type = take(2);
    if (type === STORED) {
      bit = (bit + 7) & ~7;
      const length = take(16);
      if (length + take(16) !== 0xffff) throw new Error("invalid stored block lengths");
      out.set(stream.subarray(bit >> 3, (bit >> 3) + length), end);
      [bit, end] = [bit + 8 * length, end + length];
      continue;
    }
    const fixed = () => [Array(288).fill(8).fill(9, 144, 256).fill(7, 256, 280), Array(30).fill(5)];
    const [literals, distances] = (type === FIXED ? fixed() : dynamicLengths()).map(codeOf);
    for (let it; (it = symbol(literals)) !== END;) {
      if (it < END) {
        out[end++] = it;
        continue;
      }
      const length = lengthRanges[it - END - 1].base + take(lengthRanges[it - END - 1].extra);
      const range = distanceRanges[symbol(distances)];
      const distance = range.base + take(range.extra);
      if (distance > Math.min(end, window)) throw new Error("invalid distance too far back");
      for (const stop = end + length; end < stop; end++) out[end] = out[end - distance];
    }
  }
  if (end !== out.length || (bit + 7) >> 3 !== stream.length) throw new Error("another length");
  return out.subarray(dictionary.length);
}
