// More live symbols than there is room for behind the image, and as many that die.
const count = +process.argv[2];
const kept = Array.from({ length: count }, (_, n) => Symbol(n % 1000 ? undefined : "s" + n));
const [owners, weak] = [[], new WeakMap()];
for (let n = 0; n < 2 * count; n++) {
  const symbol = Symbol();
  // Only a key is left of it.
  if (n % 500 === 0) owners.push({ n, [symbol]: n, [Symbol.for("r" + n)]: 1 });
}
const some = kept.filter((_, n) => n % 1000 === 0);
const table = {};
some.forEach((symbol, n) => ((table[symbol] = n), weak.set(symbol, n)));
const copy = { ...table };
delete table[some.at(-1)];
const keys = owners.flatMap(owner => Object.getOwnPropertySymbols(owner));
console.log(kept.length, some.at(-1).description, some.at(-1) in table, Object.keys(copy).length, new Set(keys).size);
console.log(some.every((symbol, n) => copy[symbol] === n && weak.get(symbol) === n && typeof symbol === "symbol"));
console.log(
  owners.every((owner, n) => owner[keys[2 * n]] === owner.n),
  Symbol.keyFor(keys.at(-1)),
  JSON.stringify(owners.at(-1)),
);
const registered = Array.from({ length: 1e4 }, (_, n) => Symbol.for("k" + n));
console.log(registered.every((symbol, n) => symbol === Symbol.for("k" + n)));
