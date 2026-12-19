// Expands a few bytes to something to compress, like scripts/fuzz-compression/src/zstd/inputs.rs.
import { once } from "node:events";
import zlib from "node:zlib";

export class Noise {
  high: number;
  low: number;

  /** `seed` is below 2 ** 12. */
  constructor(seed: number) {
    const low = (seed + 1) * 0x7f4a7c15;
    this.high = ((seed + 1) * 0x9e3779b9 + ((low / 2 ** 32) | 0)) | 0;
    this.low = low | 0;
  }

  advance() {
    let { high, low } = this;
    high ^= (high << 13) | (low >>> 19);
    low ^= low << 13;
    low ^= (low >>> 7) | (high << 25);
    high ^= high >>> 7;
    high ^= (high << 17) | (low >>> 15);
    this.low = low ^ (low << 17);
    return (this.high = high);
  }

  /** `count` is at most 2 ** 20. */
  below(count: number) {
    return (((this.advance() >>> 0) * count + ((((this.low >>> 0) * count) / 2 ** 32) | 0)) / 2 ** 32) | 0;
  }

  len(logMax: number) {
    return this.below(1 << this.below(logMax + 1));
  }

  bytes(len: number) {
    const words = new Uint32Array(2 * Math.ceil(len / 8));
    for (let i = 0; i < words.length; i += 2) {
      words[i + 1] = this.advance();
      words[i] = this.low;
    }
    return new Uint8Array(words.buffer, 0, len);
  }
}

class Choices {
  left: number;

  constructor(readonly bytes: Uint8Array) {
    this.left = bytes.length;
  }

  byte() {
    return this.left ? this.bytes[--this.left] : 0;
  }

  below(count: number) {
    let all = 0;
    for (let i = (31 - Math.clz32(count)) >> 3; i >= 0; i--) all = all * 256 + this.byte();
    return all % count;
  }

  len(logMax: number) {
    return 1 + this.below(2 ** this.below(logMax + 1));
  }
}

function alphabet(choices: Choices, rows: Uint8Array) {
  const [style, first, count] = [choices.byte(), choices.byte(), 256 - choices.below(256)];
  const kind = style % 8;
  return (it: number) => {
    if (kind === 0 && rows.length) return rows[it % rows.length];
    if (kind === 1 && rows.length) return rows[((it % rows.length) * count) >> 8];
    if (kind < 3) return 32 + ((it * it * ((count % 95) + 1)) >> 24);
    if (kind === 3) return style >= 192 ? Math.min(it % 256, count - 1) : first + (it % count);
    if (kind === 4) return first + (it * it * it * count) / 2 ** 36;
    if (kind === 5) return first + (31 - Math.clz32((it + 1) & -(it + 1))) * ((style >> 4) + 1);
    if (kind === 6) return first + (it < count ? it : 0);
    return first * ((it * count) >> 12);
  };
}

/** `rows` are the symbols of the dictionary's Huffman table, each as often as it has rows. */
export function expand(program: Uint8Array, dictionary: Uint8Array, rows: Uint8Array, logMax: number) {
  const choices = new Choices(program);
  const start = 1 + dictionary.length;
  const all = new Uint8Array(start + 3 * 2 ** logMax + 4096);
  all.set(dictionary, 1);
  let at = start;
  let symbols = alphabet(choices, rows);
  const repeat = (distance: number, len: number) => {
    let from = at - Math.min(Math.max(distance, 1), at);
    if (len < 512) while (len-- > 0) all[at++] = all[from++];
    for (const end = at + len; at < end;) {
      const some = Math.min(end - at, at - from);
      all.copyWithin(at, from, from + some);
      at += some;
    }
  };
  const literals = (noise: Noise, len: number) => {
    while (len--) all[at++] = symbols(noise.advance() >>> 20);
  };
  const upTo = (value: number, log: number) => Math.ceil(value / 2 ** log) * 2 ** log;
  while (choices.left && at - start < 2 ** logMax) {
    const [kind, soFar] = [choices.byte(), at - start];
    const len =
      kind < 64
        ? choices.len(9)
        : kind < 96
          ? upTo(soFar + 1, choices.below(logMax + 1)) - soFar + choices.below(64)
          : kind < 128
            ? upTo(soFar + 64, choices.below(logMax + 1)) - soFar - choices.below(64)
            : choices.len(logMax);
    const [end, noise] = [at + len, new Noise(choices.byte())];
    const way = kind % 16;
    if (way === 0) for (let i = len % 32; i--;) all[at++] = choices.byte();
    else if (way === 1) (all.set(noise.bytes(len), at), (at = end));
    else if (way === 2) literals(noise, len);
    else if (way === 3) symbols = alphabet(choices, rows);
    else if (way === 4) repeat(choices.len(logMax), len);
    else if (way === 5) repeat(2 ** choices.below(logMax + 1) + choices.below(32) - 16, len);
    else if (way === 6) repeat(soFar + choices.below(64) - 32, len);
    else if (way === 7) repeat(soFar + choices.len(18), len);
    else if (way < 10) {
      const [words, longest] = [choices.len(12), 2 + choices.below(40)];
      while (at < end) {
        const word = noise.below(noise.below(words) + 1);
        literals(new Noise(word), 1 + (word % longest));
      }
    } else if (way < 12) {
      const [distances, spacing] = [[0, 0, 0, 0].map(() => choices.len(logMax)), choices.below(9)];
      while (at < end) {
        repeat(distances[noise.below(4)], noise.below(4 << spacing));
        literals(noise, noise.below(4));
      }
    } else if (way === 12) {
      const [width, step] = [1 + choices.below(8), choices.len(20)];
      for (let value = 0; at < end;) {
        value += step + noise.below(1 + (kind >> 4));
        for (let i = 0, rest = value; i < width; i++, rest /= 256) all[at++] = rest;
      }
    } else {
      const [logs, shortest] = [[9, logMax + 1, 9].map(it => choices.below(it)), 2 + choices.below(8)];
      const some = (log: number) => (kind % 2 === 0 ? noise.len(log) : noise.below(1 << log));
      while (at < end) {
        const len = some(logs[0]);
        const distance = some(logs[1]);
        const more = some(logs[2]);
        literals(noise, len);
        repeat(distance, shortest + more);
      }
    }
    at = Math.min(at, end);
  }
  return all.subarray(start, at);
}

export const hash = (bytes: Uint8Array) => Bun.hash.xxHash64(bytes).toString(16).padStart(16, "0").slice(8);

export async function streamed(stream: any, input: Uint8Array, piece: number, flush = 0) {
  const chunks: Buffer[] = [];
  stream.on("data", (it: Buffer) => chunks.push(it));
  const ended = once(stream, "end");
  for (let at = 0, i = 0; at < input.length; at += piece, i++) {
    stream.write(input.subarray(at, at + piece));
    if (flush && i % flush === 0) stream.flush(zlib.constants.ZSTD_e_flush);
  }
  stream.end();
  await ended;
  return Buffer.concat(chunks);
}
