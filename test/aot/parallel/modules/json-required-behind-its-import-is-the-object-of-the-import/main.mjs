// list.json is one level above reader.cjs, so the loader has visited it when reader.cjs runs: require() returns the object that the import has, and what reader.cjs stores in it shows in main.mjs.
import list from "./list.json";
import "./b.mjs";
console.log("main", Array.isArray(list), list === globalThis.required, JSON.stringify(list));
const again = require("./list.json");
console.log("again", again === list, import.meta.require("./list.json") === list);
