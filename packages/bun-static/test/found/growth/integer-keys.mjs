// default, open
const one = process.argv.length - 1;
function check(count, step, disturb) {
  const record = {};
  const keyAt = n => 7 + n * step + (step > 1 && n % 5 === 0 ? 1 : 0);
  for (let n = 0; n < count; n++) record[keyAt(n)] = (record[keyAt(n)] ?? 0) + n;
  const gone = disturb ? [0, count >> 1, count - 1][disturb - 1] : -1;
  if (disturb) delete record[keyAt(gone)];
  for (let n = 0; n < count; n += 1 + (count >> 14)) {
    if (record[keyAt(n)] !== (n === gone ? undefined : n)) return console.log("another value", count, n);
    if (step > 1 && record[9 + n * step] !== undefined) return console.log("another key", count, n);
  }
  if ([3, -1, keyAt(count), "x" + one].some(key => key in record)) console.log("a key outside", count);
  if (count < 1e6 && ((record[3 * one] = 3), record[3] + record[keyAt(1)]) !== 4) console.log("lost", count);
}
check(7e7 * one, 1, 0);
check(18e6, 3, 0);
for (const step of [1, 3]) for (let disturb = 0; disturb < 4; disturb++) check(12000, step, disturb);
console.log("done");
