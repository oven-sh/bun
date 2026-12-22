// STATISTIC: LoopStoredVariableReadsHoisted >= 1
// A loop that steps a number field and reads a typed array by it tests the field in front of the loop, and takes it as it is when it holds no int32.
"use strict";
class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.position = 0;
  }
  skip(count) {
    this.position += count;
  }
  hash() {
    let hash = 0;
    while (this.position + 8 < this.bytes.length) {
      const byte = this.bytes[this.position];
      hash = (hash * 31 + byte) | 0;
      this.skip((byte & 3) + 1);
    }
    return hash;
  }
  missing(end) {
    let missing = 0;
    while (this.position < end) {
      if (this.bytes[this.position] === undefined) missing++;
      this.position += 1;
    }
    return missing;
  }
  hashUntil(stop) {
    let hash = 0;
    try {
      while (this.position + 8 < this.bytes.length) {
        const byte = this.bytes[this.position];
        hash = (hash * 31 + byte) | 0;
        this.position += (byte & 3) + 1;
        if (this.position > stop) throw new Error("stopped");
      }
    } catch (e) {
      return e.message + " " + hash;
    }
    return "ended " + hash;
  }
}
function start(i) {
  switch (i) {
    case 1:
      return 5;
    case 2:
      return 0.5;
    case 3:
      return -0;
    case 4:
      return -4;
    case 5:
      return NaN;
    case 6:
      return Infinity;
    case 7:
      return 2 ** 31 - 3;
    case 8:
      return 2 ** 53;
    case 9:
      return 1e9 + 0.5;
    case 10:
      return 500;
  }
  return 0;
}
const bytes = new Uint8Array(512).map((_, i) => i * 7 + 3);
const reader = new Reader(bytes);
const text = position => (Object.is(position, -0) ? "-0" : String(position));
for (let t = 0; t < 3; t++) {
  for (let i = 0; i < 12; i++) {
    const say = [];
    reader.position = start(i);
    say.push(reader.hash(), text(reader.position));
    reader.position = start(i);
    say.push(reader.missing(600), text(reader.position));
    reader.position = start(i);
    say.push(reader.hashUntil(100), text(reader.position));
    console.log(i, say.join(" "));
  }
}
