import { peak } from "./peak.mjs";

// The engine makes these, unless the program is in parts.
function record(size, keyAt, rest = '"z":1') {
  const pieces = [];
  for (let from = 0; from < size * process.argv[3]; from += 100)
    pieces.push(Array.from({ length: 100 }, (_, n) => `"${keyAt(from + n)}":${n % 7},`).join(""));
  return Bun.JSONL.parse(`{${pieces.splice(0).join("")}${rest}}`)[0];
}
function summary(x) {
  let hash = 0;
  for (const c of JSON.stringify(x)) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return hash;
}
function order() {
  const found = [];
  const rest = '"b":[1],"-1":2,"4294967295":3,"4294967294":4,"1073741824":5,"1073741823":6,"01":7,"5":8,"a":"x"';
  for (const keyAt of [n => n, n => n + (n >> 2), n => 6000 - n, n => n * 10007, n => (n < 4500 ? n : 9e8 - n)]) {
    const o = record(7e4, keyAt, rest);
    const [names, { 1: first, a, ...others }] = [[], o];
    for (const key in o) names.push(key);
    const lists = [Object.keys(o), Object.values(o), Object.entries(o)];
    found.push(summary([o, names, first, a, others, lists, { ...o }, Object.assign({ 3: 0, c: 0 }, o)]));
  }
  return found.join();
}
console.log(process.argv[2] === "order" ? order() : `${{ ...record(3e6, n => n) }.z}`, peak());
