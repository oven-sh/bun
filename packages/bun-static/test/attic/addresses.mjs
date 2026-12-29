// The runtime has the addresses of these cells, though nothing but objects that are left alone leads to them.
const recordOf = n => JSON.parse(JSON.stringify({ n, list: [n] }));
function tableOf(value) {
  const table = new WebAssembly.Table({ element: "externref", initial: 1 });
  table.grow(20, value);
  return table;
}
const turn = () => new Promise(setImmediate);
await turn();
const all = Array.from({ length: 50 }, (_, n) => ({
  heir: Object.create(recordOf(n)),
  literal: { __proto__: recordOf(n), own: [n] },
  tables: process.argv[2] ? [tableOf(recordOf(n))] : [],
}));
for (let round = 0; round < 3; round++) {
  for (let n = 0; n < 300; n++) await turn();
  console.log(JSON.stringify(all.map(o => [o, o.heir.list, o.literal.list, o.tables[0]?.get(20)])));
}
