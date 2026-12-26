let misses = 0;
Object.defineProperty(globalThis, "missed", { get: () => misses++ });

class useBase {
  constructor(type, at) {
    this.type = type;
    this.at = at;
  }
}
class useName extends useBase {
  constructor(at) {
    super("name", at);
    this.text = "a";
  }
}
class useNumber extends useBase {
  value = 1;
  constructor(at) {
    super("number", at);
  }
}
function use(count) {
  const nodes = [];
  for (let n = 0; n < count; n++) nodes[0] = [new useName(n), new useNumber(n), new useName(1)];
  return nodes;
}
use(5000);
misses = 0;
console.log(JSON.stringify(use(1000)), misses < 100 ? "hits" : "misses");
export {};
