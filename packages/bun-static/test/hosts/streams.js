import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import fs from "node:fs";
import { createInterface } from "node:readline";
import Stream, { Duplex, PassThrough, Readable, Transform, Writable } from "node:stream";
import { finished, pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { createGunzip, createGzip, gzip } from "node:zlib";
const lines = () => Readable.from(Array.from({ length: 1000 * process.argv.length }, (_, n) => `line é ${n}\n`));
class Upper extends Transform {
  #count = 0;
  _transform(chunk, _, done) {
    for (let i = 0; i < chunk.length; i++) this.#count += chunk[i];
    done(null, chunk.toString("latin1").toUpperCase());
  }
  _flush(done) {
    done(null, `${this.#count}`);
  }
}
const digest = async source =>
  (await source.reduce((hash, chunk) => hash.update(chunk), createHash("sha1"))).digest("hex");
const failure = promise => promise.catch(error => [error.name, error.code, error.message, `${error}`]);

console.log(await digest(lines().pipe(new Upper())));
console.log(await failure(finished(new PassThrough().destroy())));
console.log(await failure(pipeline(lines(), new PassThrough(), { signal: AbortSignal.abort(1) })));
console.log(
  await lines()
    .map(s => s.length)
    .filter(n => n > 9)
    .take(3)
    .toArray(),
);
// From here on, the engine has a part.
console.log(await pipeline(lines(), createGzip(), new PassThrough(), createGunzip(), new Upper(), digest));
console.log(await failure(pipeline(fs.createReadStream("/nonexistent"), new Upper(), new PassThrough())));
console.log(await failure(pipeline(lines(), createGunzip(), new PassThrough())));
for (const o of [
  createGzip(),
  new Upper(),
  process.stdout,
  new (class extends fs.ReadStream {})("/dev/null"),
  new Headers(),
  {},
])
  console.log([Stream, Readable, Writable, Duplex, Upper, EventEmitter].map(C => +(o instanceof C)).join(""));
console.log((await Array.fromAsync(createInterface({ input: lines() }))).length);
console.log(
  (await new Response(lines()).text()).length,
  (await new Response(Readable.toWeb(lines().pipe(new Upper()))).text()).length,
);
console.log(await digest(Readable.fromWeb(new Response("abc").body)), (await promisify(gzip)("abc")).length);
const hash = createHash("sha256").update("first");
await pipeline(lines(), hash);
console.log(hash.digest("hex"), createHash("md5").update("a").update("b".repeat(1e5)).copy().digest("hex"));
const storage = new AsyncLocalStorage();
await Promise.all(
  [1, 2].map(n =>
    storage.run(n, async () => {
      await once(lines().resume(), "end");
      await new Promise(resolve =>
        process.nextTick(() => setTimeout(() => resolve(console.log(storage.getStore())), 20 * n)),
      );
      console.log(storage.getStore());
    }),
  ),
);
Readable.from([`${storage.getStore()}\n`]).pipe(process.stdout);
