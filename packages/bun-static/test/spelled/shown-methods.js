// Methods of the program that the engine's printers call.
import { format, inspect, isDeepStrictEqual } from "node:util";

class SortedMap extends Map {
  [Symbol.iterator]() {
    return [...this.entries()].sort().values();
  }
}
class SortedSet extends Set {
  [Symbol.iterator]() {
    return [...this.values()].sort().values();
  }
}
class Registry extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
}
class Rows {
  #rows = [{ a: 1 }, { a: 2 }];
  [Symbol.iterator]() {
    return this.#rows.values();
  }
}
class CodedError extends Error {
  code = 1;
  static [Symbol.hasInstance](x) {
    return x?.code === 1;
  }
}

if (process.argv[3] === "wild") {
  const [a, b, c] = [1, 1, 2].map(id => new Registry([[id, { id }]]));
  console.log(isDeepStrictEqual(a, b), isDeepStrictEqual(a, c), Bun.deepEquals(a, c));
  const map = new SortedMap().set("b", [1]).set("a", [2]);
  console.log(map, inspect(map), new SortedSet([2, 1]));
  console.table(new Rows());
  console.table("text");
  const error = new CodedError("failed");
  console.log(inspect(error).split("\n")[0], format("%o", error).split("\n")[0]);
}
