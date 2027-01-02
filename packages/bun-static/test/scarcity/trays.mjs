import { peak } from "./peak.mjs";

// Records whose keys the program does not know.
const [name, scale] = [process.argv[2], +process.argv[3]];
let [seed, sum] = [+(process.argv[4] ?? 1), 0];
const below = count => (seed = (seed * 48271) % 2147483647) % count;
function note(text) {
  for (let i = 0; i < text.length; i++) sum = (sum * 31 + text.charCodeAt(i)) | 0;
}
const KEYS = "id,title,7,0,-1,größe,名前,,length,k1,k2,k3,k4,k5,k6,k7,k8,k9,k10,k11".split(",");
const anyKey = () => (below(30) ? KEYS[below(1 + below(KEYS.length))] : "rare" + below(500));
const anyValue = () =>
  [below(99), below(99) / 7, "text" + below(999), null, [below(9)], { inner: "v" + seed }][below(6)];
function anyRecord() {
  const record = {};
  for (let n = below(3), end = n + below(below(40) ? 14 : 140); n < end; n++) record[KEYS[n] ?? "c" + n] = anyValue();
  return record;
}
function change(all, kind, a, b) {
  const [record, key] = [all[a], anyKey()];
  if (kind < 3) all[a] = anyRecord();
  else if (kind === 3) all[a] = JSON.parse(JSON.stringify(all[b]));
  else if (kind === 4) record[key] = anyValue();
  else if (kind === 5) delete record[key];
  else if (kind === 6) all[a] = { ...all[b], [key]: anyValue() };
  else if (kind === 7) Object.isExtensible(record) && Object.assign(record, all[b]);
  else if (kind === 8) all[a] = Object.fromEntries(Object.entries(all[b]));
  else if (kind === 9) record.title = anyValue();
  else if (kind === 10) delete record.id;
  else if (kind === 11) for (const k in record) below(5) ? note(k + typeof record[k]) : delete record[anyKey()];
  else if (kind === 12) for (const k of Object.keys(record)) record[k] = all[b][k] ?? k;
  else if (kind === 13) all[a] = (({ id, [key]: other, ...rest }) => rest)(all[b]);
  else if (kind === 14) all[a] = { ...all[b], ...record };
  else if (kind === 15) below(2) ? Object.freeze(record) : Object.seal(record);
  else if (kind === 16) all[a] = JSON.parse(JSON.stringify(all[b]), (k, x) => (k && k === key ? undefined : x));
  else
    note(JSON.stringify([key in record, Object.hasOwn(record, key), record[key], record[7], record.title, record.k9]));
}

if (name === "changes") {
  const all = Array.from({ length: 200 }, anyRecord);
  for (let step = 0; step < 2e4 + 2e5 * scale; step++) {
    try {
      change(all, below(20), below(200), below(200));
    } catch {
      sum++;
    }
    if (!below(4)) note(JSON.stringify(below(2) ? all[below(200)] : Object.values(all[below(200)])));
  }
}
if (name === "columns") {
  const all = [];
  for (let n = 0; n < 2.5e6 * scale; n++) {
    const record = {};
    for (let k = 9; k < 15; k++) record[KEYS[k]] = n + k;
    all.push(record);
  }
  for (let n = 0; n < all.length; n += 997) note(JSON.stringify(all[n]));
}
// Each kind has to get its shapes, whatever the others ask for in between.
if (name === "kinds") {
  const textOf = kind =>
    "{" +
    KEYS.slice(9, 15)
      .map(key => '"' + key + "_" + kind + '":1')
      .join() +
    "}";
  const page = "[" + Array.from({ length: 40 }, (_, kind) => textOf(kind)).join() + "]";
  const all = Array.from({ length: 5e4 * scale }, () => JSON.parse(page));
  for (let n = 0; n < all.length; n += 997) note(JSON.stringify(all[n]));
}
// The names of a match are in its side table if the program lists them.
if (name === "listed") {
  const all = [..."ab".repeat(2e3 + 1e6 * scale).matchAll(/\w/g)];
  for (let n = 0; n < all.length; n += 1 + ((997 * scale) | 0)) {
    const match = all[n];
    for (let k = 0; k < 3; k++) {
      const [kind, at] = [below(7), [1, -1, 0.5, 9, 3e6][below(5)]];
      if (kind === 0) match[at] = "x" + n;
      else if (kind === 1) match.title = "y" + n;
      else if (kind === 2) delete match.groups;
      else if (kind === 3) match.length = [0, 2, 4e6][below(3)];
      else note(match[at] + ":" + match.index + match.title + match.input.length);
    }
    note(Object.keys(match).join());
    match.length = 0;
  }
}
if (name === "escaped") {
  const text = ("<".repeat(1e5 + 2e7 * scale) + "x".repeat(2000)).repeat(4).replaceAll("<", "&lt;");
  for (let n = text.length - 9; n > 0; n -= 99991) note(text.slice(n, n + 9));
}
console.log(sum, peak());
