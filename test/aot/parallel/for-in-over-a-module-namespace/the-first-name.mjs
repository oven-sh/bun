import * as util from "node:util";

let first;
for (const name in util) {
  first = name;
  break;
}
console.log(typeof first);
