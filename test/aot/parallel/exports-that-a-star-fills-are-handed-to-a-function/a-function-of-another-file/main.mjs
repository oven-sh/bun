import lib from "./lib.cjs";
import registry from "./registry.cjs";
console.log(lib());
console.log(registry.list().join("; "));
