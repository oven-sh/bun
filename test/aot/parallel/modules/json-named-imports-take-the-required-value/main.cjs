// The default import is the object that require() returned earlier, and a named import that is an object is the one that this object holds.
require("./app.mjs");
const data = require("./list.json");
console.log("main", JSON.stringify(data));
