// Positions that do not fit 31 bits.
const size = +process.argv[2];
const print = (...values) => console.log(values.join(" "));
const [bytes, at] = [Buffer.alloc(size), size - 32];
print(bytes.length, bytes.write("text", at), bytes.writeUInt32BE(7, at + 4), bytes.writeIntLE(-2, at + 8, 3));
print(
  bytes.copy(bytes, at + 12, at, at + 4),
  bytes
    .fill("ab", at + 16, at + 23)
    .fill(5, at + 30)
    .toString("hex", at),
);
print(bytes.readUInt16LE(at), bytes.readBigUInt64LE(at), bytes.indexOf("xt", at), bytes.lastIndexOf(7), bytes.at(-1));
print(bytes.compare(bytes, at, at + 4, at + 12, at + 16), new Uint16Array(bytes.buffer).at(-1), bytes[at + ""]);
let [sum, wrapped] = [0, 0];
for (let n = at; n < bytes.length; n++) sum += bytes[n] + n;
for (let n = at; n < bytes.length; n++) wrapped ^= bytes[n | 0];
print(
  sum,
  wrapped,
  bytes.findLastIndex(x => x === 7),
  bytes.findLast(x => x > 5),
);
print(
  bytes.some((_, n) => n === 9),
  bytes.every((_, n) => n < 9),
  bytes.findIndex((_, n, all) => n > 2 && all === bytes),
);
