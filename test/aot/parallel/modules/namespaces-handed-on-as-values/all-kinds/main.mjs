// What a module namespace that is handed on as a value gives at a place that has seen it: functions, variables that change, cycles, names that are missing.
// @ts-nocheck
import * as lib from "./lib.mjs";
import * as all from "./all.mjs";
import * as a from "./cycle-a.mjs";
import * as common from "./common.cjs";
const out = [];
const say = (...x) => out.push(x.map(v => (typeof v === "function" ? "fn" : String(v))).join(" "));
const parsed = JSON.parse('{"name":"n","kind":"k"}');
const places = {
  name: (o, e) => o.name(e),
  arrow: (o, e) => o.arrow(e),
  alias: (o, e) => o.alias(e),
  step: o => o.step(),
  count: o => o.count,
  twice: o => o.twice,
  late: o => o.late,
  list: o => o.list.length,
  number: o => o.number + 1,
  hoisted: o => (typeof o.hoisted === "function" ? o.hoisted() : o.hoisted),
  none: o => o.none,
  missing: o => o.missing,
  kind: o => o.Kind?.of(),
  default: o => o.default?.(),
  has: o => ["name" in o, "late" in o, "missing" in o],
  replaced: o => o.replaced,
  inner: o => o.inner?.name({ name: "in" }),
  own: o => o.own?.(),
  value: o => o.value,
};
const holders = [
  { adapter: lib },
  { adapter: all },
  { adapter: a },
  { adapter: common },
  {
    adapter: { name: e => "plain " + e.name, count: -1, arrow: () => "pa", alias: () => "al", step: () => 0, list: [] },
  },
];
const round = which => {
  for (const key of Object.keys(places)) {
    for (const i of which) {
      let last;
      for (let n = 0; n < 40; n++) {
        let got;
        try {
          got = places[key](holders[i].adapter, parsed);
        } catch (e) {
          got = e.name;
        }
        if (n === 0 || got !== last) {
          if (n < 3 || n > 37) say(key, i, n, got);
        }
        last = got;
      }
    }
  }
};
round([0]);
lib.setLate("late now");
round([0, 1]);
for (let i = 0; i < 200; i++)
  if (i % 50 === 49) {
    lib.setLate(i);
    say(places.late(lib), places.late(all), places.count(lib));
  } else {
    places.late(lib);
    lib.step();
  }
round([2, 3, 4, 0, 1]);
common.default.change(7);
say(places.value(common), common.default.value);
for (const key of ["name", "arrow"]) {
  try {
    holders[0].adapter[key] = 1;
    say("stored");
  } catch (e) {
    say(e.name);
  }
  try {
    Object.defineProperty(holders[0].adapter, key, { value: 2 });
    say("defined");
  } catch (e) {
    say(e.name);
  }
  try {
    delete holders[0].adapter[key];
    say("deleted");
  } catch (e) {
    say(e.name);
  }
}
say(a.early);
say(a.b.look("later"));
const waits = import("./waits.mjs");
const w = await waits;
for (let i = 0; i < 50; i++)
  if (i % 25 === 0) say(w.before(), w.after(), w.state);
  else {
    w.before();
    w.after();
  }
await new Promise(f => setTimeout(f, 5));
round([0, 1]);
say(Object.keys(all).join(), Object.keys({ ...lib }).join());
console.log(out.join("\n"));
