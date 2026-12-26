import assert from "node:assert";
import { isDeepStrictEqual } from "node:util";
import vm from "node:vm";

function doubled(pairOf) {
  let value = [1];
  for (let n = 0; n < 36; n++) value = pairOf(value);
  return value;
}
for (const compare of [Bun.deepEquals, isDeepStrictEqual, assert.deepStrictEqual])
  for (const pairOf of [x => [x, x], x => ({ a: x, b: x })])
    try {
      const spin = () => console.log(compare(doubled(pairOf), doubled(pairOf)));
      vm.runInNewContext("spin()", { spin }, { timeout: 30 });
    } catch (error) {
      console.log(error.code, compare(pairOf(/a/), pairOf(/a/)));
    }
