// Each job makes 150 MB, puts that into an object of its frame, and drops it.
import { peak } from "./peak.mjs";

const [name, count] = [process.argv[2], +process.argv[3]];
function scan(range) {
  let sum = 0;
  for (let n = range.from; n < range.text.length; n += range.step) {
    if (n < 0) console.log(n, range.step, scan(range));
    sum += range.text.charCodeAt(n);
  }
  return sum;
}
function job(size) {
  const text = "ab".padEnd(1000, size).repeat(1000 * size);
  const picks = [];
  for (let n = 0; n < size; n++) picks.push(text.charCodeAt(n));
  return picks.map(x => 2 * x).filter(x => x > 1).length + scan({ text, from: 1, step: 991 });
}
let rounds = 0;
function finish(sum) {
  if (sum && ++rounds === 3) (console.log(peak()), process.exit());
}
const cases = {
  interval: () => setInterval(() => finish(job(count)), 5),
  immediate: () => setImmediate(() => (finish(job(count)), cases.immediate())),
  calls: () => [count, count + 1, count].map(size => job(size)).forEach(finish),
};
cases[name]();
