// A time limit stops built-ins that only call themselves or each other.
import { inspect } from "node:util";
import { runInNewContext } from "node:vm";

const nested = (wrap, inner) =>
  Array(40)
    .fill()
    .reduce(x => wrap(x), inner);
const list = Array(3e5).fill(1);
for (const loop of [
  () => nested(x => [x, x], []).join(""),
  () =>
    JSON.stringify(
      nested(a => ({ a, b: a }), 1),
      (key, x) => x,
    ),
  () =>
    inspect(
      nested(a => ({ a, b: a }), 1),
      { depth: null },
    ),
  () => Reflect.ownKeys(nested(x => new Proxy(x, Reflect), {})),
  () => nested(x => new Proxy(x, new Proxy(x, {})), {}).a,
  () => list.forEach(list.includes.bind(list, 2, 0)),
  () => list.map(list.forEach.bind(list, Boolean)),
])
  try {
    runInNewContext("loop()", { loop }, { timeout: 20 });
  } catch (error) {
    console.log(error.code, inspect([[1], { a: [2, [3]].join() }]));
  }
