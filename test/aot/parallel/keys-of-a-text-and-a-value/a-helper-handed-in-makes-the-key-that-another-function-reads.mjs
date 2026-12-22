const rows = JSON.parse(
  JSON.stringify(
    Array.from({ length: 48 }, (_, i) => ({
      region: ["n", "s", "e"][i % 3],
      kind: ["alpha", "beta", "gamma", "delta"][i % 4],
      place: i % 5,
      note: "x".repeat(i * 7),
    })),
  ),
);
const groupBy = (list, name) =>
  list.reduce((groups, row) => {
    const key = name(row);
    (groups[key] = groups[key] || []).push(row.place);
    return groups;
  }, {});
const countBy = (list, name) => {
  const counts = {};
  list.forEach(row => {
    counts[name(row)] = (counts[name(row)] ?? 0) + 1;
  });
  return counts;
};
const has = (table, list, name) => list.filter(row => name(row) in table).length;
const drop = (table, list, name) => {
  list.forEach(row => {
    delete table[name(row)];
  });
  return Object.keys(table).length;
};
const byRegionAndKind = row => row.region + ":" + row.kind;
const byPlace = row => "" + row.place;
const byLongText = row => row.note + "|" + row.region;
const byPlaceBehindText = row => row.region + row.place;
let sum = 0;
for (let turn = 0; turn < 200; turn++)
  sum += Object.keys(groupBy(rows, byRegionAndKind)).length + Object.keys(countBy(rows, byPlaceBehindText)).length;
console.log(sum, JSON.stringify(groupBy(rows, byRegionAndKind)));
console.log(JSON.stringify(countBy(rows, byPlace)), JSON.stringify(groupBy(rows, byPlace)));
const onList = rows.reduce((list, row) => {
  list[byPlace(row)] = row.kind;
  return list;
}, []);
console.log(Array.isArray(onList), onList.length, JSON.stringify(onList));
const long = countBy(rows, byLongText);
console.log(
  Object.keys(long).length,
  Object.keys(long).reduce((all, key) => all + key.length, 0),
  long["|n"],
  long["xxxxxxx|s"],
);
const table = countBy(rows, byRegionAndKind);
console.log(
  has(table, rows, byRegionAndKind),
  has(table, rows, byPlace),
  drop(table, rows.slice(0, 5), byRegionAndKind),
);
const texts = rows.map(byRegionAndKind);
console.log(
  texts.slice(0, 5).join(" "),
  texts[0] === texts[12],
  typeof texts[0],
  texts[1].length,
  texts[2].toUpperCase(),
  byRegionAndKind({ region: 1, kind: 2 }),
  byRegionAndKind({}),
  byPlace({ place: -0 }),
  byPlace({ place: 4294967295 }),
);
