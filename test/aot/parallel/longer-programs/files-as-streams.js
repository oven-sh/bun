// A program that runs for a while: files as streams, packed and hashed.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  { pipeline, Transform } = require("node:stream"),
  { createHash } = require("node:crypto"),
  zlib = require("node:zlib"),
  { promisify } = require("node:util"),
  pipe = promisify(pipeline);
(async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), "files-streams-"));
  try {
    const source = path.join(top, "a.txt");
    const w = fs.createWriteStream(source);
    for (let i = 0; i < 20000; i++)
      if (!w.write(`row ${i} ${"abc".repeat(i % 7)}\n`)) await new Promise(r => w.once("drain", r));
    await new Promise(r => w.end(r));
    console.log(fs.statSync(source).size, w.bytesWritten);
    let rows = 0,
      rest = "";
    const count = new Transform({
      transform(chunk, _, done) {
        rest += chunk;
        const parts = rest.split("\n");
        rest = parts.pop();
        rows += parts.length;
        done(null, chunk);
      },
    });
    await pipe(
      fs.createReadStream(source, { highWaterMark: 4096 }),
      count,
      zlib.createGzip(),
      fs.createWriteStream(source + ".gz"),
    );
    console.log(rows, rest.length);
    const hash = createHash("sha256");
    await pipe(fs.createReadStream(source + ".gz"), zlib.createGunzip(), hash);
    console.log(hash.digest("hex").slice(0, 16));
    let sum = 0;
    for await (const chunk of fs.createReadStream(source, {
      start: 100,
      end: 5099,
      encoding: "utf8",
      highWaterMark: 333,
    }))
      sum += chunk.length;
    console.log(sum);
    const upper = path.join(top, "b.txt");
    await pipe(
      fs.createReadStream(source, "utf8"),
      async function* (chunks) {
        for await (const c of chunks) yield c.toUpperCase();
      },
      fs.createWriteStream(upper),
    );
    console.log(fs.readFileSync(upper, "utf8").slice(0, 20).replace(/\n/g, "|"));
    await pipe(fs.createReadStream(path.join(top, "none")), fs.createWriteStream(upper)).catch(e =>
      console.log(e.code),
    );
  } finally {
    fs.rmSync(top, { recursive: true });
  }
})();
