import { types } from "node:util";
import { runInNewContext, runInThisContext } from "node:vm";

// The engine calls the program's functions, with any receiver and any number of arguments.
function show(...args) {
  return [typeof this, String(this), args.length, args.at(-1)].join();
}
const error = new Error("thrown");
function fail() {
  throw error;
}
for (const run of [runInThisContext, runInNewContext]) {
  const call = run("(f, receiver, length) => Reflect.apply(f, receiver, Array.from({ length }, (_, n) => n))");
  for (const receiver of [undefined, null, 1, "a", {}])
    for (const count of [0, 1, 2, 3, 5000]) console.log(call(show, receiver, count));
  console.log(run("f => (() => f(1) + f.bind(2, 3)(4) + typeof new f() + f.name)()")(show));
  console.log(run("f => { try { f() } catch (error) { return error } }")(fail) === error);
  console.log(types.isProxy(show), run("f => f")(show) === show);
}
