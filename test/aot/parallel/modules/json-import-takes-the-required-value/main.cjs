// early.cjs requires list.json before the loader visits it. The import that follows gets the object that require() has made, so the push in early.cjs shows in app.mjs too.
require("./app.mjs");
const list = require("./list.json");
console.log("main", JSON.stringify(list.default ?? list));
