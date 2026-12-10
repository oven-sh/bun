import * as lib from "./lib.mjs";

const names = [];
for (const name in lib) names.push(name);
console.log(names.includes("own"), names.includes("createRequire"));
