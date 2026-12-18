class Table extends Map {}
const table = process.argv.length && new Table();
for (let o = table; o !== Object.prototype; o = Object.getPrototypeOf(o))
  for (const key of Object.getOwnPropertyNames(o))
    if (key !== "constructor" && typeof table[key] === "function") table[key] = table[key].bind(table);
const { set, get } = table;
set(1, 2);
console.log(get(1));
