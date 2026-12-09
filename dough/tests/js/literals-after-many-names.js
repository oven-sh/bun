// A literal that begins with one of many names, and then with a new one
const names = ["y", "z"], at = (o, k) => o[k];
const make = (k, r) => ({ [k]: 1, "-0": 5, y: r, z: r });
let bad = 0;
for (let r = 0; r < 30000; r++) {
  const it = make("k" + (r % 9), r);
  if (at(it, names[r & 1]) !== r || !(names[r & 1] in it)) bad++;
}
for (let r = 0; r < 300; r++) {
  const it = make("new" + r, r);
  if (at(it, names[0]) !== r || at(it, names[1]) !== r || !(names[r & 1] in it)) bad++;
}
console.log(bad);
