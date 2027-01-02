// Handles that the program is done with, while a message or a native still has their ids. Takes the name of a case.
const { deflateSync } = require("node:zlib");
const holder = new Headers({ a: "1", b: "2" });
const start = "a key that is long enough to be a rope ".repeat(10 * process.argv.length);
for (let n = 0; n < 8; n++) (holder[n] = new Headers())[start + n] = n;
holder.self = holder;
holder.bytes = deflateSync(start);
const decoder = new TextDecoder();
const text = decoder.decode(holder.bytes);

function isRight(way, n) {
  switch (way) {
    case "question":
      return holder.constructor === Headers && Headers === holder.constructor;
    case "request":
      return holder[n % 8][start + (n % 8)] === n % 8;
    case "callback":
      holder.self.forEach((value, key, self) => (n = self.get(key) === value ? n : -1));
      return n >= 0;
    default:
      return decoder.decode(holder.bytes) === text && Buffer.from(holder.bytes).toString() === text;
  }
}
let right = 0;
for (let n = 0; n < 3000; n++) right += +isRight(process.argv[2], n);
console.log(right);
