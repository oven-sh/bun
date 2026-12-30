// A short input may change as soon as the call has returned.
import zlib from "node:zlib";
import { log, needEngine } from "./common.js";

/** Of so many calls, some have to wait for a thread. */
async function check(name, input, start, expand) {
  const scratch = Buffer.alloc(input.length);
  const calls = Array.from({ length: 50 }, () => {
    const result = start(scratch.fill(input));
    return (scratch.fill(0), result.then(expand).then(Bun.hash, String));
  });
  log(name, input.length, ...new Set(await Promise.all(calls)));
}
const text = size => Buffer.alloc(size, "text");
await check("Bun", Bun.zstdCompressSync(text(20000)), Bun.zstdDecompress);
// Some of these are too long for the first try.
log((await Bun.zstdDecompress(Buffer.concat(Array(9).fill(Bun.zstdCompressSync(text(60000)))))).equals(text(540000)));
for (const size of [0, 255, 65791, 65792, 1e6])
  for (const packed of [
    Bun.zstdCompressSync(text(size)),
    zlib.zstdCompressSync(text(size), { params: { [zlib.constants.ZSTD_c_contentSizeFlag]: 0 } }),
  ])
    log(size, text(size).equals(await Bun.zstdDecompress(packed)));
needEngine();
const damaged = zlib.zstdCompressSync(text(100), { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } });
damaged[damaged.length - 1] ^= 1;
const result = Bun.zstdDecompress(damaged);
damaged[damaged.length - 1] ^= 1;
log(await result.then(String, error => error.code));
