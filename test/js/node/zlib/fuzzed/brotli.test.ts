import zlib from "node:zlib";
import { compress, describe, type Words } from "./brotli";
import { replay } from "./replay";

const { BROTLI_OPERATION_FLUSH: finishFlush } = zlib.constants;
const [streamOffset, largeWindow] = [9, zlib.constants.BROTLI_DECODER_PARAM_LARGE_WINDOW];

replay<{ qualities: number[]; maxLog: number }>("brotli", 517, (it, [testCase, words], check) => {
  let at = 0;
  const take: Words = (out, start, end) => (at += words.copy(out, start, at, at + end - start));
  const { stream, sent, dictionary, params, earlier } = compress(testCase, it.qualities, it.maxLog, take);
  const options = { params: { ...params, [streamOffset]: 0 }, finishFlush };
  const start = earlier ? [zlib.brotliCompressSync(Buffer.alloc(earlier), options)] : [];
  const back = zlib.brotliDecompressSync(Buffer.concat([...start, stream]), {
    dictionary,
    params: { [largeWindow]: 1 },
  } as any);
  check(describe(back.subarray(earlier)), describe(sent), "back");
  return [describe(stream)];
});
