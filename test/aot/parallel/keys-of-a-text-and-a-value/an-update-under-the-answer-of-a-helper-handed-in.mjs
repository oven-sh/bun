const rows = JSON.parse(
  JSON.stringify(
    Array.from({ length: 48 }, (_, i) => ({
      region: ["n", "s", "e"][i % 3],
      kind: ["alpha", "beta", "gamma", "delta"][i % 4],
      place: i % 5,
      amount: i * 0.5,
    })),
  ),
);
let calls = 0;
const groupBy = (list, name) =>
  list.reduce((groups, row) => {
    (groups[name(row)] ??= []).push(row.place);
    return groups;
  }, {});
const orGroupBy = (list, name) =>
  list.reduce((groups, row) => {
    (groups[name(row)] ||= []).push(row.place);
    return groups;
  }, {});
const countBy = (list, name) => {
  const counts = {};
  list.forEach(row => {
    counts[name(row)] ??= 0;
    counts[name(row)]++;
  });
  return counts;
};
const sumBy = (list, name) => {
  const sums = Object.create(null);
  list.forEach(row => {
    sums[name(row)] = 0;
  });
  list.forEach(row => {
    sums[name(row)] += row.amount;
  });
  return sums;
};
const single = (list, name) => list.map(row => ({ [name(row)]: row.place }));
const byRegionAndKind = row => {
  calls++;
  return row.region + ":" + row.kind;
};
const byPlace = row => {
  calls++;
  return "" + row.place;
};
const byObject = row => {
  calls++;
  return {
    toString() {
      calls += 100;
      return row.region + "!" + row.place;
    },
  };
};
const bySymbol = (marks => row => {
  calls++;
  return marks[row.place % 2];
})([Symbol("even"), Symbol("odd")]);
let sum = 0;
for (let turn = 0; turn < 200; turn++)
  sum +=
    Object.keys(groupBy(rows, byRegionAndKind)).length +
    Object.keys(orGroupBy(rows, byRegionAndKind)).length +
    Object.keys(countBy(rows, byPlace)).length;
console.log(sum, calls, JSON.stringify(groupBy(rows, byRegionAndKind)));
console.log(JSON.stringify(countBy(rows, byRegionAndKind)), JSON.stringify(sumBy(rows, byRegionAndKind)));
console.log(
  JSON.stringify(countBy(rows, byPlace)),
  JSON.stringify(single(rows.slice(0, 4), byRegionAndKind)),
  JSON.stringify(single(rows.slice(0, 4), byPlace)),
);
calls = 0;
console.log(
  JSON.stringify(countBy(rows.slice(0, 6), byObject)),
  calls,
  JSON.stringify(groupBy(rows.slice(0, 6), byObject)),
  calls,
);
const marked = countBy(rows, bySymbol);
console.log(
  Object.keys(marked).length,
  Object.getOwnPropertySymbols(marked)
    .map(mark => String(mark) + marked[mark])
    .join(" "),
);
const list = rows.reduce((list, row) => {
  list[byPlace(row)] ??= row.kind;
  return list;
}, []);
console.log(Array.isArray(list), list.length, JSON.stringify(list));
