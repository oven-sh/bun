import zlib from "node:zlib";
import { Random, describe, drive } from "./brotli";
import { lastBytes, replay } from "./replay";

/** The sizes of input pieces and output chunks. */
const drives = [
  [Infinity, 16384],
  [7, 16384],
  [40, 64],
  [150, 1000],
  [1000, 16384],
];

function inPieces(input: Buffer, options: object, piece: number, room: number) {
  const { push, end } = drive(
    zlib.createBrotliDecompress(options).on("error", () => {}),
    input,
    room,
  );
  let read = input.length;
  for (let at = 0; at < input.length; at += piece) read -= push(0, at, Math.min(input.length, at + piece));
  push(2, 0, 0);
  return `${describe(end())} ${read}`;
}

function attempt(run: () => string) {
  try {
    return run();
  } catch (error: any) {
    return error.code;
  }
}

async function webStream(input: Buffer, piece: number) {
  const pieces = new ReadableStream({
    start(controller) {
      for (let at = 0; at < input.length; at += piece) controller.enqueue(input.subarray(at, at + piece));
      controller.close();
    },
  });
  const all = new Response(pieces.pipeThrough(new DecompressionStream("brotli" as any))).arrayBuffer();
  return all.then(
    it => describe(Buffer.from(it)),
    () => "error",
  );
}

// `expected` is "<length> <crc32> <bytes read>" or the code of the error.
replay<{ dictionaryLen: number; params: Record<number, number> }>("unbrotli", 514, async (it, [input], check) => {
  const {
    dictionaryLen,
    params,
    lens: [len],
    expected: [expected],
  } = it;
  const random = new Random(dictionaryLen);
  const dictionary = Buffer.from(Array.from({ length: dictionaryLen }, () => random.below(128)));
  const options = { params, ...(dictionaryLen && { dictionary }) };
  const out = expected.replace(/ \d+$/, "");
  check(
    attempt(() => describe(zlib.brotliDecompressSync(lastBytes(input), options))),
    out,
    "sync",
  );
  // Many of a kind, which try the symbols behind an alphabet.
  if (/^2 a9601dbd|SIMPLE_HUFFMAN_ALPHABET/.test(expected)) return;
  for (const [piece, room] of drives) {
    if (piece < Infinity && (piece >= len || len / piece > 300 || parseInt(out) / room > 100)) continue;
    check(
      attempt(() => inPieces(input, options, piece, room)),
      expected,
      `pieces ${piece},${room}`,
    );
  }
  // It knows neither dictionaries nor large windows.
  if (dictionaryLen || input[0] === 0x11) return;
  for (const piece of len > 100 ? [Infinity, 100] : [Infinity])
    check(await webStream(input, piece), expected.endsWith(` ${len}`) ? out : "error", `web ${piece}`);
});
