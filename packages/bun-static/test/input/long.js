// Prints the length and the hash of a long input. The second argument is the chunk at which the engine gets the stream.
import { createHash } from "node:crypto";
import { Readable } from "node:stream";

const [how, crossesAt] = process.argv.slice(2);
const stream = (how === "byPath" ? Bun.file("/dev/stdin") : Bun.stdin).stream();
const chunks = { stdin: () => process.stdin, fromWeb: () => Readable.fromWeb(stream) }[how]?.() ?? stream;
const hash = createHash("md5");
let [count, length] = [0, 0];
for await (const chunk of chunks) {
  (hash.update(chunk), (length += chunk.length));
  // Meanwhile it reads ahead.
  if (count < 3) await Bun.sleep(5);
  if (count++ === +crossesAt) new Function("x", "/* bun:jsc */ x.locked")(stream);
}
console.log(length, hash.digest("hex"));
