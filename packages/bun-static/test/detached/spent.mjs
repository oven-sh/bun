// After transfer(0), the system takes back a buffer's pages. It must not take those of another, or those that a call is reading.
import { createHash, pbkdf2, scrypt } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzipSync, gzip } from "node:zlib";

// Or else Bun.gc would only collect the engine's objects in an open program.
if (process.argv[9]) console.log(new WeakRef({}).deref());

const [kept, live] = [[], []];
let damaged = 0;
for (let n = 0; n < 300; n++) {
  const size = 65_536 + ((n * 40_503) % 300_000) + process.argv.length;
  const [spent, other] = [1, 7].map(x => new Uint8Array(size).fill(x));
  if (n % 3) kept[n % 20] = spent.subarray(n);
  spent.buffer.transfer(0);
  // The old view keeps the bytes that the new buffer has.
  live[n % 16] = [new Uint8Array(other.buffer.transfer()), other];
  if (n % 7 === 0) Bun.gc(n % 2 === 0);
  for (const [bytes] of live) if (Buffer.from(bytes.buffer).includes(0)) damaged++;
}
console.log(damaged, kept.length);

// Unlike the calls below, a stream neither copies its chunk nor keeps it attached.
for (const offset of [0, 10_000]) {
  const view = new Uint8Array(8 << 20).subarray(offset);
  for (let n = 0, x = 1; n < view.length; n++) view[n] = ((x = (Math.imul(x, 1103515245) + 12345) | 0) >> 24) | 1;
  const { readable, writable } = new CompressionStream("gzip");
  const [writer, chunks] = [writable.getWriter(), Array.fromAsync(readable)];
  await new Promise(setImmediate);
  writer.write(view);
  (view.buffer.transfer(0), Bun.gc(true), kept.push(view));
  writer.close();
  const bytes = gunzipSync(Buffer.concat(await chunks));
  console.log(bytes.length, bytes.includes(0));
}

const path = `written-${process.pid}`;
const CALLS = {
  digest: view => crypto.subtle.digest("SHA-512", view),
  pbkdf2: view => promisify(pbkdf2)(view, view, 2, 32, "sha512"),
  scrypt: view => promisify(scrypt)(view, "salt", 32, { N: 16 }),
  gzip: view => promisify(gzip)(view),
  zstd: view => Bun.zstdCompress(view),
  blob: view => new Blob([view]).bytes(),
  response: view => new Response(view).bytes(),
  writeFile: view => writeFile(path, view).then(() => readFile(path)),
  write: view => Bun.write(path, view).then(() => readFile(path)),
};
for (const [name, call] of Object.entries(CALLS))
  for (const offset of [0, 10_000]) {
    const view = new Uint8Array(16 << 20).fill(1).subarray(offset);
    const result = call(view);
    (view.buffer.transfer(0), Bun.gc(true), Bun.gc(true));
    const bytes = new Uint8Array(await result);
    console.log(name, createHash("sha1").update(bytes).digest("hex"), view.length);
  }
await rm(path);
