// Numbers in JSON whose text has 16 bits for each character.
import { log } from "./common.js";

const numbers = `-0 -0.0 -1 0.1 1e3 1E+3 1e-3 5e-324 2e-324 1e-400 -1e-400 1e400 -1e400 1.7976931348623159e308 9007199254740993 0e999999999999
  0.${"0".repeat(400)}1e400 ${"123456789".repeat(40)} 1.${"0".repeat(15)}11102230246251565404236316680908203125${"0".repeat(900)}1
  - 1. .5 1e 1e+ 01 -01 +1 1.5x 1.5\u0131 1e\u0131 -Infinity`;
for (const text of numbers.split(/\s+/)) {
  try {
    const [, x] = JSON.parse(`["\u2603${process.pid}", ${text}]`);
    log(`${x}`, Object.is(x, -0));
  } catch (error) {
    log(error.name);
  }
}
