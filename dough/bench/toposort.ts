import { measure } from "./harness.ts";

class Package {
  readonly needs: Package[] = [];
  constructor(readonly name: string) {}
}

const all: Package[] = [];
let x: i32 = 1;
for (let i = 0; i < 20000; i++) {
  const made = new Package("p" + i);
  for (let k = 0; k < 5 && i > 0; k++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    made.needs.push(all[(x >>> 8) % i]);
  }
  all.push(made);
}

function visit(p: Package, seen: Set<Package>, order: Package[]): void {
  if (seen.has(p)) return;
  seen.add(p);
  for (const other of p.needs) visit(other, seen, order);
  order.push(p);
}

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 30; round++) {
    const seen = new Set<Package>(), order: Package[] = [], depth = new Map<Package, int>();
    for (let i = all.length - 1 - round; i >= 0; i -= 7) visit(all[i], seen, order);
    for (const p of order) depth.set(p, 1 + Math.max(0, ...p.needs.map(other => depth.get(other)!)));
    sum += order.length + depth.get(order[order.length - 1])! + order[100].name.length;
  }
  return sum;
});
