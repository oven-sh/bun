// Reads the test cases of scripts/fuzz-compression/src/bin/brotli.rs.
import zlib from "node:zlib";
import { lastBytes, lastRoom } from "./replay";

const log2 = (value: number) => 31 - Math.clz32(value);
const trailingZeros = (value: number) => 32 - Math.clz32(~value & (value - 1));

/** Of the product of 32 bits and a number below 2 ** 30. */
function highHalf(a: number, b: number) {
  const lows = Math.imul(a & 0xffff, b & 0xffff) >>> 16,
    one = Math.imul(a >>> 16, b & 0xffff),
    other = (a & 0xffff) * (b >>> 16);
  return (
    ((a >>> 16) * (b >>> 16) + (one >>> 16) + (other >>> 16) + ((lows + (one & 0xffff) + (other & 0xffff)) >>> 16)) | 0
  );
}

/** SplitMix64 */
export class Random {
  /** The state in 16 bit digits, and the high half of the last number. */
  #digits = new Int32Array(5);
  constructor(seed: number) {
    this.#digits.set([seed & 0xffff, seed >>> 16]);
  }
  /** The low half. */
  next() {
    const digits = this.#digits;
    const a = digits[0] + 0x7c15,
      b = digits[1] + 0x7f4a + (a >> 16),
      c = digits[2] + 0x79b9 + (b >> 16);
    let low = (digits[0] = a & 0xffff) | ((digits[1] = b & 0xffff) << 16);
    let high = (digits[2] = c & 0xffff) | ((digits[3] = (digits[3] + 0x9e37 + (c >> 16)) & 0xffff) << 16);
    ((low ^= (low >>> 30) | (high << 2)), (high ^= high >>> 30));
    high = (highHalf(low, 0x1ce4e5b9) + Math.imul(low, 0xbf58476d | 0) + Math.imul(high, 0x1ce4e5b9)) | 0;
    low = Math.imul(low, 0x1ce4e5b9);
    ((low ^= (low >>> 27) | (high << 5)), (high ^= high >>> 27));
    high = (highHalf(low, 0x133111eb) + Math.imul(low, 0x94d049bb | 0) + Math.imul(high, 0x133111eb)) | 0;
    low = Math.imul(low, 0x133111eb);
    digits[4] = high ^ (high >>> 31);
    return low ^ ((low >>> 31) | (high << 1));
  }
  below(end: number) {
    const carried = highHalf(this.next(), end),
      high = this.#digits[4],
      low = Math.imul(high, end);
    return (highHalf(high, end) + ((low & ~((low + carried) | 0)) >>> 31)) | 0;
  }
  len(max: number) {
    return 1 + this.below(Math.min(max, 1 << this.below(log2(max) + 2)));
  }
}

class Choices {
  left: number;
  constructor(public bytes: Buffer) {
    this.left = bytes.length;
  }
  byte = () => (this.left ? this.bytes[--this.left] : 0);
  below(count: number) {
    let all = 0;
    for (let rest = count; rest >= 1; rest /= 256) all = all * 256 + this.byte();
    return all % count;
  }
  pick = (items: number[]) => items[this.below(items.length)];
  len = (logMax: number) => 1 + this.below(2 ** this.below(logMax + 1));
  pieces() {
    const [style, first, size] = [this.byte(), this.len(17) | 0, this.len(17) | 0];
    const random = new Random(first);
    let count = 0;
    return (left: number) => {
      const [a, b, c] = count++ ? [size % 64, size % 64, left] : [first, left - first, first - 1];
      const chosen =
        style >= 128 && !random.below(4)
          ? 0
          : style % 8 === 3
            ? random.len(size)
            : [left, left, size, 0, a, b, c, 1 << log2(size)][style % 8];
      return Math.max(0, chosen, (count - 300) * ((left >> 6) + 1));
    };
  }
}

/** Fills `out` from `at` to `end` with words of the static dictionary. */
export type Words = (out: Buffer, at: number, end: number) => void;

function repeat(out: Buffer, at: number, distance: number, end: number) {
  const start = Math.max(0, at - distance);
  if (start === at) return at;
  if (end - at > 200) return (out.fill(Buffer.from(out.subarray(start, Math.min(at, start + end - at))), at, end), end);
  for (let from = start; at < end;) out[at++] = out[from++];
  return at;
}

