import * as fs from "node:fs";

function count(object) {
  let found = 0;
  for (const name in object) if (name) found++;
  return found;
}
console.log(count({ a: 1, b: 2 }), count(fs) > 50);
