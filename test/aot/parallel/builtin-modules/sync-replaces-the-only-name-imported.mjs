import fs, { existsSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
fs.existsSync = () => "replaced";
syncBuiltinESMExports();
console.log(existsSync("/"));