interface Part {
  kind: number;
  size: number;
  low: number;
  span: number;
  random: Random;
}

/** By the high digit of the kind, as in scripts/fuzz-compression/src/brotli/texts.rs. Each returns where it has stopped. */
const writers: Record<number, (out: Buffer, at: number, end: number, part: Part) => number> = {
  2: (out, at, end, { kind, size }) => repeat(out, at, kind === 47 ? Math.min(size, at) * 32 : size, end),
  3: (out, at, end, { kind, size }) => repeat(out, at, (1 << (kind - 38)) + (size % 64) - 48, end),
  4(out, at, end, { random }) {
    while (at < end) out[at++] = random.next();
    return at;
  },
  5(out, at, end, { low, span, random }) {
    while (at < end) out[at++] = low + random.below(span);
    return at;
  },
  6(out, at, end, { low, span, random }) {
    while (at < end) out[at++] = low + random.len(span);
    return at;
  },
  7(out, at, end, { kind, size, low, span, random }) {
    if (kind % 2) while (at < end) out[at++] = low + trailingZeros(random.next());
    while (at < end) out[at++] = low + (random.below(span) & ((random.below(16) - (size % 8) - 1) >> 31));
    return at;
  },
  10(out, at, end, { kind, size, low, span, random }) {
    for (let left = random.len(1 << (kind % 8)) - 1; left; left--) out[at++] = low + random.below(span);
    const distance = kind % 16 < 8 ? random.len(size) : 1 + random.below(size);
    return repeat(out, at, distance, at + random.len(4 << ((kind >> 1) % 12)));
  },
  12(out, at, end, { kind, size, random }) {
    at = repeat(out, at, size, at + random.len(1 << (kind % 16)));
    out[at] = random.next();
    return at + 1;
  },
  13(out, at, end, { kind, size, span, random }) {
    const width = 1 + (kind % 8),
      count = (at / width) | 0,
      product = Math.imul(count, size);
    const low = (product + random.below(span)) | 0,
      high = highHalf(count, size) + ((product & ~low) >>> 31);
    for (let i = 0; i < width; i++) out[at++] = (i < 4 ? low : high) >> (8 * i);
    return at;
  },
  15(out, at, end, { size, span, random }) {
    let letter = (size % 0x20000) + random.len(span * 4);
    if (letter >> 11 === 27) letter = 32;
    let more = letter < 0x80 ? 0 : letter < 0x800 ? 1 : letter < 0x10000 ? 2 : 3;
    out[at++] = (more && 0xff80 >> more) | (letter >> (6 * more));
    while (more--) out[at++] = 0x80 | ((letter >> (6 * more)) & 63);
    return at;
  },
};
[writers[11], writers[14]] = [writers[10], writers[2]];

function write(out: Buffer, at: number, end: number, part: Part) {
  for (const writer = writers[part.kind >> 4]; at < end;) {
    if (at === (at = writer(out, at, end, part))) out[at++] = part.low;
  }
}

const out = Buffer.allocUnsafe(1 << 20);

function expand(program: Buffer, dictionaryParts: number, max: number, words: Words) {
  let [read, at] = [0, 0];
  const byte = () => program[read++] ?? 0;
  const word = () => byte() | (byte() << 8);
  const length = (it = word()) => (it >> 12 ? ((it % 4096) << ((it >> 12) - 1)) >> (((it >> 12) % 2) * 4) : it % 32);
  const append = (max: number) => {
    const [kind, asked] = [byte(), length()];
    const border = 1 << (10 + (kind % 16));
    const len = kind >> 4 === 14 ? Math.max(0, border - (at % border) + (asked % 64) - 32) : asked;
    let end = Math.min(max, at + len);
    if (kind < 32) {
      end = Math.min(end, at + Math.max(0, program.length - read));
      out.set(program.subarray(read, read + end - at), at);
      read += len;
    } else {
      const [size, random] = [1 + length(), new Random(word())];
      if (kind >> 5 === 4) words(out, at, end);
      else write(out, at, end, { kind, size, low: random.below(256), span: random.len(256), random });
    }
    at = end;
  };
  for (let i = 0; i < dictionaryParts; i++) append(max >> 1);
  const dictionaryEnd = at;
  while (read < program.length) append(dictionaryEnd + max);
  return [Buffer.from(out.subarray(0, dictionaryEnd)), Buffer.from(out.subarray(dictionaryEnd, at))];
}

