// What works for a cell with pages of its own has to work for one in a span.
import { peak } from "./peak.mjs";

const letters = Buffer.alloc(4e4, "abc");
const textOf = n => letters.toString("latin1", 0, 8200 + ((n * 7919) % 20000));
const kept = [];
function startSpans() {
  for (let n = 0; n < 2000; n++) kept.push(textOf(n));
}

// Only the sum is exact.
const cpuTime = ({ user, system } = process.cpuUsage()) => user + system;
function timeOfAppends() {
  const notes = [{ text: "" }, { text: "" }];
  let [least, sum] = [Infinity, 0];
  for (let round = 0; round < 20; round++) {
    const start = cpuTime();
    for (let n = 0; n < 200; n++) {
      const note = notes[n % 2];
      note.text = "";
      for (let k = 0; k < 4000; k++) ((note.text += "abcdefg" + (k % 7)), (sum += note.text.charCodeAt(k)));
      if (kept.length) kept[((round * 200 + n) * 31) % 1993] = textOf(round + n);
    }
    if (round >= 10) least = Math.min(least, cpuTime() - start);
  }
  return sum && least;
}
function appends() {
  const before = timeOfAppends();
  return (startSpans(), timeOfAppends() / before);
}
function blanks() {
  const buffers = (startSpans(), []);
  for (let n = 0; n < 2e4; n++) buffers.push(new Uint8Array(26000 + (n % 9)));
  return buffers.every((bytes, n) => n % 99 || !bytes.some(Boolean)) ? peak() : NaN;
}
function names() {
  const table = (startSpans(), {});
  for (let n = 0; n < 2e4; n++) (letters.write("name " + n), (table[textOf(n).slice(0, 40)] = n));
  return Object.keys(table).every(name => parseInt(name.slice(5)) === table[name]) ? peak() : NaN;
}
/** Each has cells of another size, and leaves a few. */
function waves() {
  for (let size = 4200; size < 8000; size += 512) {
    const texts = [];
    for (let n = 0; n < 8e7 / size; n++) texts.push(letters.toString("latin1", 0, size));
    for (let n = 0; n < texts.length; n += 15) kept.push(texts[n]);
    texts.fill("");
  }
  return kept.every(text => text === letters.toString("latin1", 0, text.length)) ? peak() : NaN;
}
/** Below a past peak, collections are far apart. The first that finds many such cells has to start the spans. */
function trough() {
  const add = (count, size) => {
    for (let n = 0; n < count; n++) kept.push(letters.toString("latin1", 0, size));
  };
  const discard = count => {
    for (let n = 0; n < count; n++) (add(1, 1000), kept.pop());
  };
  (add(1e5, 1000), (kept.length = 0), discard(2e4));
  (add(4000, 4100), discard(75000), add(26000, 4100));
  return peak();
}
const name = process.argv[2];
function measure() {
  if (name === "trough") return trough();
  return name === "appends" ? appends() : name === "blanks" ? blanks() : name === "names" ? names() : waves();
}
const result = measure();
console.log(result, kept[name.length].length);
