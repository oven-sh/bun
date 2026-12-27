globalThis.loadModule = () => require("./module.mjs");
require("./plain.cjs");
import("./plain.cjs").then(namespace => console.log("runs", globalThis.runs, Object.keys(namespace).length));
