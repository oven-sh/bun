import zlib from "node:zlib";
import { lastBytes, lastRoom, type Check } from "./replay";

export interface Stream {
  /** As for inflateInit2(). */
  windowBits: number;
  /** "<length> <crc32> <bytes read>" or the message, for each of `sizes` or for all. */
  expected: string[];
  /** Indices into what `waysToInflate()` returns, or all. */
  ways?: number[];
}
/** Of output chunks and input pieces. 0 is a 64th of the input. */
const sizes = [
  [64, 1e9],
  [1000, 1e9],
  [4500, 1e9],
  [16384, 1e9],
  [100_000, 1e9],
  [16384, 700],
  [3000, 5000],
  [300, 0],
];
const line = (len: number, crc: number, read: number) => `${len} ${crc.toString(16).padStart(8, "0")} ${read}`;
export const describe = (out: Uint8Array, read: number) => line(out.length, zlib.crc32(out), read);
const other = zlib.deflateSync(Array.from({ length: 1500 }, (_, i) => (i * i) % 9973).join());

/** Call by call like a stream, but on this thread, whose memory another stream may take over in between. */
function write(
  engine: any,
  input: Buffer,
  chunkSize: number,
  piece: number,
  between: (read: number, len: number) => void,
) {
  const out = lastRoom(chunkSize);
  let [read, end, at, len, crc] = [0, Math.min(piece, input.length), 0, 0, 0];
  engine.on("error", () => {});
  for (;;) {
    const flush = end === input.length ? zlib.constants.Z_FINISH : zlib.constants.Z_NO_FLUSH;
    engine._handle.writeSync(flush, lastBytes(input.subarray(read, end)), 0, end - read, out, at, chunkSize - at);
    if (engine.errored) return engine.errored.message;
    const [room, unread] = engine._writeState;
    crc = zlib.crc32(out.subarray(at, chunkSize - room), crc);
    len += chunkSize - room - at;
    [at, read] = [(chunkSize - room) % chunkSize, end - unread];
    if (room && (unread || flush)) return (engine.close(), line(len, crc, read));
    if (room) end = Math.min(end + piece, input.length);
    between(read, len);
  }
}

function webStream(format: CompressionFormat, input: Buffer, piece: number) {
  let at = 0;
  const source = new ReadableStream({
    pull: it => (at < input.length ? it.enqueue(input.subarray(at, (at += piece))) : it.close()),
  });
  const output = new Response(source.pipeThrough(new DecompressionStream(format))).bytes();
  return output.then(
    it => describe(it, input.length),
    () => "fails",
  );
}

/** Each returns the result and what it should be. Those that do not apply are `false`. */
function waysToInflate({ windowBits, expected }: Stream, dictionary: Buffer, input: Buffer) {
  const name = windowBits < 0 ? "InflateRaw" : ["Inflate", "Gunzip", "Unzip"][windowBits >> 4];
  const options = { windowBits: Math.abs(windowBits) % 16, ...(dictionary.length && { dictionary }) };
  const usual = expected[3] ?? expected[0];
  const [len, , read] = usual.split(" ").map(Number);
  const small = 1 + (input.length >> 6);
  const atOnce = (maxOutputLength?: number, bytes = input) => {
    try {
      return describe(
        (zlib as any)[name[0].toLowerCase() + name.slice(1) + "Sync"](lastBytes(bytes), {
          ...options,
          maxOutputLength,
        }),
        read,
      );
    } catch (error: any) {
      return error.message;
    }
  };
  // Nearly the same, and given up when it has got as far.
  const twin = (from: number, len: number) =>
    atOnce(len + 1, Buffer.from(input).fill(input[from] ^ 16, from, Math.min(from + 1, input.length)));
  const others = [
    () => {},
    () => zlib.inflateSync(other),
    (read: number, len: number) => twin(read + 9, len),
    () => twin(30, 9),
  ];
  const format = !dictionary.length && ({ "-15": "deflate-raw", "15": "deflate", "31": "gzip" } as const)[windowBits];
  return [
    () => [atOnce(), usual],
    len > 1 && (() => [atOnce(len), usual]),
    ...[len - 1, len >> 1].map(
      max => max > 0 && (() => [atOnce(max), `Cannot create a Buffer larger than ${max} bytes`]),
    ),
    ...[small, 700, 5000].map(
      piece => format && (async () => [await webStream(format, input, piece), read === input.length ? usual : "fails"]),
    ),
    ...others.flatMap(between =>
      sizes.map(([chunkSize, piece], index) => () => [
        write((zlib as any)["create" + name](options), input, chunkSize, piece || small, between),
        expected[index] ?? usual,
      ]),
    ),
  ];
}

export async function inflate(it: Stream, [dictionary, input]: Buffer[], check: Check) {
  for (const [way, run] of waysToInflate(it, dictionary, input).entries()) {
    if (!run || it.ways?.includes(way) === false) continue;
    const [actual, expected] = await run();
    check(actual, expected, way);
  }
}
