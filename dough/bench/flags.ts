import { measure } from "./harness.ts";

const enum Kind { File, Directory, Link }
class Entry {
  kind = Kind.File;
  isDirty = false;
  isOpen = false;
  mode: u16 = 0;
  links: u8 = 0;
  size = 0;
  parent: Entry | null = null;
}

measure(8, () => {
  const all: Entry[] = [];
  for (let i = 0; i < 4096; i++) {
    all.push(new Entry());
    all[i].kind = (i % 3) as Kind;
    all[i].parent = i > 0 ? all[(i - 1) >> 2] : null;
  }
  let x: i32 = 1, sum = 0;
  for (let i = 0; i < 5000000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const e = all[(x >>> 12) & 4095];
    e.mode |= 1 << ((x >>> 8) & 7);
    e.isOpen = !e.isOpen;
    if (e.kind === Kind.Link) e.links = (e.links + 1) & 255;
    for (let p: Entry | null = e; p !== null && !p.isDirty; p = p.parent) p.isDirty = true;
    if ((x & 0xf00) === 0) e.isDirty = false;
    e.size += e.isOpen ? e.mode : e.links;
    sum += e.size & 15;
  }
  return sum;
});
