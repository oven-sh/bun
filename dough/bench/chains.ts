import { measure } from "./harness.ts";

type Item = { readonly id: i32; readonly weight: i32; readonly isOn: boolean };

const items: Item[] = [];
for (let i = 0; i < 2000; i++) items.push({ id: i, weight: Math.imul(i, 40503) & 1023, isOn: i % 3 !== 0 });
measure(8, () => {
  let total = 0;
  for (let round = 0; round < 10000; round++) {
    const least = round & 511;
    total += items
      .filter(item => item.isOn && item.weight > least)
      .map(item => item.weight * 2 + item.id)
      .reduce<int>((sum, x) => sum + x, 0);
    total += items.findIndex(item => item.weight === least) + (items.some(item => item.id > least + 1900) ? 1 : 0);
  }
  return total;
});
