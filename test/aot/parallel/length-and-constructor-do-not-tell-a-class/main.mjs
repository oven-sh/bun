// A class has a method named length, another leaves a constructor property on its prototype. Values that have only such names read off them are no instances of these.
class Binary {
  constructor(bytes) {
    this.bytes = bytes;
  }
  length() {
    return this.bytes.length;
  }
  get(index) {
    return this.bytes[index];
  }
}
class UUID extends Binary {
  toString() {
    return "uuid";
  }
}
class Other extends Binary {}
function sum(buffer) {
  if (buffer.length < 2) throw new RangeError("short");
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i];
  return sum;
}
function isPlain(value) {
  return value && (value.constructor === Object || value.constructor === Array);
}
function pick(list, key) {
  let picked = "";
  for (const item of list) picked += item.get(key);
  return picked;
}
Object.assign(globalThis, { sum, isPlain, pick });
const ids = [new UUID([1, 2, 3]), new Other([4, 5]), new Binary([6])];
console.log(globalThis.sum(new Uint8Array([1, 2, 3])), globalThis.sum([1.5, 2]), globalThis.sum("text"));
console.log(globalThis.sum(ids[0]), ids.map(id => id.length()).join());
for (const value of [{}, [], ids[0], ids[1], null, "", new Map()]) console.log(globalThis.isPlain(value));
console.log(globalThis.pick(ids, 0), globalThis.pick([new Map([[0, "map"]]), ids[0], { get: key => "own" + key }], 0));
try {
  globalThis.sum(ids[2].bytes);
} catch (error) {
  console.log(error.message);
}
try {
  globalThis.sum(null);
} catch (error) {
  console.log(error.name);
}
