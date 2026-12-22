// A field that a method fills is empty in front of the loop that calls the method.
// Flags: --aot-harden=proof-checks
class Reader {
  reset(bytes) {
    this.bytes = bytes;
    this.offset = 0;
  }
  number() {
    return this.bytes[this.offset++];
  }
}
function numbers(bytes) {
  const reader = new Reader(),
    out = [];
  for (let round = 0; round < 2; round++) {
    reader.reset(bytes);
    while (reader.offset < bytes.length) out.push(reader.number());
  }
  return out.join();
}
console.log(numbers([1, 2]), numbers([]), numbers([3, 4, 5]));
