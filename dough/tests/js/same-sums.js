// The same three texts are added up again and again, or others that take their places.
function show(name, f) {
  let h = 0;
  for (let i = 0; i < 6000; i++) for (const c of String(f(i))) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  console.log(name, h);
}
const made = (n, i) => String(n).padStart(4 + (i % 20), "x");
const around = t => "String for key " + t + " in leaf node";
const three = (a, b, c) => a + b + c;
const some = Array.from({ length: 200 }, (_, i) => made(i, i));
let tag = "";
show("for a while", i => (i % 32 === 0 && (tag = made(i, i >> 5)), around(tag)));
show("never", i => around(made(i, i)));
show("of many", i => around(some[(i * 7) % 200]));
show("in another order", i => three(some[i % 3], some[(i + 1) % 3], some[(i + 2) % 3]) + three(some[(i + 2) % 3], some[(i + 1) % 3], some[i % 3]));
show("all the same", i => three(some[i % 5], some[i % 5], some[i % 5]));
show("wide", i => around(i % 4 ? tag : "ł" + (i >> 6)) + three("Ā", some[i % 4], "ā"));
show("too long", i => three(some[19], some[39], i % 2 ? some[59] : some[1]));
show("empty", i => three(i % 2 ? "" : some[3], i % 3 ? "" : some[4], i % 5 ? "" : some[5]));
show("template", i => `String for key ${some[i % 9]} in leaf node`);
const ropes = Array.from({ length: 8 }, (_, i) => ("a".repeat(70) + i).slice(45) + "b");
show("parts", i => three("<", ropes[i % 8], ">") + (i % 100 === 99 ? ropes[i % 8].charCodeAt(3) : ""));
const table = {}, map = new Map();
show("as names", i => {
  const k = around(some[i % 11]);
  table[k] = (table[k] ?? 0) + 1;
  map.set(k, (map.get(k) ?? 0) + 2);
  return table[around(some[i % 11])] + map.get(k);
});
show("added to", i => {
  let s = around(some[i % 2]);
  for (let k = 0; k < i % 7; k++) s += some[k];
  return s + around(some[i % 2]);
});
let growing = "";
show("one grows", i => {
  growing = i % 30 === 0 ? "" : growing + "g";
  return three("(((((((((", growing, ")))))))))");
});
show("numbers", i => three("String for key ", i >> 4, " in leaf node") + three(1, 2, some[i % 3]));
show("objects", i => three("String for key ", { toString: () => some[i % 3] }, " in leaf node"));
const kept = [];
for (let i = 0; i < 40000; i++) kept[i % 5000] = { text: around(i % 32 ? tag : (tag = made(i, i))), more: [i] };
console.log(new Set(kept.map(it => it.text)).size, kept[17].text, kept[4999].text);
