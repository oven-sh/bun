// A constant object of strings that is read under a name that it inherits or lacks names `undefined` or whatever its prototype's function prints as, next to a property named undefined.
const names = { a: "x" };
const table = { x: 1, undefined: 2 };
class Reader {
  constructor(key) {
    this.value = table[names[key]];
  }
}
class Writer {
  constructor() {
    this.x = 1;
    this.undefined = 5;
  }
  set(key, value) {
    this[names[key]] = value;
    return this;
  }
}
for (const key of (process.argv[9] ?? "a none valueOf __proto__").split(" ")) {
  console.log(key, new Reader(key).value + 1);
  const writer = new Writer().set(key, "stored");
  console.log(writer.x, writer.undefined, Object.keys(writer).length, { ...writer }.undefined);
}
