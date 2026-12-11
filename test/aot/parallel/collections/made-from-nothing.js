// A Map or a Set is made from null and from an empty list, whose own iterator still decides what it holds.
const sources = JSON.parse("[[], null]").concat(undefined);
sources.push(Object.assign([], { [Symbol.iterator]: () => [[1, 2]].values() }));
for (const source of sources) console.log(JSON.stringify([[...new Map(source).set(3, 4)], [...new Set(source).add(3)]]));
