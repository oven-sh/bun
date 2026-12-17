// tty.WriteStream calls a _write() that is stored on it and that of a subclass, and is destroyed when it fails.
import { WriteStream } from "node:tty";
class Upper extends WriteStream {
  _write(chunk, encoding, callback) {
    super._write(chunk.toUpperCase(), encoding, callback);
  }
}
const upper = new Upper(1);
upper.write("a\n");
await new Promise(resolve => upper.end("b\n", resolve));

const stream = new WriteStream(1);
const original = stream._write;
stream._write = function (chunk, encoding, callback) {
  if (chunk === "bad") return callback(new Error("refused"));
  original.call(this, chunk, encoding, callback);
};
stream._writev = function (chunks, callback) {
  WriteStream.prototype._writev.call(this, chunks.toReversed(), callback);
};
stream.write("630a", "hex");
stream.cork();
stream.write("d\n");
stream.write("650a", "hex");
stream.uncork();
stream.on("error", error => console.error("error", error.message));
stream.on("close", () => console.error("close", stream.destroyed));
stream.write("bad");
