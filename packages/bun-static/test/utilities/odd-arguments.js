import { StringDecoder } from "node:string_decoder";
import { isDeepStrictEqual } from "node:util";
import { log } from "../system/common.js";

function attempt(f) {
  try {
    return f();
  } catch (error) {
    return `${error}`;
  }
}
function get() {
  throw new Error("no tag");
}
const tagged = f => Object.defineProperty(f, Symbol.toStringTag, { get });
for (const pair of [
  [tagged(() => {}), tagged(() => {})],
  [() => {}, tagged(class {})],
  [() => {}, () => {}],
])
  log(attempt(() => isDeepStrictEqual(...pair)));

for (const View of [DataView, BigInt64Array, Float16Array, Uint8Array])
  for (const change of [
    view => Object.setPrototypeOf(view, Buffer.prototype),
    view => Object.setPrototypeOf(view, DataView.prototype),
    view => Object.defineProperty(view, "buffer", { value: { detached: true } }),
    view => (view.buffer.transfer(), view),
  ]) {
    const view = change(new View(new TextEncoder().encode("abcdefgh").buffer));
    log(attempt(() => new StringDecoder().end(view)));
    log(attempt(() => new StringDecoder().text(view, 1)));
  }

// The engine goes on with a character of which the decoder has one, two or three bytes.
const bytes = Buffer.from("😀", "utf16le");
const finish = new Function("decoder", "rest", "/* bun:jsc */ return decoder.end(rest)");
for (const count of [1, 2, 3]) {
  const decoder = new StringDecoder("utf16le");
  decoder.write(bytes.subarray(0, Math.min(count, 2)));
  decoder.write(bytes.subarray(2, count));
  log(finish(decoder, bytes.subarray(count)));
}
