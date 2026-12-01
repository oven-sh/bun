import zlib from "node:zlib";
import { lastBytes, replay } from "./replay";
import { expand, hash, Noise, streamed } from "./zstd";

interface Input {
  params: Record<number, number>;
  sizes: [piece: number, chunk: number, piecesPerFlush: number, logMax: number];
  /** The content of the dictionary. */
  noise: [len: number, seed: number, skippedWords: number];
}

replay<Input>("zstd", 608, async (it, [tables, symbolsAndLogs, program], check) => {
  const [[piece, chunkSize, flush, logMax], [len, seed, skipped]] = [it.sizes, it.noise];
  const dictionary = Buffer.concat([tables, new Noise(seed).bytes(8 * skipped + len).subarray(8 * skipped)]);
  let [rows, used] = [new Uint8Array(4096), 0];
  for (let i = 0; i < symbolsAndLogs.length; i += 2)
    rows.fill(symbolsAndLogs[i], used, (used += 1 << symbolsAndLogs[i + 1]));
  const input = lastBytes(expand(program, dictionary, rows.subarray(0, used), logMax));
  const options = { params: it.params, dictionary, chunkSize };
  const frames = [
    zlib.zstdCompressSync(input, options),
    await streamed(zlib.createZstdCompress(options), input, piece, flush),
  ];
  const params = { [zlib.constants.ZSTD_d_windowLogMax]: 31 };
  frames.forEach((frame, way) => check(hash(zlib.zstdDecompressSync(frame, { dictionary, params })), hash(input), way));
  return frames.map(hash);
});
