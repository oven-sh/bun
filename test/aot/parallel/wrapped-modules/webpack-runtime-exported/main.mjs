// Another file uses the function that evaluates the bodies of a bundle, the table of the bodies, or the cache.
import { cache } from "./cache.mjs";
import { load } from "./clause.mjs";
import loadByDefault from "./default.mjs";
import { modules } from "./table.mjs";

console.log(load(1).next(), load(2).name);
console.log(loadByDefault(1).next(), loadByDefault(2).name);
console.log(Object.keys(modules), Object.keys(cache));
