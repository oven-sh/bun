// dynamic
import { check, zero } from "./common.js";

// Only a cache keeps each of these collections, and a trace empties the caches.
const keys = Array.from({ length: 200 }, (_, n) => [n]);
const ballast = new Uint8Array(2 ** 26 + zero);
const name = ["set", "other"][zero];
for (let n = zero; n < 3000; n++) {
  const heir = Object.create({ set: new WeakSet(keys) });
  check("an inherited collection", heir[name].has(keys[ballast[n]]));
}
console.log("done");
