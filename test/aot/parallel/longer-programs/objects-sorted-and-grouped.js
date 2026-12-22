// A program that runs for a while: instances sorted by several keys and grouped.
class Employee {
  constructor(id) {
    this.id = id;
    this.name = "n" + ((id * 7919) % 1009);
    this.team = "team" + (id % 17);
    this.pay = ((id * 104729) % 9973) / 4;
    this.skills = new Set(["a", "b", "c", "d"].slice(id % 4));
  }
  get grade() {
    return this.pay > 2000 ? "high" : this.pay > 1000 ? "middle" : "low";
  }
}
const all = Array.from({ length: 30000 }, (_, i) => new Employee(i));
const by =
  (...keys) =>
  (a, b) => {
    for (const k of keys) {
      const d = k[0] === "-";
      const n = d ? k.slice(1) : k;
      if (a[n] < b[n]) return d ? 1 : -1;
      if (a[n] > b[n]) return d ? -1 : 1;
    }
    return 0;
  };
const sorted = all.toSorted(by("grade", "-pay", "id"));
console.log(
  sorted
    .slice(0, 5)
    .map(e => e.id + e.grade[0] + e.pay)
    .join(),
  sorted.at(-1).id,
);
const groups = Object.groupBy(all, e => e.team),
  grades = Map.groupBy(all, e => e.grade);
console.log(
  Object.keys(groups).length,
  [...grades]
    .map(([g, l]) => g + l.length)
    .sort()
    .join(),
);
const report = Object.entries(groups)
  .map(([team, list]) => ({
    team,
    n: list.length,
    pay: +list.reduce((s, e) => s + e.pay, 0).toFixed(2),
    best: list.reduce((a, b) => (b.pay > a.pay ? b : a)).name,
    skills: [...list.reduce((s, e) => s.union(e.skills), new Set())].sort().join(""),
  }))
  .sort((a, b) => b.pay - a.pay);
for (const r of report.slice(0, 3)) console.log(Object.values(r).join(" "));
let moves = 0;
for (let round = 0; round < 5; round++) {
  for (const e of all) {
    if (e.pay < 100) {
      e.pay += 50;
      moves++;
    } else if (e.id % 101 === round) e.skills.delete("d");
  }
}
console.log(
  moves,
  all.filter(e => e.skills.has("d")).length,
  all.findLastIndex(e => e.grade === "high"),
  all.map(e => e.pay).sort((a, b) => a - b)[15000],
);
