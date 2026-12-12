import * as http from "node:http";

let count = 0;
for (const name in http) if (name) count++;
console.log(count > 10);
