// Bun.deepEquals. util.isDeepStrictEqual shares its code, unless the data is plain.

import util from "node:util";
import { bytes, fields, pick, record, repeat, text } from "./common.js";

class Item {
  constructor(n) {
    this.n = n;
  }
}
function cycle(n) {
  const parent = { n, children: [] };
  parent.children.push({ parent });
  return parent;
}
const MAKERS = [
  text,
  record,
  fields,
  bytes,
  cycle,
  n => new Item(n),
  n => new Date(n),
  n => new RegExp("a" + (n % 4)),
  n => new TypeError(text(n), { cause: n }),
  n => new Set([n, record(n)]),
  n => new Map().set(text(n), record(n)).set(fields(n), n),
  n => ({ list: [n / 2, null, undefined, [text(n)], record(n)], fields: fields(n), when: new Date(0) }),
  n => Object.fromEntries(Array.from({ length: n % 5 }, (_, i) => ["key" + ((i + n) % 5), i % 3 ? 1 : undefined])),
];

await repeat(4000, n => {
  const make = pick(MAKERS, n);
  const [a, b] = [make(n), n % 11 ? make(n + pick([0, 0, 1, 2], n)) : record(n)];
  (Bun.deepEquals(a, b), util.isDeepStrictEqual(a, b));
  Bun.deepEquals({ n, ...fields(n) }, { ...fields(n), n }, n % 2 > 0);
});
