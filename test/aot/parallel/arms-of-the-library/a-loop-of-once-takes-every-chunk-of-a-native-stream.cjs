// `await once(stream, "data")` in a loop: the last listener is gone after every chunk, while a native stream has the next one at once.
const { once } = require("node:events");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { Readable } = require("node:stream");
const size = 1024 * 1024;
const bytes = Buffer.alloc(size);
for (let i = 0; i < size; i += 4) bytes.writeUInt32LE(i, i);
(async () => {
  const folder = mkdtempSync(join(tmpdir(), "once-"));
  try {
    const file = join(folder, "bytes");
    writeFileSync(file, bytes);
    const stream = Readable.fromWeb(Bun.file(file).stream());
    const ended = once(stream, "end").then(() => undefined);
    const chunks = [];
    for (let given; (given = await Promise.race([once(stream, "data"), ended])) !== undefined; ) chunks.push(given[0]);
    console.log("more than one chunk", chunks.length > 1);
    console.log("every byte in its place", Buffer.concat(chunks).equals(bytes));
  } finally {
    rmSync(folder, { recursive: true });
  }
})();
