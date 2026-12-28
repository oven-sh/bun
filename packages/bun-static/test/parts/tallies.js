// A plain object that serves as a table gives a built-in for some words.
const words = Object.getOwnPropertyNames(Object.prototype)
  .filter(word => word !== "__proto__")
  .sort();
function count(text) {
  const table = {};
  for (const word of text.split(" ")) {
    const entry = (table[word] ??= {});
    entry.n = (entry.n ?? 0) + 1;
    entry.last = { word };
    entry.mark = o => (o.x = "marked");
  }
  return table;
}
function read(x) {
  const o = { x };
  o.hasOwnProperty.mark?.(o);
  return [o.x + 1, o.toString.n, o.valueOf.last?.word, o.constructor.n].join();
}
setTimeout(() => {
  console.log(read(1));
  const table = count(["a", ...words, "a", ...words].join(" "));
  let last;
  for (let n = 0; n < 2000; n++) last = read(n);
  console.log(Object.keys(table), last, words.map(word => table[word].n).join());
  for (const word of words) for (const key of Object.keys(table[word])) delete table[word][key];
  console.log(read(1));
});
export {};
