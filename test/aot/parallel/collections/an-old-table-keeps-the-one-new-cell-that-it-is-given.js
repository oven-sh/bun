// A table that has survived a collection is given one key and one value, and either may be the only new cell in it.
// Env of the executable: BUN_JSC_verifyGC=1
// Env of the executable: BUN_JSC_useZombieMode=1
import { edenGC } from "bun:jsc";

const kinds = [n => n, n => n + 0.5, () => null, n => [n], n => "text " + n, n => BigInt(n) << 70n, n => Symbol(n)];
const cases = [];
for (const size of [1, 5, 40])
  for (const old of [kinds[0], kinds[3], kinds[4]])
    for (const key of kinds)
      for (const value of kinds) {
        const keys = Array.from({ length: size }, (_, n) => old(n));
        cases.push({ key, value, first: keys[0], map: new Map(keys.map(each => [each, each])), set: new Set(keys) });
      }

function append({ key, value, map, set }, n) {
  map.set(key(n), value(n));
  set.add(key(n));
}
function overwrite({ value, first, map }, n) {
  map.set(first, value(n));
}
let n = 1000;
for (const change of [append, overwrite, append, overwrite, append]) {
  edenGC();
  for (const each of cases) change(each, n++);
  edenGC();
  console.log(Bun.hash(cases.map(({ map, set }) => [...map.keys(), ...map.values(), ...set].map(String)).join()));
}
