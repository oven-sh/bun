import { check } from "../src/show";
import * as shapesNs from "fake-shapes";
import * as typedNs from "fake-typed";
import fallback, { live, bump } from "fake-shapes";
import { counter, increment } from "fake-typed";
import cjs from "fake-cjs";
import * as cjsNs from "fake-cjs";
import { readBoth, bumpBoth, shapes, _ } from "../src/store";
import * as models from "../src/models";
import { created, noteCreated } from "../src/models";
const F = "15";
check(F, "live bindings", () => {
  const before = [live, counter, created];
  bump();
  increment(5);
  noteCreated();
  const mine = [live - before[0]!, counter - before[1]!, created - before[2]!];
  const [c, l] = readBoth();
  bumpBoth();
  return [
    mine,
    c === counter - 1,
    l === live - 1,
    shapesNs.live === live,
    typedNs.counter === counter,
    models.created === created,
  ];
});
check(F, "namespaces", () => [
  Object.keys(shapesNs).length,
  Object.keys(typedNs).sort().slice(0, 6),
  Object.prototype.toString.call(shapesNs),
  Object.isFrozen(shapesNs),
  Object.isSealed(shapesNs),
  Reflect.getPrototypeOf(shapesNs),
  shapes === shapesNs,
  shapesNs.default === fallback,
  "Shape" in shapesNs,
  "nope" in shapesNs,
  Object.getOwnPropertyDescriptor(shapesNs, "live"),
]);
check(F, "a namespace refuses writes", () => {
  try {
    return Reflect.set(shapesNs, "live", 5);
  } catch (e) {
    return (e as Error).name;
  }
});
check(F, "an import refuses writes through the namespace, a computed read works", () =>
  ["bump", "live", "Shape", "kinds"].map(k => typeof (shapesNs as any)[k]),
);
check(F, "CommonJS", () => [
  cjs === _,
  typeof cjs,
  cjs.VERSION,
  (cjsNs as any).default === cjs,
  typeof (cjsNs as any).get,
  cjs.loads,
  require("fake-cjs") === cjs,
  typeof require("fake-cjs/helper.js").isPlain,
  require("fake-cjs/helper.js").loads,
]);
check(F, "require of ES modules", () => {
  const s = require("fake-shapes"),
    t = require("fake-typed");
  return [s.Shape === shapesNs.Shape, s.default === fallback, t.Vec2 === typedNs.Vec2, s.live === live];
});
check(F, "dynamic import", async () => {
  const name = ["fake", "typed"].join("-");
  const [a, b, c, d] = await Promise.all([
    import("fake-shapes"),
    import(name),
    import("../src/models"),
    import("fake-typed/schema"),
  ]);
  return [a === shapesNs, b === typedNs, c === models, Object.keys(d).sort()];
});
check(F, "import.meta and resolution", () => [
  typeof import.meta.url,
  import.meta.path.endsWith("15-modules.test.ts"),
  import.meta.resolve("fake-shapes").endsWith("fake-shapes/index.js"),
  require.resolve("fake-cjs").endsWith("fake-cjs/index.js"),
  import.meta.main,
]);
check(F, "const enums and types leave nothing", () => [
  "Level" in typedNs,
  "Color" in typedNs,
  "Item" in typedNs,
  typedNs.Level?.High,
]);
