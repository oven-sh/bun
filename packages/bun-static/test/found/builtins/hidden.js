// An error lists its stack and its place among the hidden properties, though the program names neither.
import { format, inspect } from "node:util";

class Refusal extends Error {
  name = "Refusal";
  code = process.argv.length;
}
function fail(text) {
  return new TypeError(text);
}
for (const error of [fail("a"), new Refusal("b"), new Error("c", { cause: fail("d") }), [fail("")]])
  for (const text of [format("%o", error), inspect(error, true), inspect(error)])
    console.log((text.match(/\[(line|column)\]: \d+|\[stack\]: '\w+|\[?\w+\]?: /g) ?? []).join());
