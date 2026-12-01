import zlib from "node:zlib";
import { describe as describeInflated, inflate } from "./inflate";
import { lastBytes, replay } from "./replay";

class Choices {
  left: number;
  constructor(public bytes: Uint8Array) {
    this.left = bytes.length;
  }
  byte = () => (this.left ? this.bytes[--this.left] : 0);
  below(count: number) {
    let all = 0;
    for (let bytes = (31 - Math.clz32(count)) >> 3; bytes >= 0; bytes--) all = all * 256 + this.byte();
    return all % count;
  }
  pick = <T>(items: T[]) => items[this.below(items.length)];
  len = (logMax: number) => 1 + this.below(1 << this.below(logMax + 1));
  near(borders: number[], logMax: number) {
    const how = this.below(4);
    if (how === 0) return this.len(logMax);
    return Math.max(0, this.pick(borders) + (how === 1 ? 0 : (5 - 2 * how) * this.len(5)));
  }
}

class Random {
  high: number;
  low: number;
  constructor(seed: number) {
    this.high = (Math.imul(seed + 1, 0x9e3779b9) + Math.floor(((seed + 1) * 0x7f4a7c15) / 2 ** 32)) | 0;
    this.low = Math.imul(seed + 1, 0x7f4a7c15);
  }
  next() {
    let { high, low } = this;
    ((high ^= (high << 13) | (low >>> 19)), (low ^= low << 13));
    ((low ^= (low >>> 7) | (high << 25)), (high ^= high >>> 7));
    ((high ^= (high << 17) | (low >>> 15)), (low ^= low << 17));
    this.low = low;
    return (this.high = high);
  }
  below(count: number) {
    return (((this.next() >>> 0) * count) / 2 ** 32) | 0;
  }
}

const lens = [
  3, 4, 8, 16, 32, 64, 128, 258, 288, 512, 516, 2048, 4096, 5000, 6656, 8192, 8480, 16384, 16960, 32506, 32768, 65535,
];

const max = 300_000;
const out = Buffer.alloc(max + 140_000);

/** After scripts/fuzz-compression/src/deflate/data.rs */
function expand(choices: Choices) {
  let at = 0;
  const repeat = (distance: number, len: number) => {
    const start = at - Math.min(Math.max(1, distance), at);
    if (len > 600) out.fill(out.subarray(start, Math.min(at, start + len)), at, at + len);
    else for (let i = 0; i < len; i++) out[at + i] = out[start + i];
    at += len;
  };
  while (choices.left && at < max) {
    const [byte, len] = [choices.byte(), choices.near(lens, 17)];
    const [kind, end] = [byte < 230 ? byte % 10 : 10, Math.min(max, at + len)];
    const random = new Random(choices.below(1 << 15));
    if (kind === 0 && len % 4 === 0) {
      out.fill(choices.pick([0, 0, 255]), at, (at = end));
    } else if (kind === 0) {
      for (let i = len % 64; i; i--) out[at++] = choices.byte();
    } else if (kind === 1 && at) {
      repeat(choices.near(lens, 16), len);
    } else if (kind <= 2) {
      const [first, count] = [choices.byte(), 1 + choices.byte()];
      while (at < end) out[at++] = first + random.below(count);
    } else if (kind === 3) {
      const [first, spread] = [choices.byte(), 1 + choices.below(8)];
      while (at < end) out[at++] = first + Math.clz32(random.next()) * spread + random.below(spread);
    } else if (kind <= 5) {
      const [words, longest, letters] = [choices.len(12), 1 + choices.len(5), choices.pick([2, 4, 10, 26, 64, 256])];
      while (at < end) {
        const word = new Random(random.below(1 + random.below(words)));
        for (let i = 1 + word.below(longest); i; i--) out[at++] = 97 + word.below(letters);
        if (kind === 4) out[at++] = 32;
      }
    } else if (kind <= 7) {
      const [gap, longest, furthest] = [6, 9, 16].map(choices.len);
      const isExact = choices.byte() % 2;
      const less = (it: number) => it - (isExact ? 0 : random.below(it));
      while (at < end) {
        for (let i = 1 + random.below(gap); i; i--) out[at++] = random.next();
        repeat(less(furthest), less(longest));
      }
    } else if (kind === 8) {
      const [width, step] = [choices.len(6), choices.len(16)];
      for (let counter = random.next(); at < end;) {
        counter = (counter + step) | 0;
        for (let i = 0; i < width; i++) out[at++] = i < 4 ? counter >> (8 * i) : i - 4;
      }
    } else if (kind === 9) {
      const [start, gap] = [at, choices.len(10)];
      out[at++] = 0;
      repeat(choices.near(lens, 16), len);
      for (let i = start; i < at; i += gap) out[i] = random.next();
    } else {
      const [letters, gramLen] = choices.pick([
        [16, 3],
        [24, 3],
        [8, 4],
        [6, 5],
        [4, 6],
        [3, 8],
      ]);
      const before = new Uint8Array(letters ** gramLen);
      for (let last = 0; at < end;) {
        const next = last * letters + random.below(letters);
        const first = 1 + ((next / before.length) | 0);
        const gram = next % before.length;
        if (before[gram] === first && random.below(64)) continue;
        before[(last = gram)] = first;
        out[at++] = (gram % letters) * 11;
      }
    }
    at = Math.min(at, end);
  }
  return Buffer.from(out.subarray(0, at));
}

