import { measure } from "./harness.ts";

type Dependency = { readonly name: string; readonly major: u8; readonly id: u32 };

const all: Dependency[] = [];
let x: i32 = 1;
for (let id = 0; id < 200000; id++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  all.push({ name: "package-" + (((x >>> 8) & (x >>> 15)) & 0x3fff), major: (x >>> 28) & 7, id });
}

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 10; round++) {
    const byName = new Map<string, Dependency[]>();
    for (const d of all) {
      const known = byName.get(d.name);
      if (known !== undefined) known.push(d);
      else byName.set(d.name, [d]);
    }
    for (const [name, group] of byName) {
      const most = group.reduce<int>((m, d) => Math.max(m, d.major), 0);
      sum += name.length + group.filter(d => d.major === most).length + group[0].id;
    }
  }
  return sum;
});
