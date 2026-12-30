// A view of the engine that is detached, and one that is only empty.
const { isAscii, isUtf8 } = require("node:buffer");
const { StringDecoder } = require("node:string_decoder");
const { serialize } = require("node:v8");

function attempt(f) {
  try {
    console.log(f());
  } catch (error) {
    console.log(error.name, error.code ?? error.message);
  }
}
const other = serialize("abc");
const detached = other.map(x => x);
detached.buffer.transfer();
for (const view of [detached, other.subarray(0, 0)]) {
  attempt(() => Buffer.concat([view]).length);
  attempt(() => Buffer.concat([view, other], 1).length);
  attempt(() => Buffer.concat([view, 5]).length);
  attempt(() => Buffer.concat([view], -1).length);
  attempt(() => Buffer.from(view).length);
  attempt(() => isUtf8(view));
  attempt(() => isAscii(view));
  attempt(() => new StringDecoder().write(view));
  attempt(() => new StringDecoder().end(view));
  attempt(() => new TextDecoder().decode(view));
}
