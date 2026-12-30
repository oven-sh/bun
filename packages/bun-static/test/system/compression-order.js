// The answer to a short job comes with the next tasks, and so before the immediates.
import { AsyncLocalStorage } from "node:async_hooks";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { checkpoint, log, needEngine } from "./common.js";

const storage = new AsyncLocalStorage();
const text = Buffer.alloc(100, "text");
const frame = Bun.zstdCompressSync(text);
const call = (name, options) => input => promisify(zlib[name])(input, options);
async function check(name, input, start) {
  for (const later of [f => zlib.gzip(text, f), setImmediate, setTimeout]) {
    await new Promise(setImmediate);
    await new Promise(resolve => later(resolve));
    const [events, scratch] = [[], Buffer.from(input)];
    const note = event => events.push([event, storage.getStore()].join());
    const all = [
      new Promise(setImmediate).then(() => note("immediate")),
      new Promise(resolve => storage.run(1, zlib.deflate, text, () => resolve(note("before")))),
      storage.run(2, () =>
        start(scratch)
          .then(Bun.hash, error => error.code)
          .then(note),
      ),
      new Promise(resolve => zlib.createGzip().write(text, () => resolve(note("behind")))),
    ];
    scratch.fill(0);
    await Promise.all(all);
    log(name, ...events);
  }
}
for (const name of ["gzip", "zstdCompress", "brotliCompress"])
  for (const maxOutputLength of [undefined, 500, 5]) await check(name, text, call(name, { maxOutputLength }));
checkpoint();
await check("gunzip", zlib.gzipSync(text), call("gunzip"));
await check("Bun", text, Bun.zstdCompress);
await check("Bun", frame, Bun.zstdDecompress);
await check("skipped", Buffer.concat([Buffer.from("P*M\x18\0\0\0\0"), frame]), Bun.zstdDecompress);
// A chain of them still leaves turns to the timers.
let hasFired = false;
for (setTimeout(() => (hasFired = true), 2); !hasFired;) await Bun.zstdCompress(text);
needEngine();
const damaged = zlib.zstdCompressSync(text, { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } });
damaged[damaged.length - 1] ^= 1;
log(await Promise.race([Bun.zstdDecompress(damaged).catch(error => error.code), Bun.zstdCompress(text)]));
