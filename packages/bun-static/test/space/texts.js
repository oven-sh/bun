// Random parts and sums of texts, which are read while the collector takes their owners away. And tables that shrink while they are read.
let state = Number(process.argv[2]),
  hash = 0;
const below = n => ((state = (Math.imul(state, 1103515245) + 12345) >>> 0), (state >>> 8) % n);
function read(s) {
  for (let i = 0; i < s.length; i++) hash = (Math.imul(hash, 31) + s.charCodeAt(i)) | 0;
}
function fresh() {
  const words = [],
    letter = below(4) ? "w" : "語";
  for (let n = [2, 20, 80, 400, 3000][below(5)]; n > 0; n--) words.push(letter + below(1000));
  return words.join(" ");
}
const part = s => {
  const from = below(s.length + 1);
  return s.slice(from, from + [20, 40, 300, 9000][below(4)]);
};
const texts = Array.from({ length: 40 }, fresh),
  any = () => texts[below(40)];
let litter = "";
function disturb() {
  if (!below(40)) (Bun.gc(true), (litter = fresh()));
}
const names = {},
  table = new Map(),
  set = new Set();
function* letters(s) {
  for (const letter of s) yield letter;
}
let paused = letters("");
function next() {
  switch (below(24)) {
    case 0:
      return fresh();
    case 1:
    case 2:
    case 3:
      return part(fresh());
    case 4:
      return part(any());
    case 5:
      return any() + any();
    case 6:
      return any() + below(10);
    case 7:
      return "<" + any() + below(10) + any() + ">";
    case 8: {
      let s = any();
      for (let n = below(30); n > 0; n--) ((s += below(3) ? "x" + n : part(any())), disturb());
      return s;
    }
    case 9: {
      let s = any();
      for (let n = below(30); n > 0; n--) ((s = n + s), disturb());
      return s;
    }
    case 10:
      return part(any()).repeat(below(20));
    case 11:
      return any().padEnd(below(4000), any().slice(0, below(700)));
    case 12:
      return any().replace(String(below(100)), any());
    case 13:
      return part(fresh()).replace(/\d\d5/g, found => (disturb(), found + "!"));
    case 14:
      return JSON.parse(
        (fresh() + JSON.stringify([part(any()), "\n"])).replace(/^[^[]*/, ""),
        (k, v) => (disturb(), v),
      )[0];
    case 15:
      return ((names[part(fresh())] = below(10)), Object.keys(names).at(-1 - below(3)) ?? "");
    case 16:
      for (const letter of part(fresh()).slice(0, 60)) (read(letter), disturb());
      return any().toLowerCase();
    case 17:
      return ((paused = letters(part(fresh()))), paused.next().value ?? "");
    case 18:
      return [...paused].join("");
    case 19:
      return Buffer.from(part(any())).toString().trim();
    case 20:
      return /(.{30})7(.*)/.exec(fresh())?.[1] ?? "";
    case 21:
      for (let n = below(300); n > 0; n--) (table.set(below(1000), any()), set.add("k" + below(1000)));
      return "";
    case 22:
      for (const [key, text] of table) {
        read(key + text.slice(0, 3));
        if (below(20)) table.delete(key);
        if (!below(9)) (table.delete(below(1000)), table.set(below(1000), any()));
        if (!below(400)) table.clear();
      }
      return [...table.keys()].join();
    default:
      for (const key of set)
        (read(key), below(20) && set.delete(key), below(9) || set.add("k" + below(1000)), below(400) || set.clear());
      return [...set].join();
  }
}
for (let round = 0; round < 15; round++) {
  for (let n = 0; n < 40; n++) {
    const s = next();
    texts[below(40)] = s.length > 100_000 ? part(s) : s;
    if ((disturb(), !below(4))) read(any());
  }
  await new Promise(resolve => setImmediate(resolve));
  console.log(hash);
}
for (const s of [...texts, ...Object.keys(names), litter]) read(s);
console.log(hash);
