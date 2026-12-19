// default, open
import { check, zero } from "./common.js";

// The heap would be full long before the collection has doubled.
const [weak, lasting] = [new WeakMap(), []];
for (let n = zero; n < 20000; n++) weak.set((lasting[n] = { n }), null);
for (let n = zero; n < 10000; n++) {
  const key = { n };
  weak.set(key, { key, bytes: new Uint8Array(5e5) });
  check("its entry", weak.get(key).key === key && weak.get(key).bytes[n] === 0);
}
check("the others", weak.has(lasting[7]));
console.log("done");
