import { measure } from "./harness.ts";

function paths(x: i32, y: i32, salt: i32, known: Map<string, i32>): i32 {
  if (x === 0 || y === 0) return 1;
  const key = `${x},${y}`, found = known.get(key);
  if (found !== undefined) return found;
  const result = (paths(x - 1, y, salt, known) + paths(x, y - 1, salt, known) + salt) & 0xfffff;
  known.set(key, result);
  return result;
}

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 20; round++) sum += paths(150, 150, round, new Map<string, i32>());
  return sum;
});
