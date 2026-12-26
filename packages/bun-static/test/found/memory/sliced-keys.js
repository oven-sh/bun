// parts, sealed
import { check, peak, zero } from "./common.js";

const nameOf = n => ((n & 1 ? "\u0100" : "a") + n).padEnd(25 + n, "-");
const sliceOf = n => (nameOf(n) + Buffer.alloc(5e5, 97).toString()).toLowerCase().slice(0, 25 + n);
const [index, defined, records] = [{}, {}, []];
const before = peak();
for (let n = zero; n < 200; n++) {
  index[sliceOf(n)] = n;
  Object.defineProperty(defined, sliceOf(n), { get: () => n });
  records.push({ [sliceOf(n)]: n }, Object.fromEntries([[sliceOf(n), n]]));
}
check("the texts are gone, " + (peak() - before), peak() - before < 80);
for (const [n, key] of Object.keys(index).entries()) {
  check("the name", key === nameOf(n).toLowerCase());
  for (const o of [index, defined, records[2 * n], records[2 * n + 1]])
    check("the value", o[key] === n && o[sliceOf(n)] === n);
  delete index[sliceOf(n)];
}
check("deleted", !Object.keys(index).length);
console.log("done");
