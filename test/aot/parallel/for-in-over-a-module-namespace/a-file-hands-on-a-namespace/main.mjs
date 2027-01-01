import { dns } from "./lib.mjs";

let count = 0;
for (const name in dns) if (name) count++;
console.log(count > 10);
