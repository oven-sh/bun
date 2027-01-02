// Arguments that the engine keeps or calls, of functions that mostly just read theirs.
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";

const isWild = process.argv[3] === "wild";
for (const text of isWild ? ["a%41", "a%2fb", "//host/a", "http://host/a"] : ["a"])
  try {
    console.log(fileURLToPath(new URL(text, "file:///base/")));
  } catch (error) {
    console.log(error.code, error.message, JSON.stringify(error.input));
  }

if (isWild) {
  console.log(inspect({ a: 1, c: [2], b: 3 }, { sorted: (a, b) => (a < b ? 1 : -1) }));
  console.log(inspect({ a: 1, b: "s" }, { stylize: (text, style) => `<${style} ${text}>` }));
}
