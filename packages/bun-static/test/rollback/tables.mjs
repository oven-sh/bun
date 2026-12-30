// The tables of exposed objects cannot grow.
import vm from "node:vm";
import { attempt, leave, release } from "./room.mjs";

const engine = vm.runInThisContext(`/* bun:jsc */ ({
  kept: [],
  keep(o) { this.kept.push(o); },
  same: x => x,
  count: (...all) => all.length,
  read: (o, key) => typeof o[key],
  call(f, x) { try { return typeof f(x); } catch (error) { return "caught " + error; } },
  nest: (f, depth) => "(" + f(depth) + ")",
})`);
const objects = Array.from({ length: 270_000 }, (_, n) => ({ n }));
const parent = { child: {}, n: 1 };
const make = () => ({});
const fail = () => {
  throw new Error("new");
};
function nest(depth) {
  if (!depth) return {};
  try {
    return engine.nest(nest, depth - 1);
  } catch (error) {
    return `${error.message ?? error} at ${engine.same(depth)}`;
  }
}
for (const o of [parent, make, fail, nest]) engine.keep(o);

let next = 0;
while (next < 260_000) engine.keep(objects[next++]);
leave(3);
attempt("fill", () => {
  for (; next < objects.length; next++) engine.keep(objects[next]);
});
attempt("next call", () => engine.count(1, 2));
attempt("argument", () => engine.count(1, parent, {}, 2));
attempt("next call", () => engine.count(parent));
attempt("store", () => (engine.stored = {}));
attempt("next call", () => "stored" in engine);
attempt("result", () => engine.call(make));
attempt("exception", () => engine.call(fail));
attempt("property", () => engine.read(parent, "child"));
attempt("next property", () => engine.read(parent, "n"));
attempt("nested", () => nest(3));

// On the way, only one of the two tables has room.
attempt("identity", () => {
  for (; ; release(1))
    try {
      return engine.same(objects[next]) === objects[next];
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
});
release();
attempt("result", () => engine.call(make));
attempt("exception", () => engine.call(fail));
attempt("kept", () => engine.kept.length === next + 4 && engine.kept[next + 3] === objects[next - 1]);
