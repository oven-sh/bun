// parts
import { check, peak, zero } from "./common.js";

// The rows of a table share the names of its columns, however many texts those are from.
const texts = Array.from({ length: 20 }, (_, n) => Buffer.alloc(1e5, 97 + n + zero).toString());
const columns = texts.map(text => text.slice(1, 251));
const [rows, before] = [[], peak()];
for (let n = zero; n < 20000; n++) {
  const row = {};
  for (const column of columns) row[column] = n;
  rows.push(row);
}
check("the peak, " + (peak() - before), peak() - before < 50);
for (const [n, row] of rows.entries()) for (const column of columns) check("the value", row[column] === n);
console.log("done");
