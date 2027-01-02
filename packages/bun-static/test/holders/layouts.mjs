// Objects of the heap that lead to the image in each way that there is.

const BYTES = Uint8Array.from({ length: 64 }, (_, n) => n);
const KEYS = ["first", "second", "third"];
const LONG = "a text that is too long to be copied ".repeat(4000);
// These can die.
const state = { base: { inherited: 1 }, list: [{ id: -1 }, { id: -2 }] };
const kept = { views: [], tables: [], dictionaries: [], heirs: [], lists: [], ropes: [], closures: [] };

function add(n) {
  const at = n % 16;
  kept.views[at] = BYTES.subarray(at, at + 8);
  const table = (kept.tables[at] = {});
  for (const key of KEYS) table[key] = state.list[n % 2];
  const dictionary = (kept.dictionaries[at] = JSON.parse(`{ "id": ${n}, "other": 2 }`));
  for (let k = 0; k < 100; k++) dictionary[`key ${k + n}`] = k;
  delete dictionary.other;
  kept.heirs[at] = Object.create(state.base);
  kept.lists[at] = [...state.list, { id: n }];
  kept.ropes[at] = LONG + n;
  kept.closures[at] = () => table.first.id + n;
  if (n === 100) [state.base, state.list] = [{ inherited: 2 }, [{ id: -3 }, { id: -4 }]];
}
for (let n = 0; n < 100 * process.argv.length; n++) add(n);
console.log(kept.views.join(), kept.ropes.join().length);
console.log(kept.heirs.map(heir => heir.inherited).join(), kept.closures.map(f => f()).join());
console.log(JSON.stringify([kept.tables, kept.dictionaries, kept.lists]));
