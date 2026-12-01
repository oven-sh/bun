import zlib from "node:zlib";
import { compress, describe, type Words } from "./brotli";
import { replay } from "./replay";

replay<{ qualities: number[]; maxLog: number }>("brotli", 517, (it, [testCase, words], check) => {
  let at = 0;
  const take: Words = (out, start, end) => (at += words.copy(out, start, at, at + end - start));
  const { stream, sent, dictionary, earlier } = compress(testCase, it.qualities, it.maxLog, take);
  if (!earlier) {
    const params = { [zlib.constants.BROTLI_DECODER_PARAM_LARGE_WINDOW]: 1 };
    check(describe(zlib.brotliDecompressSync(stream, { dictionary, params } as any)), describe(sent), "back");
  }
  return [describe(stream)];
});
