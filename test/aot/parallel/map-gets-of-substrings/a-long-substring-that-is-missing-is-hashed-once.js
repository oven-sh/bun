// A substring that is too long to keep its hash is resolved by its first miss.
// COUNT: operation:operationAOTMapHas <= 1000
const text = Array.from({ length: 2000 }, (_, i) => i).join();
const keys = Array.from({ length: 100 }, (_, i) => text.slice(i * 64, i * 64 + 64));
const set = new Set(Array.from({ length: 99 }, (_, i) => "key" + i));
let found = 0;
for (let turn = 0; turn < 100; turn++) for (const key of keys) if (set.has(key)) found++;
console.log(found);
