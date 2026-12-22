// A loop reads three names off what a factory in another file makes. Two files lie between the loop's and the class's.
// The program's only classes with these names are expected there, those left out whose method takes an argument that the loop does not give.
// STATISTIC: FamiliesOfProgramExpectedByNames >= 1
import library from "./library.cjs";
const bytes = Uint8Array.from({ length: 300 }, (_, i) => i & 127);
function sumOf(reader) {
  let sum = 0;
  while (reader.pos < reader.len) sum += reader.uint32();
  return sum;
}
globalThis.sumOf = sumOf;
for (let turn = 0; turn < 3; turn++)
  console.log(
    globalThis.sumOf(library.Reader.create(bytes)),
    globalThis.sumOf(library.Reader.create(Array.from(bytes))),
  );
const other = JSON.parse('{"pos":0,"len":4}');
other["uint" + 32] = () => (other.len--, 1.5);
console.log(globalThis.sumOf(other));
const writer = new library.Writer();
writer.uint32(1).uint32(2);
writer.uint32 = function () {
  this.pos++;
  return 7;
};
console.log(globalThis.sumOf(writer));
const own = library.Reader.create(bytes);
own.uint32 = function () {
  this.pos += 100;
  return "text";
};
console.log(globalThis.sumOf(own));
library.Reader.prototype.uint32 = function () {
  this.pos = this.len;
  return -1;
};
console.log(globalThis.sumOf(library.Reader.create(bytes)));
try {
  globalThis.sumOf(null);
} catch (error) {
  console.log(error.name);
}
