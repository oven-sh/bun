// Property descriptors that say true and false as minifiers print them.
class Chunk {
  constructor(start, end) {
    this.start = start;
    Object.defineProperties(this, { previous: { writable: !0, value: null }, next: { writable: !0, value: void 0, enumerable: !1, configurable: !0 }, fixed: { value: end } });
    Object.defineProperty(this, "shown", { value: end * 2, enumerable: !0, writable: !1 });
    Object.defineProperty(this, "sum", { get() { return this.start + this.fixed; }, enumerable: !0, configurable: !1 });
    Object.defineProperty(this, "odd", { value: 1, enumerable: !2, writable: !"", configurable: !NaN });
  }
}
function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}
for (let i = 0; i < 50; i++) new Chunk(i, i + 1).previous = new Chunk(0, 0);
const chunk = new Chunk(3, 4);
console.log(Object.keys(chunk).join(), JSON.stringify(chunk));
for (const name of ["start", "previous", "next", "fixed", "shown", "sum", "odd"]) {
  const { writable, enumerable, configurable } = Object.getOwnPropertyDescriptor(chunk, name);
  console.log(name, writable, enumerable, configurable, attempt(() => (chunk[name] = 9)), chunk[name], attempt(() => delete chunk[name]), name in chunk);
}
