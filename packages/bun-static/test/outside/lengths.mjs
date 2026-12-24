// The length of a typed array is where another object has its shape.
const first = +process.argv[2];
class Point {
  constructor(x) {
    this.x = x;
  }
}
const read = o => o.x;
const bytes = new Uint8Array(first + 2 ** 21);
const items = [new Point(1), { x: 2 }, bytes];
let found = 0;
for (let length = first; length < bytes.length; length += 4) {
  items[2] = bytes.subarray(0, length);
  for (const item of items) if (read(item) !== undefined || "x" in item) found++;
}
console.log(found);
