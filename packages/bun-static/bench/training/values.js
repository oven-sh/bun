// Printing and comparing what is more than plain data.

import { isDeepStrictEqual } from "node:util";
import { record, repeat, text } from "./common.js";

class Item {
  constructor(n) {
    Object.assign(this, record(n));
  }
  method() {}
}
const collections = n => ({ map: new Map([[text(n), record(n)]]), sets: [new Set([n])], date: new Date(n) });
await repeat(4000, n => {
  console.log(text(n), new Item(n), [record(n)]);
  (isDeepStrictEqual(collections(n), collections(n)), Bun.deepEquals(collections(n), collections(n)));
});
