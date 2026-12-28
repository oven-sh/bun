// Each case says whether it has got by with so many megabytes.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const status = name => RegExp(name + ":\\s+(\\d+)").exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10;
const peak = most => (status("VmHWM") < most ? "small" : status("VmHWM"));
async function atRest(most) {
  for (let n = 0; n < 400 && status("RssAnon") >= most; n++) await Bun.sleep(200);
  return status("RssAnon") < most && kept.length ? "small" : status("RssAnon");
}
let kept;
// The keys of shapes are in cells of the size that these lists have.
function neighbors(round) {
  const bytes = new Uint8Array(4e7).fill(1);
  kept = [];
  for (let n = 0; n < 600 + round; n++) kept.push({ [round + " " + n]: n }, new Array(500).fill(bytes));
  kept = [kept.fill(0).length];
}

const cases = {
  async "a few objects on each page"() {
    kept = Array.from({ length: 1e6 }, (_, n) => ({ n, name: "item " + n, list: [n] }));
    await Bun.sleep(1);
    kept = kept.filter(o => o.n % 40 === 0);
    return atRest(30);
  },
  async "a few buffers among strings of their size"() {
    kept = Array.from({ length: 8e5 }, (_, n) =>
      n % 50 ? String(n).padEnd(112, "x").toUpperCase() : new Uint8Array(128),
    );
    await Bun.sleep(1);
    kept = kept.filter((_, n) => n % 50 === 0);
    return atRest(30);
  },
  "equal strings"() {
    kept = Array.from({ length: 2e4 }, (_, n) => String(n % 10).repeat(n % 8 ? 2000 : 20000));
    return atRest(20);
  },
  async "many short strings"() {
    kept = Array.from({ length: 2e6 }, (_, n) => "string number " + n);
    const before = status("VmHWM");
    for (let n = 0; n < 4e6; n++) if (((kept[n % 2e5] = "t" + n), n % 1e4 === 0)) await new Promise(setImmediate);
    return peak(1.5 * before);
  },
  "texts that nothing reads"() {
    kept = Array.from({ length: 1000 }, (_, n) => (n + " €").repeat(n % 2 ? 400 : 2500));
    // A repetition takes no room until it is read.
    kept = kept.filter(text => !text.includes("#"));
    return atRest(12);
  },
  "more of them than one rest compresses"() {
    kept = Array.from({ length: 300 }, (_, n) => String(n).padEnd(1e5));
    return atRest(12);
  },
  async "slices of long texts"() {
    for (kept = []; kept.length < 300; await Bun.sleep(0)) kept.push(String(kept.length).padEnd(3e6).slice(0, 600));
    // The texts are 900 MB, and this kind of sleep starts the engine. Stray words pin a few of them.
    return peak(150 + status("RssFile"));
  },
  async "many slices"() {
    const text = "abcdefg".repeat(1e6);
    kept = Array.from({ length: 6e6 }, (_, n) => text.slice(n, n + 200));
    // Once these have become one, cells have moved.
    for (let n = 0; n < 2000; n++) kept[n] = "a".repeat(20000 + (n % 2));
    const before = status("VmHWM");
    const rest = await atRest(status("RssAnon") - 30);
    return rest === "small" ? peak(1.45 * before) : rest;
  },
  // The buffers stay young, since marking them costs nothing.
  "buffers in the place of objects"() {
    for (kept = []; kept.length < 8000;) kept.push(Array.from({ length: 500 }, (_, n) => ({ n, list: [n] })));
    const before = status("VmHWM");
    for (const n of kept.keys()) kept[n] = new Uint8Array(40000).fill(1);
    return peak(1.5 * before);
  },
  async "lists that were next to the keys of new shapes"() {
    for (let round = 0; round < 2; round++) {
      await new Promise(setImmediate);
      neighbors(round);
      const rest = await atRest(20);
      if (rest !== "small") return rest;
    }
    return "small";
  },
  async "while the engine leads"() {
    await runInNewContext("f => Promise.resolve().then(f)")(() => {});
    kept = Array.from({ length: 1e6 }, (_, n) => ({ n, name: "item " + n, list: [n] })).filter(o => o.n % 40 === 0);
    return atRest(40);
  },
};
console.log(process.argv[2] ? await cases[process.argv[2]]() : Object.keys(cases).join());
