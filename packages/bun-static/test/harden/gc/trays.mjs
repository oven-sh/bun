// usage: <seed> <steps>. Keeps and changes records with the same keys, which a closed program shares when memory is short.

let [seed, sum] = [+process.argv[2], 0];
const r = limit => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % limit;
function mix(text) {
  for (let n = 0; n < text.length; n++) sum = (sum * 31 + text.charCodeAt(n)) | 0;
}
const value = () => (r(3) ? "text " + r(999) : r(99) / 2);
function record() {
  const made = {};
  for (let n = r(3), end = n + 1 + r(12); n < end; n++) made["key" + n] = value();
  return made;
}
function read(o) {
  for (const key in o) mix(key + o[key]);
}

const records = Array.from({ length: 500 }, record);
for (let n = +process.argv[3]; n > 0; n--) {
  const [at, key, choice] = [r(records.length), "key" + r(16), r(8)];
  if (choice < 2) records[at] = record();
  else if (choice < 3) records[at] = { ...records[r(records.length)] };
  else if (choice < 5) records[at][key] = value();
  else if (choice < 6) delete records[at][key];
  else if (choice < 7) mix("" + records[at][key]);
  else read(records[at]);
}
records.forEach(read);
console.log(sum);
