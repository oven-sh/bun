// A pattern that is made at run time uses the machine code of a literal with the same instructions.

import { opaque, see } from "./common.js";

const text = opaque("some words, key=12345 and more ").repeat(2000);
function timeOf(re) {
  const start = performance.now();
  while (re.test(text));
  return performance.now() - start;
}
const [same, other] = ["\\w+=\\d+", "\\w+=[0-9]+"].map(source => new RegExp(opaque(source), "g"));
let [ofSame, ofOther] = [Infinity, Infinity];
for (let n = 0; n < 50; n++) [ofSame, ofOther] = [Math.min(ofSame, timeOf(same)), Math.min(ofOther, timeOf(other))];
see(() => [text.match(/\w+=\d+/g).length, text.match(other).length, other.source, ofOther < 3 * ofSame]);

// Yarr then gets the source of the literal.
for (const re of [/(\d+,?)+x/, new RegExp(opaque("(?<last>[0-9]+,?)+x"))]) {
  const found = re.exec(opaque("1").repeat(20) + " 2x");
  see(() => [found.index, found[1], found.groups?.last]);
}
