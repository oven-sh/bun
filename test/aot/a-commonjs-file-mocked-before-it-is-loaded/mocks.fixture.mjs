import { mock, test } from "bun:test";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const say = (label, act) => {
  let said;
  try {
    said = act();
  } catch (error) {
    said =
      "THROWS " +
      error.constructor.name +
      " " +
      String(error.message)
        .replace(/'\/[^']*\//g, "'")
        .slice(0, 70);
  }
  console.log(label, "|", said);
};
const sayLater = async (label, act) => {
  let said;
  try {
    said = await act();
  } catch (error) {
    said =
      "THROWS " +
      error.constructor.name +
      " " +
      String(error.message)
        .replace(/'\/[^']*\//g, "'")
        .slice(0, 70);
  }
  console.log(label, "|", said);
};
const keys = object => Reflect.ownKeys(object).map(String).join();
const made = { c: () => "fake" };
mock.module("./a.cjs", () => made);
const late = await import("./a.cjs");
const got = require("./a.cjs");
say("01 keys of the namespace", () => keys(late));
say("02 default", () => ["default" in late, typeof late.default, late.default === made].join());
say("03 require is the mock's object", () => got === made);
say("04 require is the namespace", () => got === late);
say("05 keys of what require answers", () => keys(got));
say(
  "06 its class",
  () =>
    Object.prototype.toString.call(got) +
    " " +
    (Object.getPrototypeOf(got) === null
      ? "no prototype"
      : Object.getPrototypeOf(got) === Object.prototype
        ? "Object.prototype"
        : "another"),
);
say("07 the same function", () => [got.c === made.c, late.c === made.c].join());
say("08 require twice", () => require("./a.cjs") === got);
say("09 a store on what require answers", () => {
  "use strict";
  got.added = 1;
  return [got.added, late.added, made.added].join();
});
say("10 a store on the mock's object is seen", () => {
  made.later = 2;
  made.c = () => "changed";
  return [got.later, late.later, got.c(), late.c()].join();
});
say("11 spread", () => Object.keys({ ...late }).join() + " | " + Object.keys({ ...got }).join());
say("12 in require.cache", () => {
  const entry = require.cache[require.resolve("./a.cjs")];
  return entry ? typeof entry.exports + " " + (entry.exports === got) + " " + (entry.exports === made) : String(entry);
});
await sayLater("13 a default import later", async () => (await import("./user-default.mjs")).seen());
await sayLater("14 a named import later", async () => (await import("./user-named.mjs")).seen());
await sayLater("15 an import of a name left out", async () => (await import("./user-missing.mjs")).seen());
await sayLater("16 a namespace import later", async () => (await import("./user-star.mjs")).seen());
say("17 a CommonJS file requires it", () => require("./user-require.cjs").seen());
const withDefault = { default: "the mock's default", c: () => "fake b" };
mock.module("./b.cjs", () => withDefault);
const b = await import("./b.cjs");
say("18 a mock with a default: keys", () => keys(b) + " | " + String(b.default));
say("19 a mock with a default: require", () => {
  const r = require("./b.cjs");
  return [r === withDefault, r === b, typeof r, keys(r)].join(" ");
});
await sayLater("20 a mock with a default: imported later", async () => (await import("./user-default-b.mjs")).seen());
mock.module("./c.cjs", () => ({ __esModule: true, default: "d", c: 1 }));
say("21 __esModule: require", () => {
  const r = require("./c.cjs");
  return keys(r) + " " + String(r.default);
});
await sayLater("22 __esModule: import", async () => {
  const n = await import("./c.cjs");
  return keys(n) + " " + String(n.default);
});
function callable() {
  return "called";
}
callable.c = 3;
mock.module("./d.cjs", () => callable);
say("23 a function: require", () => {
  const r = require("./d.cjs");
  return typeof r + " " + keys(r);
});
await sayLater("24 a function: import", async () => {
  const n = await import("./d.cjs");
  return keys(n) + " " + typeof n.default;
});
mock.module("./e.cjs", () => ({}));
say("25 an empty object: require", () => keys(require("./e.cjs")));
await sayLater("26 an empty object: import", async () => keys(await import("./e.cjs")));
say("27 required first, no import", () => {
  mock.module("./f.cjs", () => ({ c: () => "fake f" }));
  const r = require("./f.cjs");
  return keys(r) + " " + r.c() + " " + Object.prototype.toString.call(r);
});
const real = require("./g.cjs");
mock.module("./g.cjs", () => ({ c: () => "fake g" }));
say("28 loaded before the mock: require", () => {
  const r = require("./g.cjs");
  return [r === real, keys(r), r.c(1), real.c(1)].join(" ");
});
await sayLater("29 loaded before the mock: import", async () => {
  const n = await import("./g.cjs");
  return keys(n) + " " + typeof n.default + " " + n.c(1);
});
mock.module("./h.cjs", async () => ({ c: () => "fake h" }));
await sayLater("30 an async factory: import", async () => keys(await import("./h.cjs")));
say("31 an async factory: require", () => keys(require("./h.cjs")));
test("ran", () => {});