function readOptions(choices: Choices, qualities: number[], maxLog: number) {
  const [driver, flags, set, shares] = [choices.byte(), choices.byte(), choices.byte(), choices.byte()];
  const params: Record<number, number> = { 1: choices.pick(qualities) };
  const values = [
    () => choices.below(4),
    () => choices.pick([0, 10, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 27, 30, 31]),
    () => choices.pick([0, 15, 16, 17, 18, 19, 20, 24, 25, 2 ** 32 - 2]),
    () => choices.below(2),
    () => choices.len(32) - 1,
    () => choices.below(3) >> 1,
    () => choices.below(5),
    () => choices.below(17) << choices.below(4),
  ];
  values.forEach((value, bit) => (set >> bit) & 1 && (params[bit + +(bit > 0)] = value()));
  if (flags % 8 === 7) params[9] = choices.len(maxLog + 7);
  const [inputs, outputs] = [choices.pieces(), choices.pieces()];
  choices.len(8);
  return { driver, params, shares, inputs, outputs, dictionaryParts: ((flags >> 3) % 8) - 4 };
}

const [PROCESS, FLUSH, FINISH, METADATA] = [0, 1, 2, 3];

const sink = Buffer.allocUnsafe(24 << 20);

/** What a stream does with its chunks, without the trips to another thread. */
export function drive(engine: any, input: Buffer, room: number) {
  let written = 0;
  return {
    /** Returns how much is left. */
    push(operation: number, start: number, end: number) {
      const [piece, out] = [lastBytes(input.subarray(start, end)), lastRoom(room)];
      let left = piece.length;
      do {
        engine._handle.writeSync(operation, piece, piece.length - left, left, out, 0, room);
        if (!engine._handle) throw engine.errored;
        written += out.copy(sink, written, 0, room - engine._writeState[0]);
        left = engine._writeState[1];
      } while (!engine._writeState[0]);
      return left;
    },
    end: () => (engine.close(), sink.subarray(0, written)),
  };
}

function inSteps(text: Buffer, given: object, { driver, shares, inputs, outputs }: ReturnType<typeof readOptions>) {
  const { push, end } = drive(zlib.createBrotliCompress(given), text, Math.max(7, text.length >> 6, outputs(16384)));
  const [random, sent] = [new Random(driver), [] as Buffer[]];
  let from = 0;
  for (let operation = PROCESS, at = 0; operation !== FINISH;) {
    const start = at;
    at = Math.min(text.length, at + inputs(text.length - at));
    const lot = random.below(16);
    operation =
      at === text.length && (at === start || driver % 8 < 6)
        ? FINISH
        : lot < shares % 16
          ? FLUSH
          : 15 - lot < (shares >> 4) - 10
            ? METADATA
            : PROCESS;
    if (operation === METADATA) (sent.push(text.subarray(from, start)), (from = at));
    push(operation, start, at);
  }
  return [end(), Buffer.concat([...sent, text.subarray(from)])];
}

/** `earlier` many bytes come before `sent`, if it continues another stream. */
export function compress(testCase: Buffer, qualities: number[], maxLog: number, words: Words) {
  const choices = new Choices(testCase.subarray(0, -2));
  const options = readOptions(choices, qualities, maxLog);
  const max = 1 << (maxLog - +(options.params[1] >= 10));
  const [dictionary, text] = expand(testCase.subarray(0, choices.left), options.dictionaryParts, max, words);
  const given: any =
    options.driver % 8 === 1
      ? { params: { 1: options.params[1] } }
      : { params: options.params, ...(dictionary.length && { dictionary }) };
  const [stream, sent] =
    options.driver % 8 < 3 ? [zlib.brotliCompressSync(lastBytes(text), given), text] : inSteps(text, given, options);
  return { stream, sent, ...given, earlier: given.params[9] ?? 0 };
}

export const describe = (bytes: Buffer) => `${bytes.length} ${zlib.crc32(bytes).toString(16)}`;
