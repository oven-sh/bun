import { below, pick, text } from "./random.js";
const word = () => text(pick(3, 30), "a", "bcd", " ", '"', "\\", "\n", "1", "'");
function some(depth) {
  const kind = below(depth > 2 ? 4 : 7);
  if (kind < 4) return pick(word(), below(1e6) - 99, -below(9), below(99) / 7, null, undefined, true, false, NaN, 12n);
  const items = Array.from({ length: below(pick(3, 6, 30)) }, () => some(depth + pick(1, 3)));
  return kind < 6 ? items : Object.fromEntries(items.map(x => [pick("k", "$", "1") + word(), x]));
}
for (let round = 0; round < 1500; round++) below(2) ? console.log(some(0)) : console.log(some(0), some(0), some(0));
