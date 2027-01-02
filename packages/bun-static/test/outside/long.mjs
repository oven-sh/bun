const size = +process.argv[2];
const print = (...values) => console.log(values.join(" "));
const bytes = new Uint8Array(size).fill(3, size - 100);
bytes[size - 5] = 9;
bytes.set([1, 2], size - 2);
bytes[`${size - 4}`] = 8;
print(bytes.length, bytes.indexOf(9), bytes.at(-1), bytes.subarray(size - 6), bytes.slice(-3), size - 1 in bytes);
const buffer = Buffer.from(bytes.buffer, 8);
print(buffer.write("text", size - 30), buffer.toString("hex", size - 32), buffer.readUInt32LE(size - 12));

const numbers = new Float64Array(size / 8).fill(0.5, -4);
const tail = numbers.subarray(-5);
print(tail, tail.byteOffset, numbers.buffer.byteLength, new Uint8Array(numbers.buffer.slice(-8)));
print(new Uint8Array(numbers.buffer, size - 8), new Uint8Array(numbers.buffer).length);
print(new DataView(numbers.buffer).getFloat64(size - 8, true), Buffer.from(numbers.buffer, size - 2).toString("hex"));

const more = new Float64Array(new ArrayBuffer(2 * size)).fill(1.5, -1);
print(more.subarray(-2).byteOffset, new DataView(more.buffer, 2 * size - 8).getFloat64(0, true));
print(Buffer.from(more.buffer, 2 * size - 2).toString("hex"), new Float64Array(more.buffer.slice(-16)));
