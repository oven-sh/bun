// Arguments that are left out, where copies have been made for all of them
function pick(from, name, least, most, otherwise) {
  const value = from[name];
  if (value === undefined) return otherwise;
  return Math.min(Math.max(value, least), most);
}
function both(from) {
  return [pick(from, "a", 1, 21, 1), pick(from, "b", 0, 100), pick(from, "c", 0, 100), pick(from, "d", 1, 5000, 1)];
}
let all = "";
for (let i = 0; i < 400; i++) all += JSON.stringify(both([{}, { b: i }, { c: i }, { e: false }][i & 3]));
console.log(all.length, all.slice(-90));
for (let i = 0; i < 60; i++) console.log((i * 1234.5678).toLocaleString("en-US", [undefined, { minimumFractionDigits: i % 6 }, { useGrouping: false }][i % 3]));
