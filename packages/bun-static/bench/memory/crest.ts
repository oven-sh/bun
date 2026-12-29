// Watches the pages of a running program in parts until it exits: bun bench/memory/crest.ts <pid> <bun-profile> [--map]
//
// It says what they were used for at its peak, and which large cells have come and gone. It neither stops the program nor reads what is in a cell.
// In the map, "o" is a page of small cells, "[" starts a large Buffer, Text or Storage, and "." is free but dirty.

import { readFileSync } from "node:fs";
import { PAGE, constant, proc, read, variable } from "./process";

const showsMap = process.argv.includes("--map");
// The first of the large tables is "page_state".
const [PAGES, PAGE_STATE] = ["&state.pages", "LARGE_TABLES"].map(constant);
const [TOP, FIRST] = ["page_top", "first_own_page"].map(variable);
const [DIRTY, USED, BULKY, PER_MIB] = [1, 2, 16, 128];

const seen = new Map<string, { count: number; pages: number; lives: number[]; sizes: number[] }>();
let present = new Map<string, { since: number; name: string }>();
function sample() {
  const [first, top] = [FIRST, TOP].map(at => read(at, 4).readUInt32LE() || constant("HEAP") / PAGE);
  const [states, pages] = [read(PAGE_STATE + first, top - first), read(PAGES + 16 * first, 16 * (top - first))];
  const anonymous = +readFileSync(proc("status"), "utf8").match(/RssAnon:\s*(\d+)/)![1] / 8;
  const sizes = {
    anonymous,
    "small cells": 0,
    "large to 128K": 0,
    "larger buffers": 0,
    "larger strings": 0,
    "larger storage": 0,
    "free and dirty": 0,
    "extent": top - first,
  };
  const [now, before] = [performance.now(), present];
  let map = "";
  present = new Map();
  for (let n = 0; n < states.length; n++) {
    const [flags, count] = [pages[16 * n + 1], pages.readUInt32LE(16 * n + 12)];
    if (states[n] !== USED)
      ((sizes["free and dirty"] += +(states[n] === DIRTY)), (map += states[n] === DIRTY ? "." : " "));
    else if (
      pages.readUInt16LE(16 * n + 2) ||
      pages.readUInt32LE(16 * n + 8) !== first + n ||
      !count ||
      n + count > states.length
    )
      (sizes["small cells"]++, (map += "o"));
    else {
      const kind = flags & 2 ? "strings" : flags & 4 ? "buffers" : "storage";
      sizes[count < BULKY ? "large to 128K" : (("larger " + kind) as "larger buffers")] += count;
      const [key, name] = [n + kind + count, kind + " to " + 2 ** Math.ceil(Math.log2((count * PAGE) / 1024)) + " KiB"];
      if (count >= BULKY) present.set(key, before.get(key) ?? { since: now, name });
      if (count >= BULKY && !before.delete(key)) {
        const row = seen.get(name) ?? { count: 0, pages: 0, lives: [], sizes: [] };
        (row.count++, (row.pages += count), row.sizes.push(count * 8), seen.set(name, row));
      }
      ((map += "[" + { strings: "T", buffers: "B", storage: "S" }[kind].repeat(count - 1)), (n += count - 1));
    }
  }
  for (const { since, name } of before.values()) seen.get(name)!.lives.push(now - since);
  return { sizes: { ...sizes, "in use": states.reduce((sum, state) => sum + +(state === USED), 0) }, map };
}

const samples: Record<string, number>[] = [];
let highest: ReturnType<typeof sample> | undefined;
try {
  for (; ; Bun.sleepSync(2)) {
    const latest = sample();
    samples.push(latest.sizes);
    if (!highest || latest.sizes.anonymous > highest.sizes.anonymous) highest = latest;
  }
} catch (error) {
  // Otherwise the program has exited.
  if (!highest) throw error;
}
console.log("MiB".padEnd(16) + ["at the peak", "mean", "most"].map(name => name.padStart(12)).join(""));
for (const [name, atPeak] of Object.entries(highest.sizes)) {
  const all = samples.map(sizes => sizes[name]);
  const row = [atPeak, all.reduce((a, b) => a + b) / all.length, all.reduce((a, b) => Math.max(a, b))];
  console.log(name.padEnd(16) + row.map(pages => (pages / PER_MIB).toFixed(1).padStart(12)).join(""));
}
for (const [name, { count, pages, lives, sizes }] of [...seen].sort((a, b) => b[1].pages - a[1].pages)) {
  const life = [0.5, 0.9].map(share => Math.round(lives.sort((a, b) => a - b)[Math.floor(lives.length * share)]));
  console.log(
    name +
      ": " +
      count +
      " seen, " +
      Math.round(pages / PER_MIB) +
      " MiB, freed after " +
      life.join(" (median) and ") +
      " ms (90%), the last of " +
      sizes.slice(-8).join(" ") +
      " KiB",
  );
}
if (showsMap) console.log(highest.map.replace(/.{192}/g, "$&\n"));
