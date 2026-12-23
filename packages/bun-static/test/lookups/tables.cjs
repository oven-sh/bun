const { below, pick, note, report, copyOf } = require("./common.cjs");

const objects = Array.from({ length: 700 }, (_, n) => ({ toString: () => "object " + n }));
const symbols = objects.map((_, n) => Symbol(n));
const kinds = [
  n => n,
  n => n / 4,
  n => objects[n],
  n => symbols[n],
  n => BigInt(n) ** 9n,
  n => copyOf("k" + n),
  n => copyOf("π" + n),
  n => copyOf("a text that is not so short " + n + " at all"),
  n => "long ".repeat(60) + n + "text ".repeat(60),
  n => [undefined, null, true, false, NaN, 0, -0, "", "name", copyOf("name"), "x"][n % 11],
];
for (let round = 0; round < 600; round++) {
  const Table = pick([Map, Set, Map, Set, WeakMap, WeakSet]);
  const [table, range] = [new Table(), pick([4, 6, 9, 20, 100, 700])];
  const used = table.keys ? [pick(kinds), pick(kinds)].slice(below(2)) : [kinds[2], pick([kinds[2], kinds[3]])];
  const [deletes, cursors] = [pick([0, 1, 4]), []];
  for (let n = 0; n < 12 * range; n++) {
    const [key, way] = [pick(used)(below(range)), below(12)];
    if (way < deletes || n > 10 * range) note(table.delete(key));
    else if (way < 8) note((table.set ? table.set(key, [n]) : table.add(key)) === table);
    else if (way < 11 || !table.keys) note(table.has(key), table.get?.(key), table.size);
    else note((cursors[below(4)] ??= table.keys()).next().value);
  }
  if (table.keys) note(...new Table(table).keys());
  if (round % 50 === 49) report();
}
