import { measure } from "./harness.ts";

type Version = { readonly major: u32; readonly minor: u32; readonly patch: u32; readonly tag: string };

function parse(text: string): Version {
  const dash = text.indexOf("-"), [major, minor, patch] = (dash < 0 ? text : text.slice(0, dash)).split(".");
  return { major: parseInt(major, 10) >>> 0, minor: parseInt(minor, 10) >>> 0, patch: parseInt(patch, 10) >>> 0, tag: dash < 0 ? "" : text.slice(dash + 1) };
}

function compare(a: Version, b: Version): int {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.tag === b.tag) return 0;
  return a.tag === "" ? 1 : b.tag === "" ? -1 : a.tag < b.tag ? -1 : 1;
}

const texts: string[] = [];
let x: i32 = 1;
for (let i = 0; i < 2000; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  texts.push(`${(x >>> 28) & 7}.${(x >>> 20) & 31}.${(x >>> 10) & 127}${(x & 0x700) === 0 ? "-beta." + (x & 15) : ""}`);
}

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 100; round++) {
    const all = texts.map(parse), least = all[round];
    all.sort(compare);
    const best = all.findLast(v => v.major === least.major && v.tag === "" && compare(v, least) >= 0);
    sum += (best?.patch ?? 0) + all[1000].minor;
  }
  return sum;
});