interface Input {
  format: "DeflateRaw" | "Deflate" | "Gzip";
  /** `library` is for Bun.deflateSync() and Bun.gzipSync(). */
  options: {
    level: number;
    strategy?: number;
    windowBits?: number;
    memLevel?: number;
    chunkSize?: number;
    library?: "libdeflate";
  };
  /** So many bytes from the start. */
  dictionaryLen?: number;
  /** In turns, and what is left at the end. At once without any. */
  writes?: [times: number, len: number, flush: number, level?: number, strategy?: number][];
  /** To inflate the output in, as in inflate.ts. */
  ways?: number[];
}

async function compress({ format, options, dictionaryLen = 0, writes }: Input, all: Buffer) {
  const [dictionary, input] = [Buffer.from(all.subarray(0, dictionaryLen)), Buffer.from(all.subarray(dictionaryLen))];
  const settings = { ...options, ...(dictionaryLen && { dictionary }) };
  const done = (output: Uint8Array) => ({ dictionary, input, output: Buffer.from(output) });
  if (options.library)
    return done(Bun[format === "Gzip" ? "gzipSync" : "deflateSync"](lastBytes(input), options as any));
  if (!writes)
    return done((zlib as any)[format[0].toLowerCase() + format.slice(1) + "Sync"](lastBytes(input), settings));
  const engine = (zlib as any)["create" + format](settings);
  const chunks: Buffer[] = [];
  engine.on("data", (it: Buffer) => chunks.push(it));
  let at = 0;
  for (const [times, len, flush, level, strategy] of writes) {
    for (let i = 0; i < times && at < input.length; i++) {
      if (level !== undefined) await new Promise(resolve => engine.params(level, strategy, resolve));
      await new Promise(resolve => engine.write(lastBytes(input.subarray(at, (at += len))), resolve));
      if (flush) await new Promise(resolve => engine.flush(flush, resolve));
    }
  }
  await new Promise((resolve, reject) =>
    engine
      .on("end", resolve)
      .on("error", reject)
      .end(lastBytes(input.subarray(at))),
  );
  return done(Buffer.concat(chunks));
}

/** Without the byte of the gzip header that tells the operating system. */
const describe = (output: Buffer, format: string) =>
  `${output.length} ${zlib.crc32(format === "Gzip" ? output.with(9, 0) : output).toString(16)}`;

replay<Input>("deflate", 169, async (it, [program, bytes], check) => {
  const { dictionary, input, output } = await compress(it, program.length ? expand(new Choices(program)) : bytes);
  const windowBits = { DeflateRaw: -15, Deflate: 15, Gzip: 31 }[it.format];
  const expected = [describeInflated(input, output.length)];
  await inflate({ windowBits, expected, ways: [0, ...(it.ways ?? [])] }, [dictionary, output], check);
  if (it.format !== "Deflate") {
    // Only a zlib header makes the window binding.
    const options = { ...(dictionary.length && { dictionary }), finishFlush: zlib.constants.Z_SYNC_FLUSH };
    const header = zlib.deflateSync("", { ...options, windowBits: it.options.windowBits }).subarray(0, -5);
    const blocks = it.format === "Gzip" ? output.subarray(10, -8) : output;
    check(zlib.inflateSync(Buffer.concat([header, blocks]), options).length, input.length, "window");
  }
  return [describe(output, it.format)];
});
