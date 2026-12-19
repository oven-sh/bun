// Where a CommonJS file leads back to its importer, such files run before the graph takes the names of the library.
// The output is stored because that order is a race in `bun run` (see cjs-order.test.ts).
import "./patch.cjs";
import { describe } from "./reader.mjs";
import "./cycle.mjs";
console.log(describe());

/* Output:
number
*/
