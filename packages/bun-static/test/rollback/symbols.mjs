// The registry cannot grow while the program reads a message.
import vm from "node:vm";
import { attempt, leave, release } from "./room.mjs";

const engine = vm.runInThisContext(`/* bun:jsc */ ({
  later: Symbol("later"),
  references: [],
  named: name => Symbol.for(name),
  call(f, name) {
    const o = { name };
    this.references.push(new WeakRef(o));
    try { return f(Symbol.for(name), this.later, o, "end"); } catch (error) { return "caught " + error; }
  },
  alive() { return this.references.filter(reference => reference.deref()).length; },
})`);
const describe = (first, second, o, end) => [first.description, second.description, o.name, end].join();
const symbols = Array.from({ length: 270_000 }, () => Symbol.iterator);
let next = 0;
for (; next < 264_000; next++) symbols[next] = Symbol.for(`s${next}`);
leave(3);
attempt("fill", () => {
  for (; next < symbols.length; next++) symbols[next] = Symbol.for(`s${next}`);
});
attempt("reply", () => engine.named("first").description);
for (let n = 0; n < 4; n++) attempt("request", () => engine.call(describe, "second"));
release();
attempt("reply", () => engine.named("first") === Symbol.for("first"));
attempt("request", () => engine.call(describe, "second"));
for (let n = 0; n < 3; n++) (await Bun.sleep(1), Bun.gc(true));
console.log(engine.alive() < 3, symbols[5000].description);
