// Some damage that libzstd overlooks is refused, and so is an empty compressed block. Some has another code.
import zlib from "node:zlib";
import { lastBytes, replay } from "./replay";
import { hash, streamed } from "./zstd";

async function outcome(run: () => Uint8Array | Promise<Uint8Array>) {
  try {
    return hash(await run());
  } catch (error: any) {
    return String(error.code).replace("ZSTD_error_", "");
  }
}

replay<{ sizes: [piece: number, chunk: number] }>("unzstd", 530, async (it, [dictionary, frames], check) => {
  const [input, [piece, chunkSize]] = [lastBytes(frames), it.sizes];
  const actual = [
    await outcome(() => zlib.zstdDecompressSync(input, { dictionary })),
    await outcome(() => streamed(zlib.createZstdDecompress({ dictionary, chunkSize }), input, piece)),
  ];
  if (!dictionary.length) actual.push(await outcome(() => Bun.zstdDecompressSync(input)));
  check(String(actual), String(it.expected), "all");
});
