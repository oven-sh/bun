import { below, pick, text } from "../hosts/random.js";

const some = (most, f) => Array.from({ length: below(most) }, f);
function value(depth) {
  const inner = () => value(depth - 1);
  // prettier-ignore
  switch (depth && below(6)) {
    case 1: return some(pick(4, 14), inner);
    case 2: return Object.fromEntries(some(4, () => [pick("a", "bc", "d e"), inner()]));
    case 3: return new Map(some(4, () => [inner(), inner()]));
    case 4: return new Set(some(6, inner));
    case 5: return new Date(below(1e7) * 1e5);
  }
  return pick(below(1e4), null, text(12, "ab", '"', pick("é", "古", "😀", "\xad", "\n")));
}
for (let i = 0; i < 600; i++) console.log(value(pick(3, 5)));
