// Compiles each line of a file while the methods of the built-ins are replaced, and prints those that get called.
import { readFileSync } from "node:fs";

const texts = readFileSync(process.argv[2], "utf8").split("\n");
texts.push("var a, b, c, d, e, f, g, h, i, j; if (a) Response.other = j");
const { apply } = Reflect;
let [isWatching, called] = [false, ""];
function note(name) {
  if (!isWatching) return;
  isWatching = false;
  if (!called.includes(name)) called += ` ${name}`;
  isWatching = true;
}
for (const C of [String, Array, Map, Set, Object, Number, Function])
  for (const o of [C, C.prototype])
    for (const [key, { value, writable }] of Object.entries(Object.getOwnPropertyDescriptors(o)))
      if (writable && typeof value === "function" && key !== "constructor")
        try {
          o[key] = function (...given) {
            note(`${C.name}.${key}`);
            return apply(value, this, given);
          };
        } catch {
          // An open program takes some of them for constants.
        }
Object.defineProperty(globalThis, "Response", { get: () => note("Response") });

isWatching = true;
for (let n = 0; n < texts.length; n++) Function("log", "other", texts[n]);
isWatching = false;
console.log(called);
