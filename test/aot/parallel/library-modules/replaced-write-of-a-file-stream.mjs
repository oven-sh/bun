// An fs.WriteStream batches its queued chunks only if that goes around no replaced _write() or fs.write().
// test/js/node/fs/fs.test.ts has the expected lines.
import { once } from "node:events";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = fs.mkdtempSync(join(tmpdir(), "replaced-write-"));
const file = join(dir, "out");
const upper = chunk => Buffer.from(chunk.toString().toUpperCase());

const { write, writev } = fs;
let batches = 0;
fs.writev = (...args) => (batches++, writev(...args));
const replaceFsWrite = () => (fs.write = (fd, chunk, ...rest) => write(fd, upper(chunk), ...rest));

async function check(name, stream, onQueued) {
  batches = 0;
  stream.cork();
  for (const chunk of "abc") stream.write(chunk);
  onQueued?.(stream);
  await once(stream.end(), "close");
  fs.write = write;
  console.log(`${name}: ${fs.readFileSync(file, "utf8")}, batches: ${batches}`);
}

replaceFsWrite();
await check("fs.write, before the first stream", fs.createWriteStream(file));
await check("fs.write, once the chunks are queued", fs.createWriteStream(file), replaceFsWrite);

const { WriteStream } = fs;
const { _write } = WriteStream.prototype;
function writeUpper(chunk, encoding, callback) {
  _write.call(this, upper(chunk), encoding, callback);
}
const withWrite = Base =>
  class extends Base {
    _write(chunk, encoding, callback) {
      super._write(upper(chunk), encoding, callback);
    }
  };
const withBoth = (Base, map = chunk => chunk) =>
  class extends Base {
    _write(chunk, encoding, callback) {
      super._write(map(chunk), encoding, callback);
    }
    _writev(entries, callback) {
      const mapped = entries.map(({ chunk }) => ({ chunk: map(chunk) }));
      super._writev(mapped, callback);
    }
  };
const Upper = withWrite(WriteStream);
const Both = withBoth(WriteStream);
class WithField extends WriteStream {
  _write = writeUpper;
}

await check("fs.write, under a subclass with _writev", new Both(file), replaceFsWrite);
await check("subclass", new Upper(file));
const operations = { open: fs.open, close: fs.close, write, writev: fs.writev };
await check("subclass with options.fs", new Upper(file, { fs: operations }));
await check("subclass with a FileHandle", new Upper(null, { fd: await fs.promises.open(file, "w") }));
await check("class field", new WithField(file));
await check("options.write", new WriteStream(file, { write: writeUpper }));
await check("instance, once the chunks are queued", new WriteStream(file), stream => (stream._write = writeUpper));
await check("WriteStream.prototype", new WriteStream(file), () => (WriteStream.prototype._write = writeUpper));
WriteStream.prototype._write = _write;
await check("subclass of one with both", new (withWrite(Both))(file));
await check("superclass of one with both", new (withBoth(Upper))(file));
await check("subclass with both", new (withBoth(WriteStream, upper))(file));
await check("subclass with neither", new (class extends WriteStream {})(file));
await check("nothing", new WriteStream(file));

fs.rmSync(dir, { recursive: true });
