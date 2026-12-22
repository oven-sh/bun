import { check } from "../src/show";
import {
  Gauge,
  setLevel,
  levelOf,
  rank,
  sameLevel,
  fill,
  levels,
  current,
  setCurrent,
  defaultsOfGauge,
  makeRecord,
  Flag,
  type Level,
} from "fake-typed/slots";
import * as slots from "fake-typed/slots";
import { readKey, writeKey, builtKey, keysOf } from "fake-shapes";
const F = "42";
class Meter extends Gauge {
  unit: "c" | "f" = "c";
  override level: Level = "mid";
  flip() {
    return (this.unit = this.unit === "c" ? "f" : "c");
  }
}
const built = (a: string, b: string) => builtKey(a, b) as Level;
check(F, "texts of a few kinds, written here, read there", () => {
  const g = new Gauge();
  const out: unknown[] = [g.summary()];
  g.level = "high";
  out.push(g.isHigh(), levelOf(g), rank(g.level));
  g.level = built("m", "id");
  out.push(
    g.level,
    g.raise(),
    g.isHigh(),
    rank(g.level),
    sameLevel(g.level, "high"),
    sameLevel(g.level, built("hi", "gh")),
  );
  g.mode = "on";
  g.inner.level = "low";
  g.inner = { level: "high", n: 2 };
  out.push(g.summary());
  return out;
});
check(F, "written there, read here", () => {
  const g = new Gauge();
  const out: unknown[] = [];
  for (const l of levels) {
    setLevel(g, l);
    out.push([g.level, g.level === l, g.level === "mid", readKey(g, "level"), (g as any)[builtKey("le", "vel")]]);
  }
  for (const l of ["low", "mid", "high"] as Level[]) out.push([setLevel(g, l), g.level === l, rank(g.level)]);
  return out;
});
check(F, "by name, by the package's untyped code", () => {
  const g = new Gauge();
  writeKey(g, "level", "high");
  const a = [g.level, g.isHigh()];
  writeKey(g, "level", builtKey("l", "ow"));
  const b = [g.level, g.raise()];
  writeKey(g, "level", "not a level");
  const c = [
    g.level as string,
    g.isHigh(),
    g.raise(),
    (() => {
      try {
        return rank("nope" as Level);
      } catch (e) {
        return (e as Error).name;
      }
    })(),
  ];
  writeKey(g, "count", "text");
  writeKey(g, "ratio", 3);
  writeKey(g, "on", 1);
  writeKey(g, "big", 5);
  return [a, b, c, g.summary(), keysOf(g)];
});
check(F, "numbers, nulls, either", () => {
  const out: string[] = [];
  const g = new Gauge();
  for (let n = 0; n < 9; n++) out.push(fill(g, n).summary());
  g.count = 2 ** 31;
  g.ratio = -0;
  g.maybe = NaN;
  g.either = 1.5;
  g.flag = Flag.A | Flag.B;
  out.push(g.summary(), String(Object.is(g.ratio, -0)), String(g.count + 1));
  return out;
});
check(F, "a subclass here", () => {
  const m = new Meter();
  return [
    m.summary(),
    m.level,
    m.raise(),
    m.flip(),
    m.unit,
    setLevel(m, "low"),
    levelOf(m),
    fill(m, 4).summary(),
    keysOf(m),
    JSON.stringify(m, (k, v) => (typeof v === "bigint" ? String(v) : v)).length,
  ];
});
check(F, "records and module variables", () => {
  const a = current;
  setCurrent("high");
  const b = [current, slots.current, current === "high", rank(current)];
  setCurrent("mid");
  const r = [0, 1, 2, 3].map(makeRecord);
  return [
    a,
    b,
    r,
    r.map(x => rank(x.level)),
    r.map(levelOf),
    levelOf({ level: "mid" }),
    levelOf({ level: built("lo", "w") }),
    defaultsOfGauge,
    { ...defaultsOfGauge, level: "low" as Level },
    rank(defaultsOfGauge.level),
  ];
});
check(F, "many gauges at one place", () => {
  let s = 0;
  const all: Gauge[] = [];
  for (let i = 0; i < 400; i++) {
    const g = i % 2 ? new Gauge() : new Meter();
    g.level = levels[i % 3]!;
    fill(g, i);
    all.push(g);
  }
  for (const g of all)
    s += rank(g.level) + rank(g.inner.level) + g.count + (g.isHigh() ? 1 : 0) + (g.note?.length ?? 0);
  return s;
});
